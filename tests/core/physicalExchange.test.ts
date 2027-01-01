import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { executeExchange } from "../../src/core/physical/exchange.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  workFor,
  type Batch,
  type Exchange,
  type Field,
  type PhysicalNode,
  type Row,
  type Stage,
  type Value,
} from "../../src/core/physical/types.ts";

const field = (name: string, type = "Int32"): Field => ({
  name,
  type,
  nullable: true,
});

function batch(
  id: string,
  partition: number,
  at: number,
  cells: Value[][],
): Batch {
  return {
    id,
    partition,
    at,
    rows: cells.map((cells, i) => ({ id: `${id}:${i}`, cells })),
  };
}

function source(
  batches: Batch[][],
  endAt: number[],
  schema = [field("id")],
): Stage {
  return {
    batches,
    endAt,
    updates: [],
    children: [],
    node: {
      id: "scan",
      path: [0],
      children: [],
      schema,
      partitions: batches.length,
      op: {
        operator: "DataSourceExec",
        table: "t",
        partitions: batches.map(() => []),
      },
    },
  };
}

function exchange(
  child: Stage,
  partitions = 4,
  keys: number[] = [0],
  mode: Exchange["mode"] = "Hash",
): PhysicalNode<Exchange> {
  return {
    id: "exchange",
    path: [],
    children: [child.node],
    schema: child.node.schema,
    partitions,
    op: { operator: "RepartitionExec", keys, mode },
  };
}

test("hash routes equal typed tuples together across names, slots, source counts and input order", () => {
  const tuples: Value[][] = Array.from({ length: 32 }, (_, i) => [
    9007199254740993n,
    i,
  ]);
  tuples.push([null, 7], [9007199254740993n, null]);
  const left = batch("build", 0, 1, tuples);
  const right = batch(
    "probe",
    2,
    2,
    tuples.map(([a, b]) => [b, "extra", a]).reverse(),
  );
  const build = source([[left]], [4], [field("id", "Int64"), field("time")]);
  const probe = source(
    [[], [], [right], []],
    [2, 6, 4, 9],
    [field("hour"), field("other", "Utf8"), field("user_id", "Int64")],
  );
  function destinations(child: Stage, input: Batch, keys: number[]) {
    const node = exchange(child, 4, keys);
    const run = executeExchange(node, child, 16, [0, 0, 0, 0]);
    const inputs = run.updates.filter((u) => u.input);
    assert.equal(inputs.length, 1);
    const [update] = inputs;
    assert.equal(update.partition, input.partition);
    assert.equal(update.input, input);
    assert.equal(update.start, input.at + transfer);
    assert.equal(update.at, update.start + workFor(input.rows.length, 16));
    assert.equal(update.buffered, undefined);
    const lanes = new Map<Row, number>();
    for (const { to, rows } of update.routes!) {
      assert.ok(rows.length);
      assert.deepEqual(
        run.batches[to].flatMap((b) => b.rows),
        rows,
      );
      for (const row of rows) lanes.set(row, to);
    }
    assert.ok(new Set(lanes.values()).size > 1, "second key participates");
    const returned = run.batches.flatMap((lane) => lane.flatMap((b) => b.rows));
    assert.equal(returned.length, tuples.length);
    assert.ok(
      input.rows.every((row) => lanes.has(row) && returned.includes(row)),
    );
    return input.rows.map((row) => lanes.get(row));
  }
  assert.deepEqual(
    destinations(build, left, [0, 1]),
    destinations(probe, right, [2, 0]).reverse(),
  );
});

test("shared assembly commits on arrival plus work; even an empty last sender delays tails", () => {
  const first = batch("A", 0, 1, [[5], [5]]);
  const second = batch("B", 1, 1, [[5], [5]]);
  const last = batch("C", 1, 4, [[5]]);
  const child = source([[first], [second, last], []], [3, 6, 10]);
  const node = exchange(child, 2);
  const run = executeExchange(node, child, 4, [0, 0]);
  const to = run.updates[0].routes![0].to;
  const closed = 10 + transfer;
  const snapshots = run.updates.filter((u) => u.buffered && u.partition === to);
  assert.deepEqual(
    snapshots.map((u) => [u.at, u.buffered]),
    [
      [1 + transfer + workFor(2, 4), first.rows],
      [1 + transfer + workFor(2, 4), []],
      [4 + transfer + workFor(1, 4), last.rows],
      [closed, []],
    ],
  );
  assert.equal(snapshots[0].buffered![0], first.rows[0]);
  assert.deepEqual(run.batches[to], [
    {
      id: batchId(node, to, 0),
      at: 1 + transfer + workFor(2, 4),
      partition: to,
      rows: [...first.rows, ...second.rows],
    },
    { id: batchId(node, to, 1), at: closed, partition: to, rows: last.rows },
  ]);
  assert.equal(run.endAt[to], closed + stride);
  assert.equal(run.endAt[1 - to], closed);
  assert.deepEqual(run.batches[1 - to], []);
});

