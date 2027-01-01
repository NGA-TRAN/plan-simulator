import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { executeMerge, type Merge } from "../../src/core/physical/merge.ts";
import {
  batchId,
  stride,
  transfer,
  type PhysicalNode,
  type Stage,
  type Value,
} from "../../src/core/physical/types.ts";
import { compareSortKeys, sortFixture } from "../../src/core/sort.ts";

function source(types: string[], lanes: Value[][][][]): Stage {
  return {
    node: {
      id: "input",
      path: [0],
      schema: types.map((type, i) => ({ name: `f${i}`, type, nullable: true })),
      partitions: lanes.length,
      op: { operator: "DataSourceExec", table: "t", partitions: [] },
      children: [],
    },
    batches: lanes.map((lane, partition) =>
      lane.map((rows, b) => ({
        id: `${partition}:${b}`,
        partition,
        at: 1 + b * stride,
        rows: rows.map((cells, i) => ({ id: `${partition}:${b}:${i}`, cells })),
      })),
    ),
    endAt: lanes.map((lane) => 1 + lane.length * stride),
    updates: [],
    children: [],
  };
}

const key = (slot: number, descending = false, nullsFirst = false) => ({
  slot,
  descending,
  nullsFirst,
});

function merge(child: Stage, keys = [key(0)]): PhysicalNode<Merge> {
  return {
    id: "merge",
    path: [],
    schema: child.node.schema,
    partitions: 1,
    op: { operator: "SortPreservingMergeExec", keys },
    children: [child.node],
  };
}

test("four ordered partial streams preserve duplicate groups, IDs and Int64 states", () => {
  const child = source(
    ["Int32", "Int32", "Int64"],
    [
      [[[1, 0, 10n]], [[2, 0, 12n]]],
      [[[1, 1, 3n]]],
      [[[1, 0, 6n]], [[1, 3, 7n]]],
      [[[2, 1, 9007199254740993n]]],
    ],
  );
  const node = merge(child, [key(0), key(1)]);
  const run = executeMerge(node, child, 4, [0]);
  const [batches] = run.batches;
  assert.equal(run.batches.length, 1);
  assert.deepEqual(
    batches.map((b) => b.rows.length),
    [4, 2],
  );
  batches.forEach((b, i) => {
    assert.equal(b.partition, 0);
    assert.equal(b.id, batchId(node, 0, i));
  });
  const inputs = child.batches.flat().flatMap((b) => b.rows);
  const output = batches.flatMap((b) => b.rows);
  [0, 3, 2, 4, 1, 5].forEach((i, j) => assert.equal(output[j], inputs[i]));
  assert.deepEqual(run.updates.at(-1)?.mergePositions, [2, 1, 2, 1]);
  assert.deepEqual(executeMerge(node, child, 4, [0]), run);
});

test("all heads or EOF gate each round, including across empty batches", () => {
  const child = source(["Int32"], [[[[1]], [], [[4]]], [[[2], [3]]], []]);
  child.batches[0][2].at = 12;
  child.batches[1][0].at = 5;
  child.endAt = [20, 16, 7];
  const run = executeMerge(merge(child), child, 2, [0]);
  const [first, second] = run.batches[0];
  const updates = run.updates;
  assert.equal(updates[0].start, 7 + transfer);
  assert.equal(updates[0].phase, "Merge P0");
  assert.deepEqual(updates[0].mergePositions, [1, 0, 0]);
  assert.ok(updates[0].at < 12);
  assert.equal(updates[1].start, 12 + transfer);
  assert.equal(first.at, updates[1].at);
  assert.deepEqual(updates[1].mergePositions, [1, 1, 0]);
  assert.ok(first.at < 16);
  assert.ok(updates[2].start >= first.at + transfer);
  assert.deepEqual(updates[2].mergePositions, [1, 2, 0]);
  assert.equal(updates[3].start, 16 + transfer);
  assert.equal(second.at, updates[3].at);
  assert.equal(run.endAt[0], 20 + transfer);
  assert.ok(
    updates.every(
      (u) => u.partition === 0 && u.start < u.at && u.at <= run.endAt[0],
    ),
  );
});

test("a full batch returns before its winner refills, then the next round waits", () => {
  const child = source(["Int32"], [[[[1], [2]], [[4]]], [[[3]]]]);
  child.batches[0][1].at = 10;
  child.endAt[0] = 12;
  const run = executeMerge(merge(child), child, 2, [0]);
  assert.deepEqual(run.updates[0].mergePositions, [2, 0]);
  assert.equal(run.batches[0][0].at, run.updates[0].at);
  assert.ok(run.batches[0][0].at < 10);
  assert.equal(run.updates[1].start, 10 + transfer);
  assert.deepEqual(run.updates[1].mergePositions, [2, 1]);
});

