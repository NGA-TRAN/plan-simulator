import assert from "node:assert/strict";
import test from "node:test";
import { prepareFilter, filterFrame } from "../../src/core/filterPlan.ts";
import { prepareSort, sortFrame } from "../../src/core/sortPlan.ts";
import {
  prepareSortPreservingMerge,
  sortPreservingMergeFrame,
} from "../../src/core/sortPreservingMergePlan.ts";
import { prepareBuffer } from "../../src/core/bufferPlan.ts";
import { prepareCoalescePartitions } from "../../src/core/coalescePartitionsPlan.ts";
import { prepareLimit } from "../../src/core/limitPlan.ts";
import { prepareSortMergeJoin } from "../../src/core/sortMergeJoinPlan.ts";

const filter = {
  partitions: 2,
  column: "n",
  comparison: ">",
  threshold: 0,
} as const;

test("shared playback rejects unmodeled physical options instead of silently dropping them", () => {
  const capped = { ...filter, fetch: 1 };
  const limitedQueue = { partitions: 1, capacity: 0, fetch: 2 };
  const ordered = { partitions: 2, fetch: null, preserveOrder: true };
  const tied = {
    kind: "global",
    partitions: 1,
    skip: 0,
    fetch: 2,
    withTies: true,
  } as const;
  const smjWithFilter = {
    partitions: 2,
    type: "Inner",
    nullsEqual: false,
    left: { key: "lk", columns: ["lk", "lv"] },
    right: { key: "rk", columns: ["rk", "rv"] },
    joinFilter: "lv <> rv",
  } as const;
  assert.throws(() => prepareFilter(capped), /fetch/);
  assert.throws(() => prepareBuffer(limitedQueue), /fetch/);
  assert.throws(() => prepareCoalescePartitions(ordered), /preserveOrder/);
  assert.throws(() => prepareLimit(tied), /withTies/);
  assert.throws(() => prepareSortMergeJoin(smjWithFilter), /joinFilter/);
});

test("one host schedule carries the same rows through filter, local sort and ordered merge", () => {
  const row = (id: string, n: number) => ({
    id,
    cells: { n },
    lineage: [`source:${id}`],
  });
  const early = row("early", 1),
    late = row("late", 2);
  const endAt = [4, 6];
  const filtered = prepareFilter(filter, {
    outputBatchSize: 2,
    endAt,
    batches: [
      [{ id: "a", at: 1, rows: [late, row("reject", 0)] }],
      [{ id: "b", at: 2, rows: [early] }],
    ],
  });
  const order = { partitions: 2, column: "n", direction: "asc" } as const;
  const sorted = prepareSort(
    { ...order, preservePartitioning: true },
    {
      outputBatchSize: 2,
      endAt,
      batches: filterFrame(filtered, 6).snapshot!.outputs,
    },
  );
  const merged = prepareSortPreservingMerge(order, {
    outputBatchSize: 2,
    endAt,
    batches: sortFrame(sorted, 6).snapshot!.outputs,
  });
  const at = (t: number) => sortPreservingMergeFrame(merged, t).snapshot!;
  assert.deepEqual(at(4).heads, [late, undefined]);
  assert.deepEqual(at(4).outputs, [[]]);
  assert.deepEqual(at(6).outputs[0][0].rows, [early, late]);
  assert.deepEqual(at(6).ended, [true]);
  assert.deepEqual(at(4).inputEnded, [false, false]);
  assert.equal(at(4).done, false);
});
