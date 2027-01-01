import assert from "node:assert/strict";
import test from "node:test";
import native from "../../fixtures/limit/datafusion-56.0.json" with { type: "json" };
import full from "../../fixtures/sort/datafusion-55.2.json" with { type: "json" };
import { executeSort, type Sort } from "../../src/core/physical/sort.ts";
import {
  batchId,
  stride,
  transfer,
  type PhysicalNode,
  type Stage,
  type Value,
} from "../../src/core/physical/types.ts";
import { sortFixture } from "../../src/core/sort.ts";

function source(lanes: Value[][][][], types = ["Int32"]): Stage {
  return {
    node: {
      id: "scan",
      path: [0],
      schema: types.map((type, i) => ({ name: `k${i}`, type, nullable: true })),
      op: { operator: "DataSourceExec", table: "t", partitions: [] },
      partitions: lanes.length,
      children: [],
    },
    batches: lanes.map((lane, partition) =>
      lane.map((rows, i) => ({
        id: `P${partition}-B${i}`,
        partition,
        at: 1 + stride * i,
        rows: rows.map((cells, j) => ({ id: `${partition}:${i}:${j}`, cells })),
      })),
    ),
    endAt: lanes.map((lane) => 1 + stride * lane.length),
    children: [],
    updates: [],
  };
}

const key = (slot: number, descending = false, nullsFirst = false) => ({
  slot,
  descending,
  nullsFirst,
});
function sort(child: Stage, options: Partial<Sort> = {}): PhysicalNode<Sort> {
  return {
    id: "sort",
    path: [],
    partitions: child.node.partitions,
    schema: child.node.schema,
    children: [child.node],
    op: {
      operator: "SortExec",
      keys: [key(0)],
      preservePartitioning: child.node.partitions > 1,
      inputOrdered: false,
      ...options,
    },
  };
}

test("block until each real lane EOF, retain input order and drain in target chunks", () => {
  const child = source([
    [
      [[2], [null]],
      [[1], [2]],
    ],
    [[[4]]],
    [],
    [[]],
  ]);
  child.endAt = [30, 5, 15, 8];
  const original = structuredClone(child);
  const node = sort(child);
  const run = executeSort(node, child, 3, [0, 0, 0, 0]);
  assert.deepEqual(child, original);
  const [first, second] = run.batches[0];
  assert.ok(first.at >= 30 + transfer);
  assert.ok(second.at >= first.at + transfer);
  assert.ok(run.endAt[0] >= second.at + transfer);
  assert.ok(run.batches[1][0].at >= 5 + transfer && run.endAt[1] < 30);
  assert.deepEqual(run.batches.slice(2), [[], []]);
  assert.ok(run.endAt[2] >= 15 + transfer && run.endAt[3] >= 8 + transfer);
  const rows = child.batches[0].flatMap((b) => b.rows);
  assert.deepEqual(first.rows, [rows[2], rows[0], rows[3]]);
  assert.equal(second.rows[0], rows[1]);
  assert.equal(second.id, batchId(node, 0, 1));
  const reads = run.updates.filter((u) => u.partition === 0 && u.input);
  assert.deepEqual(
    reads.map((u) => u.retained),
    [2, 4],
  );
  assert.deepEqual(
    reads.map((u) => u.input),
    child.batches[0],
  );
  assert.ok(reads.every((u) => u.start >= u.input!.at + transfer && u.at < 30));
  assert.deepEqual(executeSort(node, child, 3, [0, 0, 0, 0]), run);
  const gated = executeSort(node, child, 3, [35, 0, 0, 0]);
  assert.ok(
    gated.updates.filter((u) => !u.partition).every((u) => u.start >= 35),
  );
  assert.ok(gated.batches[0][0].at > 35);
});

test("sort tuples without narrowing 64-bit keys; apply NULL placement independently", () => {
  const hi = (1n << 64n) - 1n,
    lo = -(1n << 63n);
  const child = source(
    [
      [
        [
          [hi, lo + 1n, "c"],
          [null, lo, "e"],
          [hi, null, "a"],
        ],
        [
          [hi - 1n, null, "d"],
          [hi, lo, "b"],
          [hi, lo, "B"],
        ],
      ],
    ],
    ["UInt64", "Int64", "Utf8"],
  );
  const keys = [key(0, true), key(1, false, true)];
  for (const fetch of [undefined, 2]) {
    const run = executeSort(sort(child, { keys, fetch }), child, 3, [0]);
    const result = run.batches[0].flatMap((b) => b.rows);
    assert.equal(
      result.map((r) => r.cells[2]).join(""),
      fetch ? "ab" : "abBcde",
    );
    assert.equal(result[1], child.batches[0][1].rows[1]);
  }
});