test("a late initial head, downstream availability and final EOF each gate work", () => {
  const child = source(["Int32"], [[[[2]]], [[], [[1]]]]);
  child.endAt = [20, 8];
  const node = merge(child);
  const run = executeMerge(node, child, 4, [0]);
  assert.equal(run.updates[0].start, child.batches[1][1].at + transfer);
  assert.deepEqual(run.updates[0].mergePositions, [0, 1]);
  assert.equal(run.updates[1].start, 8 + transfer);
  assert.deepEqual(run.updates[1].mergePositions, [1, 1]);
  assert.equal(run.batches[0][0].at, 20 + transfer);
  assert.equal(run.endAt[0], run.batches[0][0].at + stride);
  const gated = executeMerge(node, child, 4, [30]);
  assert.equal(gated.updates[0].start, 30);
  assert.ok(gated.batches[0][0].at >= gated.updates.at(-1)!.at);
  const empty = source(["Int32"], [[[]], []]);
  assert.deepEqual(executeMerge(merge(empty), empty, 4, [0]), {
    updates: [],
    batches: [[]],
    endAt: [empty.endAt[0] + transfer],
  });
});

test("nullable mixed-direction keys retain signed and unsigned 64-bit precision", () => {
  const high = (1n << 64n) - 1n;
  const low = -(1n << 63n);
  const child = source(
    ["UInt64", "Int64", "Utf8"],
    [
      [
        [
          [high, null, "a"],
          [high - 1n, low, "d"],
          [null, low, "e"],
        ],
      ],
      [
        [
          [high, low, "b"],
          [high, low + 1n, "c"],
          [null, 0n, "f"],
        ],
      ],
    ],
  );
  const run = executeMerge(
    merge(child, [key(0, true), key(1, false, true)]),
    child,
    4,
    [0],
  );
  assert.equal(
    run.batches[0].flatMap((b) => b.rows.map((r) => r.cells[2])).join(""),
    "abcdef",
  );
});

test("equal-key picks rotate across input batches; alternating winners don't create per-row updates", () => {
  const tied = source(["Int32"], [[[[1]], [[1], [1]]], [[[1], [1]]]]);
  const run = executeMerge(merge(tied), tied, 5, [0]);
  assert.deepEqual(
    run.batches[0][0].rows.map((r) => r.id[0]),
    ["0", "1", "0", "1", "0"],
  );
  const rows = (p: number) =>
    Array.from({ length: 4096 }, (_, i) => [2 * i + p]);
  const child = source(["Int32"], [[rows(0)], [rows(1)]]);
  const large = executeMerge(merge(child), child, 1024, [0]);
  assert.equal(large.batches[0].length, 8);
  assert.ok(large.updates.length <= 10);
  assert.deepEqual(large.updates[0].mergePositions, [512, 512]);
  assert.deepEqual(large.updates.at(-1)?.mergePositions, [4096, 4096]);
});

test("reject inversions within and across batches, including secondary keys", () => {
  for (const lane of [
    [
      [
        [1, 2],
        [1, 1],
      ],
    ],
    [[[1, 2]], [], [[1, 1]]],
    [[[2, 1]], [[1, 2]]],
  ]) {
    const child = source(["Int32", "Int32"], [[], lane]);
    assert.throws(
      () => executeMerge(merge(child, [key(0), key(1)]), child, 4, [0]),
      /ordered|sorted/i,
    );
  }
});

test("a bounded TopK merge stops picking at fetch, including a short final batch", () => {
  const child = source(["Int32"], [[[[1], [3], [5]]], [[[2], [4], [6]]]]);
  child.node.op = {
    operator: "SortExec",
    keys: [key(0)],
    inputOrdered: false,
    preservePartitioning: true,
    fetch: 3,
  };
  const node = merge(child);
  const run = executeMerge(
    { ...node, op: { ...node.op, fetch: 3 } },
    child,
    4,
    [0],
  );
  assert.deepEqual(
    run.batches[0].map((b) => b.rows.map((r) => r.cells[0])),
    [[1, 2, 3]],
  );
  assert.deepEqual(run.updates.at(-1)?.mergePositions, [2, 1]);
  assert.equal(run.batches[0][0].at, run.updates.at(-1)?.at);
});