const native = JSON.parse(
  readFileSync(
    new URL("../../fixtures/repartition/datafusion-55.2.json", import.meta.url),
    "utf8",
  ),
) as {
  roundRobin: number[][];
  assembly: { pieces: string[]; output: string[] }[];
};

test("round-robin follows the pinned per-source cursors, skipping empty batches", () => {
  const child = source(
    native.roundRobin.map((routes, p) => [
      batch(`${p}:empty`, p, 0, []),
      ...routes.map((_, i) => batch(`${p}:${i}`, p, 2 * (i + 1), [[p], [i]])),
    ]),
    [15, 15],
  );
  const run = executeExchange(
    exchange(child, 3, [], "RoundRobinBatch"),
    child,
    2,
    [30, 0, 0],
  );
  native.roundRobin.forEach((expected, p) => {
    const inputs = run.updates.filter((u) => u.input && u.partition === p);
    assert.deepEqual(inputs[0].routes, []);
    assert.deepEqual(
      inputs.slice(1).map((u) => u.routes),
      expected.map((to, i) => [{ to, rows: child.batches[p][i + 1].rows }]),
    );
  });
  assert.equal(run.batches[0][0].at, 30);
  assert.equal(run.batches[1][0].at, 2 + stride);
});

test("native scalar assembly cases preserve oversize bypass and space queued returns", () => {
  for (const { pieces, output } of native.assembly) {
    const child = source(
      [
        pieces.map((piece, i) =>
          batch(
            `B${i}`,
            0,
            i * 2,
            [...piece].map((k) => [k]),
          ),
        ),
      ],
      [8],
      [field("k", "Utf8")],
    );
    const result = executeExchange(exchange(child, 1), child, 6, [12]);
    assert.deepEqual(
      result.batches[0].map((b) => b.rows.map((r) => r.cells[0]).join("")),
      output,
    );
    assert.deepEqual(
      result.batches[0].map((b) => b.at),
      output.map((_, i) => 12 + i * stride),
    );
    assert.equal(result.endAt[0], 12 + output.length * stride);
  }
});

test("four bike-sized lanes drain 81,920 rows at target 1,024", () => {
  const child = source(
    Array.from({ length: 4 }, (_, p) =>
      Array.from({ length: 20 }, (_, i) =>
        batch(
          `${p}:${i}`,
          p,
          i * stride,
          Array.from({ length: 1024 }, (_, j) => [j % 20, j % 24]),
        ),
      ),
    ),
    [30, 30, 30, 30],
    [field("station_id"), field("start_hour")],
  );
  const result = executeExchange(
    exchange(child, 4, [0, 1]),
    child,
    1024,
    [0, 0, 0, 0],
  );
  assert.equal(
    result.batches.flat().reduce((n, b) => n + b.rows.length, 0),
    81_920,
  );
});

test("invalid keys, incomplete schedules and excessive trace shapes fail closed", () => {
  const child = source([[batch("A", 0, 1, [[1]])]], [3]);
  const run = (node: PhysicalNode<Exchange>, stage = child) =>
    executeExchange(node, stage, 16, [0]);
  assert.throws(() => run(exchange(child, 1, [])), /key/i);
  assert.throws(() => run(exchange(child, 1, [1])), /key/i);
  assert.throws(() => run(exchange(child, 1, Array(1))), /key/i);
  assert.throws(() => run(exchange(child, 1, [0], "RoundRobinBatch")), /key/i);
  assert.throws(() => run(exchange(child, 2)), /available|schedule/i);
  assert.throws(
    () => run(exchange(child, 1), { ...child, endAt: [] }),
    /end|schedule/i,
  );
  assert.throws(
    () => run(exchange(child, 1), { ...child, endAt: [0] }),
    /end|schedule/i,
  );
  assert.throws(() => run(exchange(child, 1_000_000)), /partition/i);
  const tooMany = source(
    [
      [
        {
          ...child.batches[0][0],
          rows: Array(maxRows + 1).fill(child.batches[0][0].rows[0]),
        },
      ],
    ],
    [3],
  );
  assert.throws(() => run(exchange(tooMany, 1), tooMany), /row/i);
  const manyBatches = source([Array(100_000).fill(child.batches[0][0])], [3]);
  assert.throws(() => run(exchange(manyBatches, 1), manyBatches), /batch/i);
  const growing = source(
    [Array.from({ length: 3000 }, (_, i) => batch(`B${i}`, 0, i * 2, [[1]]))],
    [6000],
  );
  assert.throws(
    () => executeExchange(exchange(growing, 1), growing, 8192, [0]),
    /snapshot/i,
  );
  const fanout = source(
    [
      Array.from({ length: 4100 }, (_, i) =>
        batch(
          `B${i}`,
          0,
          i * stride,
          Array.from({ length: 16 }, (_, j) => [j]),
        ),
      ),
    ],
    [4100 * stride],
  );
  assert.throws(
    () => executeExchange(exchange(fanout), fanout, 1, [0, 0, 0, 0]),
    /output batches/i,
  );
});