test("TopK keeps only current candidates, shares a strict cutoff and waits for EOF", () => {
  const child = source([
    [
      [[8], [4]],
      [[1], [1]],
    ],
    [[[4], [2]]],
  ]);
  child.batches[0][0].at = 2;
  child.endAt = [30, 10];
  const node = sort(child, { fetch: 2 });
  const run = executeSort(node, child, 1, [0, 0]);
  const reads = run.updates.filter((u) => u.partition === 0 && u.input);
  assert.deepEqual(
    reads.map((u) => u.retained),
    [0, 2],
  );
  assert.deepEqual(reads[0].buffered, []);
  assert.deepEqual(reads[1].buffered, child.batches[0][1].rows);
  assert.equal(reads[0].publishedCutoff, undefined);
  assert.equal(reads[1].publishedCutoff, child.batches[0][1].rows[1]);
  assert.deepEqual(
    run.batches[0].flatMap((b) => b.rows),
    child.batches[0][1].rows,
  );
  assert.ok(run.batches[0][0].at >= 30 + transfer);
  assert.ok(run.batches[1][0].at >= 10 + transfer);
});

test("simultaneous TopK batches publish by lane, not future inputs", () => {
  const child = source([
    [
      [[7], [3], [null], [5]],
      [[4], [8], [3], [6]],
    ],
    [[[1], [5], [9], [2]]],
  ]);
  const run = executeSort(sort(child, { fetch: 3 }), child, 4, [0, 0]);
  assert.deepEqual(
    run.updates
      .filter((u) => u.publishedCutoff)
      .sort((a, b) => a.at - b.at || a.partition - b.partition)
      .map((u) => [u.partition, u.publishedCutoff?.cells[0]]),
    [
      [0, 7],
      [1, 5],
      [0, 4],
    ],
  );
  assert.deepEqual(
    run.batches[1][0].rows.map((r) => r.cells[0]),
    [1, 2, 5],
  );
  const p0 = run.updates.filter((u) => u.partition === 0 && u.input);
  assert.deepEqual(
    p0[0].buffered?.map((r) => r.cells[0]),
    [3, 5, 7],
  );
  assert.deepEqual(
    p0[1].buffered?.map((r) => r.cells[0]),
    [3, 3, 4],
  );
});

test("forward explicitly ordered input at original boundaries and validate across empties", () => {
  const child = source([[[[1]], [], [[2], [null]]]]);
  child.endAt = [40];
  const node = sort(child, { inputOrdered: true });
  const run = executeSort(node, child, 4, [0]);
  assert.deepEqual(
    run.batches[0].map((b) => b.rows),
    child.batches[0].map((b) => b.rows),
  );
  assert.ok(run.batches[0][0].at < 40 && run.endAt[0] >= 40 + transfer);
  assert.ok(run.updates.every((u) => !u.retained));
  const limited = executeSort(
    sort(child, { inputOrdered: true, fetch: 2 }),
    child,
    4,
    [0],
  );
  assert.deepEqual(
    limited.batches[0].map((b) => b.rows.length),
    [1, 0, 1],
  );
  assert.ok(limited.endAt[0] < 40);
  assert.throws(
    () =>
      executeSort(sort(child, { inputOrdered: true, fetch: 1 }), child, 4, [0]),
    /cancel/i,
  );
  child.batches[0][2].rows[0].cells[0] = 0;
  assert.throws(() => executeSort(node, child, 4, [0]), /ordered.*P0/i);
});

test("full sort history is linear in batches and rows, even at target one", () => {
  const child = source([Array.from({ length: 2000 }, (_, i) => [[2000 - i]])]);
  const run = executeSort(sort(child), child, 1, [0]);
  assert.equal(run.batches[0].length, 2000);
  assert.ok(
    run.updates.reduce((n, u) => n + (u.buffered?.length ?? 0), 0) <= 2000,
  );
  assert.equal(run.batches[0][0].rows[0].cells[0], 1);
  assert.throws(
    () => executeSort(sort(child, { fetch: 2000 }), child, 1, [0]),
    /budget/i,
  );
});

test("bound input and output batch counts before ranking; reject extra sort flags", () => {
  const many = Array.from({ length: 10_001 }, (_, i) => [i]);
  for (const lane of [[many], many.map((row) => [row])]) {
    const child = source([lane]);
    assert.throws(() => executeSort(sort(child), child, 1, [0]), /budget/i);
  }
  const empty = source([[]]);
  const node = sort(empty);
  const unknown = { ...node, op: { ...node.op, skip: 1 } };
  assert.throws(() => executeSort(unknown, empty, 1, [0]), /skip/i);
  assert.throws(() => executeSort(node, empty, 0, [0]), /batch/i);
  assert.throws(
    () => executeSort(node, { ...empty, endAt: [] }, 1, [0]),
    /end/i,
  );
});

