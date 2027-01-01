import assert from "node:assert/strict";
import test from "node:test";
import { executeJoin, joinReady } from "../../src/core/physical/join.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  workFor,
  type Field,
  type Join,
  type PhysicalNode,
  type Stage,
  type Value,
} from "../../src/core/physical/types.ts";

const field = (type = "Int32"): Field => ({ name: "id", type, nullable: true });

function stage(
  id: string,
  schema: Field[],
  lanes: Value[][][][],
  endAt: number[],
): Stage {
  const node: PhysicalNode = {
    id,
    path: [],
    schema,
    partitions: lanes.length,
    op: { operator: "DataSourceExec", table: id, partitions: [] },
    children: [],
  };
  const batches = lanes.map((lane, p) =>
    lane.map((batch, i) => ({
      id: batchId(node, p, i),
      partition: p,
      at: endAt[p] - (lane.length - i) * stride,
      rows: batch.map((cells, j) => ({ id: `${id}:${p}:${i}:${j}`, cells })),
    })),
  );
  return { node, batches, endAt, children: [], updates: [] };
}

function join(
  build: Stage,
  probe: Stage,
  options: Partial<Join> = {},
): PhysicalNode<Join> {
  const op: Join = {
    operator: "HashJoinExec",
    mode: "CollectLeft",
    type: "Inner",
    buildKey: 0,
    probeKey: 0,
    projection: [0, build.node.schema.length],
    ...options,
  };
  const columns = [...build.node.schema, ...probe.node.schema];
  return {
    id: "join",
    path: [],
    schema: op.projection.map((slot) => columns[slot]),
    partitions: probe.node.partitions,
    children: [build.node, probe.node],
    op,
  };
}

// Locked DataFusion 56 example documented in docs/operators/HASH_JOIN_EXEC.md.
test("Int32 projection and batch sizes match the pinned CollectLeft run", () => {
  const schema = [field(), field()];
  const build = stage(
    "l",
    schema,
    [
      [
        [
          [1, 12],
          [2, 22],
        ],
      ],
    ],
    [3],
  );
  const keys = [[1], [1, 2], [2], [1, 2, 1], [2]];
  const probe = stage(
    "r",
    schema,
    [keys.map((batch) => batch.map((k) => [k, 10 * k]))],
    [12],
  );
  const node = join(build, probe, { projection: [3, 0, 1] });
  const [output] = executeJoin(node, build, probe, 4).batches;
  assert.deepEqual(
    output.map((batch) => batch.rows.length),
    [4, 3, 1],
  );
  assert.deepEqual(
    output.flatMap((batch) => batch.rows.map((row) => row.cells)).sort(),
    keys
      .flat()
      .map((k) => [10 * k, k, 10 * k + 2])
      .sort(),
  );
});

test("CollectLeft shares one index, projects duplicate names by slot and pads only on last EOF", () => {
  const big = 9223372036854775807n;
  const build = stage("l", [field()], [[[[1], [2], [null], [3]]]], [3]);
  const probe = stage(
    "r",
    [field("Int64"), field()],
    [
      [
        [
          [big, 1],
          [4n, null],
        ],
      ],
      [[[5n, 2]]],
    ],
    [8, 10],
  );
  const node = join(build, probe, { type: "Left", probeKey: 1 });
  assert.deepEqual(joinReady(node, build), [4.5, 4.5]);
  const result = executeJoin(node, build, probe, 4);
  assert.deepEqual(result.readyAt, [4.5, 4.5]);
  const collected = result.updates.filter((u) => u.side === "build");
  assert.equal(collected.length, 2);
  assert.equal(collected[0].input, build.batches[0][0]);
  assert.equal(collected[1].at, 4.5);
  const pairs = result.batches.flatMap((lane) => lane.flatMap((b) => b.rows));
  assert.deepEqual(
    pairs.map((r) => r.cells),
    [
      [1, big],
      [2, 5n],
      [null, null],
      [3, null],
    ],
  );
  assert.deepEqual(JSON.parse(pairs[0].id), ["l:0:0:0", "r:0:0:0"]);
  assert.deepEqual(JSON.parse(pairs[2].id), ["l:0:0:2", null]);
  assert.equal(result.batches[0][0].at, 8 + stride);
  assert.equal(result.batches[1][0].at, 10 + stride);
  const last = result.updates.filter(
    (u) => u.side === "probe" && u.partition === 1,
  );
  assert.deepEqual(last[0].buffered, [pairs[1]]);
  assert.deepEqual(last.at(-1)?.buffered, []);
  assert.equal(last.at(-1)?.matched, 1);
});