test("merge compares Utf8 by scalar order, not UTF-16 code units", () => {
  const child = source(["Utf8"], [[[["\ue000"]]], [[["😀"]]]]);
  const run = executeMerge(merge(child), child, 2, [0]);
  assert.deepEqual(
    run.batches[0][0].rows.map((r) => r.cells[0]),
    ["\ue000", "😀"],
  );
});

test("reject unsupported plans, malformed key values and invalid schedules", () => {
  const child = source(["Int32"], [[[[1]]], []]);
  const node = merge(child);
  for (const keys of [[], [key(1)], [key(0.5)]])
    assert.throws(
      () => executeMerge(merge(child, keys), child, 2, [0]),
      /key|slot/i,
    );
  const fetched = { ...node, op: { ...node.op, fetch: 1 } };
  assert.throws(() => executeMerge(fetched, child, 2, [0]), /fetch/i);
  const single = source(["Int32"], [[]]);
  assert.throws(
    () => executeMerge(merge(single), single, 2, [0]),
    /partition/i,
  );
  assert.throws(
    () => executeMerge({ ...node, partitions: 2 }, child, 2, [0]),
    /partition/i,
  );
  assert.throws(
    () => executeMerge({ ...node, schema: [] }, child, 2, [0]),
    /schema/i,
  );
  assert.throws(() => executeMerge(node, child, 0, [0]), /batch/i);
  for (const available of [[], [NaN], [Number.MAX_VALUE], [-1], [0, 1]])
    assert.throws(
      () => executeMerge(node, child, 2, available),
      /schedule|time/i,
    );
  for (const [type, value] of [
    ["Int32", null],
    ["Int32", 2 ** 31],
    ["Int32", 0.5],
    ["Int64", 1],
    ["Int64", 1n << 63n],
    ["UInt64", -1n],
    ["UInt64", 1n << 64n],
    ["Float64", 1],
    ["Utf8", 123],
  ] as const) {
    const bad = source([type], [[[[value]]], []]);
    bad.node.schema[0].nullable = false;
    assert.throws(() => executeMerge(merge(bad), bad, 2, [0]), /key|slot/i);
  }
  child.endAt[0] = 0;
  assert.throws(() => executeMerge(node, child, 2, [0]), /time|schedule/i);
  child.endAt[0] = Number.MAX_VALUE;
  assert.throws(() => executeMerge(node, child, 2, [0]), /time|schedule/i);
});

test("bound both sides of the trace before building a large result", () => {
  const rows = Array.from({ length: 10_001 }, (_, i) => [i]);
  for (const batches of [[rows], rows.map((r) => [r])]) {
    const child = source(["Int32"], [batches, []]);
    assert.throws(() => executeMerge(merge(child), child, 1, [0]), /budget/i);
  }
});

test("DataFusion 56 native no-fetch fixtures agree on batch keys and row multisets", () => {
  const cases: {
    partitions: number;
    direction: "asc" | "desc";
    fetch: number | null;
    inputBatches: number;
    rowsPerBatch: number;
    batches: [number | null, string][][];
  }[] = JSON.parse(
    readFileSync(
      new URL("../../fixtures/merge/datafusion-56.0.json", import.meta.url),
      "utf8",
    ),
  );
  const full = cases.filter((c) => c.fetch === null);
  assert.equal(full.length, 2);
  for (const {
    partitions,
    direction,
    inputBatches,
    rowsPerBatch,
    batches,
  } of full) {
    const fixture = sortFixture(inputBatches, rowsPerBatch);
    const lanes = Array.from({ length: partitions }, (_, p) => {
      const ordered = fixture
        .filter((_, i) => i % partitions === p)
        .flat()
        .sort((a, b) => compareSortKeys(a.k, b.k, direction))
        .map(({ k, v }) => [k, v]);
      const lane = [];
      for (let i = 0; i < ordered.length; i += rowsPerBatch)
        lane.push(ordered.slice(i, i + rowsPerBatch));
      return lane;
    });
    const child = source(["Int32", "Utf8"], lanes);
    const desc = direction === "desc";
    const run = executeMerge(
      merge(child, [key(0, desc, desc)]),
      child,
      rowsPerBatch,
      [0],
    );
    const output = run.batches[0].map((b) => b.rows.map((r) => r.cells));
    assert.deepEqual(
      output.map((b) => b.map(([k]) => k)),
      batches.map((b) => b.map(([k]) => k)),
    );
    assert.deepEqual(output.flat().sort(), batches.flat().sort());
  }
});