test("sort compares Utf8 by scalar order with explicit null placement", () => {
  const child = source([[[["😀"], [null], ["\ue000"], ["a"]]]], ["Utf8"]);
  const run = executeSort(sort(child), child, 4, [0]);
  assert.deepEqual(
    run.batches[0][0].rows.map((r) => r.cells[0]),
    ["a", "\ue000", "😀", null],
  );
});

test("reject unsupported shapes, inexact keys, missing EOF and invalid timing", () => {
  const child = source([[[[1]]], []]);
  const node = sort(child);
  for (const options of [
    { preservePartitioning: false },
    { keys: [] },
    { keys: [key(1)] },
    { fetch: 0 },
    { fetch: 1.5 },
    { keys: [key(0), key(0)], fetch: 2 },
  ])
    assert.throws(() => executeSort(sort(child, options), child, 2, [0, 0]));
  assert.throws(
    () => executeSort({ ...node, partitions: 1 }, child, 2, [0]),
    /partition/i,
  );
  assert.throws(
    () => executeSort({ ...node, schema: [] }, child, 2, [0, 0]),
    /schema/i,
  );
  for (const available of [
    [],
    Array<number>(2),
    [-1, 0],
    [0, NaN],
    [0, Number.MAX_VALUE],
  ])
    assert.throws(
      () => executeSort(node, child, 2, available),
      /schedule|time/i,
    );
  for (const [type, value] of [
    ["Int32", null],
    ["Int32", 1.2],
    ["Int32", 2 ** 31],
    ["UInt64", -1n],
    ["Int64", 1],
    ["Int64", 1n << 63n],
    ["Utf8", 3],
    ["Float64", 3],
  ] as const) {
    const invalid = source([[[[value]]]], [type]);
    invalid.node.schema[0].nullable = false;
    assert.throws(
      () => executeSort(sort(invalid), invalid, 2, [0]),
      /key|slot/i,
    );
  }
  child.endAt = [0, 0];
  assert.throws(() => executeSort(node, child, 2, [0, 0]), /time|schedule/i);
});

test("native DF56 drained TopK: same partition key batches, no invented winners", () => {
  for (const {
    direction,
    inputBatches,
    rowsPerBatch,
    partitions,
    fetch,
    lanes,
  } of native.sorts) {
    const inputs = sortFixture(inputBatches, rowsPerBatch);
    const child = source(
      Array.from({ length: partitions }, (_, p) =>
        inputs
          .filter((_, i) => i % partitions === p)
          .map((b) => b.map(({ k, v }) => [k, v])),
      ),
      ["Int32", "Utf8"],
    );
    // A lane-major schedule is compatible with these native results. The
    // fixture contains keys, not a timing trace or a universal drain order.
    child.batches.forEach((lane, p) => {
      const delay = p * (inputBatches + 1) * stride;
      for (const batch of lane) batch.at += delay;
      child.endAt[p] += delay;
    });
    const desc = direction === "desc";
    const run = executeSort(
      sort(child, { keys: [key(0, desc, desc)], fetch }),
      child,
      rowsPerBatch,
      Array(partitions).fill(0),
    );
    assert.deepEqual(
      run.batches.map((l) => l.map((b) => b.rows.map((r) => r.cells[0]))),
      lanes.map((l) => l.map((b) => b.map(([k]) => k))),
    );
    run.batches.forEach((part, p) => {
      const supplied = new Set(child.batches[p].flatMap((b) => b.rows));
      for (const row of part.flatMap((b) => b.rows))
        assert.ok(supplied.delete(row));
    });
  }
});

test("native DF55.2 full sorts: same key batches and complete tie groups", () => {
  for (const { direction, inputBatches, rowsPerBatch, outputs } of full.cases) {
    const child = source(
      [
        sortFixture(inputBatches, rowsPerBatch).map((b) =>
          b.map(({ k, v }) => [k, v]),
        ),
      ],
      ["Int32", "Utf8"],
    );
    const desc = direction === "desc";
    const run = executeSort(
      sort(child, { keys: [key(0, desc, desc)] }),
      child,
      rowsPerBatch,
      [0],
    );
    const actual = run.batches[0].map((b) => b.rows.map((r) => r.cells));
    assert.deepEqual(
      actual.map((b) => b.map(([k]) => k)),
      outputs.map((b) => b.rows.map((r) => r.k)),
    );
    assert.deepEqual(
      actual.flat().sort(),
      outputs.flatMap((b) => b.rows.map(({ k, v }) => [k, v])).sort(),
    );
  }
});