test("Partitioned probes wait only for their own build and track cumulative pairs across misses", () => {
  const build = stage(
    "l",
    [field("Utf8")],
    [[[["a"], ["a"]]], [[["b"]]]],
    [3, 12],
  );
  const probe = stage(
    "r",
    [field("Utf8")],
    [[[["a"]], [["x"]], [["a"]]], []],
    [9, 15],
  );
  const node = join(build, probe, { mode: "Partitioned", type: "Left" });
  const result = executeJoin(node, build, probe, 4);
  assert.deepEqual(result.readyAt, [4.5, 13.5]);
  const input = result.updates.filter((u) => u.side === "probe" && u.input);
  assert.deepEqual(
    input.map((u) => u.matched),
    [2, 2, 4],
  );
  for (const [i, update] of input.entries()) {
    const batch = probe.batches[0][i];
    assert.equal(update.input, batch);
    assert.equal(update.start, batch.at + transfer);
    assert.equal(update.at, update.start + workFor(i === 1 ? 1 : 2, 4));
  }
  const output = result.batches[0][0];
  assert.equal(output.at, input[2].at);
  assert.equal(output.id, batchId(node, 0, 0));
  assert.deepEqual(input[0].buffered, output.rows.slice(0, 2));
  assert.deepEqual(input[1].buffered, input[0].buffered);
  assert.deepEqual(input[2].buffered, []);
  assert.deepEqual(result.batches[1][0].rows[0].cells, ["b", null]);
});

test("a duplicate chain drains one batch per stride without revealing later rows", () => {
  const build = stage("l", [field()], [[[[1], [1], [1], [1], [1], [2]]]], [3]);
  const probe = stage("r", [field()], [[[[1]], [[2]]]], [8]);
  const result = executeJoin(join(build, probe), build, probe, 2);
  const output = result.batches[0];
  assert.deepEqual(
    output.map((b) => b.at),
    [6.5, 8, 9.5],
  );
  assert.ok(result.endAt[0] >= 9.5 + stride);
  const inputs = result.updates.filter((u) => u.side === "probe" && u.input);
  assert.deepEqual(
    inputs.map((u) => u.matched),
    [5, 6],
  );
  assert.deepEqual(
    inputs[0].buffered,
    output.flatMap((b) => b.rows).slice(2, 5),
  );
  // The small second lookup now commits before the previous output drains.
  assert.ok(inputs[1].at < output[1].at);
  assert.deepEqual(inputs[1].buffered, [...output[1].rows, ...output[2].rows]);
  assert.deepEqual(
    result.updates.find((u) => u.at === output[1].at)?.buffered,
    output[2].rows,
  );
});

test("Left commits unmatched rows on the last shared EOF then drains without recounting matches", () => {
  const build = stage("l", [field()], [[[[1], [2], [3], [4]]]], [3]);
  const probe = stage("r", [field()], [[[[1]]], []], [7, 7]);
  const node = join(build, probe, { type: "Left" });
  const result = executeJoin(node, build, probe, 1);
  const last = result.updates.filter(
    (u) => u.side === "probe" && u.partition === 1,
  );
  assert.deepEqual(
    last.map((u) => [u.at, u.matched, u.buffered?.length]),
    [
      [8.5, 0, 2],
      [10, 0, 1],
      [11.5, 0, 0],
    ],
  );
  assert.deepEqual(result.endAt, [8.5, 13]);
  assert.deepEqual(
    result.batches[1].map((b) => b.rows[0].cells),
    [
      [2, null],
      [3, null],
      [4, null],
    ],
  );
});

test("unsupported physical join modes and types cannot turn into another join", () => {
  const build = stage("l", [field()], [[[[1]]]], [3]);
  const probe = stage("r", [field()], [[[[1]]]], [6]);
  for (const unsupported of [{ mode: "Auto" }, { type: "Full" }]) {
    const node = join(build, probe);
    Object.assign(node.op, unsupported);
    assert.throws(() => executeJoin(node, build, probe, 4), /join/i);
  }
});

test("rejects misplacement, early probe departures and unmodeled cancellation", () => {
  const build = stage("l", [field()], [[[[1]]], [[[2]]]], [3, 3]);
  const probe = stage("r", [field()], [[[[2]]], []], [6, 6]);
  const node = join(build, probe, { mode: "Partitioned" });
  assert.throws(() => executeJoin(node, build, probe, 4), /partition/i);
  probe.batches[0][0].rows[0].cells[0] = 1;
  probe.batches[0][0].at = 4;
  assert.throws(() => executeJoin(node, build, probe, 4), /ready|readiness/i);
  probe.batches[0][0].at = 4.5;
  build.batches[1][0].rows[0].cells[0] = null;
  assert.throws(() => executeJoin(node, build, probe, 4), /skip|cancel/i);
  build.batches[1] = [];
  node.op.type = "Left";
  assert.throws(() => executeJoin(node, build, probe, 4), /skip|cancel/i);
});

test("bounds total output including Left remainder before materializing pairs", () => {
  const same = (n: number) => Array.from({ length: n }, () => [1]);
  const build = stage("l", [field()], [[[...same(1000), [2]]]], [3]);
  const probe = stage("r", [field()], [[same(maxRows / 1000)]], [6]);
  assert.throws(
    () => executeJoin(join(build, probe, { type: "Left" }), build, probe, 4),
    /limit/i,
  );
  probe.batches[0][0].rows.push({ id: "extra", cells: [1] });
  assert.throws(
    () => executeJoin(join(build, probe), build, probe, 4),
    /limit/i,
  );
});
