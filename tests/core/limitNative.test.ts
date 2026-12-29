import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildLimitRun,
  type LimitConfig,
} from "../../src/core/limitRecording.ts";
import { compareSortKeys, sortFixture } from "../../src/core/sort.ts";
import {
  buildSortRun,
  type SortLessonConfig,
} from "../../src/core/sortRecording.ts";
import {
  buildMergeRun,
  type MergeConfig,
} from "../../src/core/sortPreservingMergeRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

type Pair = [number | null, string];
type LimitLane = { read: number; inputEnded: boolean; batches: number[][] };
const path = new URL(
  "../../fixtures/limit/datafusion-56.0.json",
  import.meta.url,
);
const native: {
  limits: (LimitConfig & { lanes: LimitLane[] })[];
  sorts: (SortLessonConfig & { fetch: number; lanes: Pair[][][] })[];
  connected: MergeConfig & { merge: Pair[][]; batches: Pair[][] };
} = JSON.parse(readFileSync(path, "utf8"));

test("DF56 local and global limits match native reads, child EOF and returned slices", () => {
  assert.equal(native.limits.length, 11);
  for (const { lanes, ...config } of native.limits) {
    const run = buildLimitRun(runDataFusion, config);
    const actual = run.events
      .at(-1)!
      .state.lanes.map(({ read, inputEnded }, p) => ({
        read,
        inputEnded,
        batches: run.outputs[p].map((b) => b.ids.map(Number)),
      }));
    assert.deepEqual(actual, lanes, JSON.stringify(config));
  }
});

const keys = (batches: Pair[][]) => batches.map((b) => b.map(([k]) => k));

test("DF56 drained TopK matches native partition keys without fixing a tie winner", () => {
  assert.equal(native.sorts.length, 4);
  for (const { lanes, ...config } of native.sorts) {
    const { inputBatches, rowsPerBatch, partitions, direction, fetch } = config;
    const input = sortFixture(inputBatches, rowsPerBatch);
    const run = buildSortRun(runDataFusion, config);
    const actual = run.lanes.map(({ output }) =>
      output.map((b) =>
        b.rows.map(({ k, v }): Pair => [k === null ? null : Number(k), v!]),
      ),
    );
    assert.deepEqual(actual.map(keys), lanes.map(keys), JSON.stringify(config));
    const best = (values: (number | null)[]) =>
      values.sort((a, b) => compareSortKeys(a, b, direction)).slice(0, fetch);
    // A shared filter can leave a nonempty lane with fewer than K rows.
    // Across all lanes the winners must still cover the global best K keys.
    for (const outputs of [actual, lanes]) {
      outputs.forEach((batches, p) => {
        const supplied = input.filter((_, b) => b % partitions === p).flat();
        const available = new Map(supplied.map(({ k, v }) => [v, k]));
        assert.ok(batches.flat().length <= fetch);
        for (const [k, v] of batches.flat()) {
          assert.equal(available.get(v), k);
          available.delete(v);
        }
      });
      assert.deepEqual(
        best(outputs.flat(2).map(([k]) => k)),
        best(input.flat().map(({ k }) => k)),
      );
    }
  }
});

test("DF56 ORDER BY LIMIT 3 OFFSET 2 matches both native merge and limit batches", () => {
  const { merge, batches, ...config } = native.connected;
  const run = buildMergeRun(runDataFusion, config);
  assert.equal(run.mergeFetch, 5);
  assert.deepEqual(run.limit, { skip: 2, fetch: 3 });
  assert.deepEqual(keys(merge), [[1, 2, 3, 3], [4]]);
  assert.deepEqual(keys(batches), [[3, 3], [4]]);
  // Neither boundary cuts a tie. Compare row multisets across batch boundaries.
  const check = (outputs: typeof run.outputs, expected: Pair[][]) => {
    const actual = outputs.map((b) => b.rows.map(({ k, v }): Pair => [k, v]));
    assert.deepEqual(keys(actual), keys(expected));
    assert.deepEqual(actual.flat().sort(), expected.flat().sort());
  };
  check(run.outputs, merge);
  check(run.limitOutputs, batches);
});
