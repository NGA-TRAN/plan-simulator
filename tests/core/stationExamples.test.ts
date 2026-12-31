import assert from "node:assert/strict";
import test from "node:test";
import { aggregateFrame } from "../../src/core/aggregatePlan.ts";
import { hashJoinFrame } from "../../src/core/hashJoinPlan.ts";
import {
  stationCounts,
  stationJoin,
  stationHour,
} from "../../src/core/stationExamples.ts";
import { stationComparisonFromDataFusion } from "../../src/core/aggregateRecording.ts";
import { aggregateSnapshot } from "../../src/core/aggregate.ts";
import { runDataFusion } from "./dataFusion.ts";

test("each input demonstrates its guarantee on the same stationID and time columns", () => {
  const contiguous = (keys: string[]) =>
    keys.filter((k, i) => k !== keys[i - 1]).length === new Set(keys).size;
  for (const order of [
    "unordered",
    "sorted",
    "clustered",
    "partially-clustered",
  ] as const) {
    const { plan, run } = stationCounts(3, 4, order);
    assert.deepEqual(plan.keys, ["stationID", "time"]);
    for (const batches of run.inputs) {
      const rows = batches.flatMap((b) => b.rows);
      const pairs = rows.map((r) => r.key);
      const stations = rows.map((r) => String(stationHour(r.key)[0]));
      assert.equal(
        contiguous(pairs),
        order === "sorted" || order === "clustered",
      );
      assert.equal(
        contiguous(stations),
        order === "sorted" || order === "partially-clustered",
      );
      assert.equal(
        pairs.every((key, i) => !i || pairs[i - 1] <= key),
        order === "sorted",
      );
      if (order === "partially-clustered")
        assert.deepEqual(
          rows.map((r) => r.clusterKey),
          stations,
        );
    }
  }
});

test("all four orderings count the same rides with the same batch boundaries and independent group lifetimes", () => {
  for (const partitions of [1, 2, 3])
    for (const target of [2, 4]) {
      const { runs, totalRows } = stationComparisonFromDataFusion(
        runDataFusion,
        partitions,
        target,
      );
      assert.equal(totalRows, partitions * 10);
      assert.deepEqual(
        runs.map((r) => r.config.groupClusteringMode ?? r.order),
        ["unordered", "sorted", "clustered", "Partial([0])"],
      );
      const inputs = runs.map((run) =>
        run.inputs.map((part) =>
          part
            .flatMap((b) => b.rows.map((row) => `${row.id}:${row.key}`))
            .sort(),
        ),
      );
      const results = runs.map((run) =>
        aggregateSnapshot(run, Infinity)
          .outputs.flat()
          .map((row) => [
            row.key,
            row.kind === "value" && row.value,
            [...row.lineage].sort(),
          ])
          .sort(),
      );
      for (let i = 0; i < 4; i++) {
        assert.deepEqual(inputs[i], inputs[0]);
        assert.deepEqual(results[i], results[0]);
        assert.equal(results[i].length, 7 * partitions);
        for (const part of runs[i].inputs)
          assert.deepEqual(
            part.map((b) => b.rows.length),
            [3, 2, 2, 3],
          );
        assert.ok(
          runs[i].events
            .filter((e) => e.kind === "output")
            .every((e) => e.rows!.length <= target),
        );
      }
      assert.deepEqual(
        runs.map((r) => r.events.find((e) => e.kind === "output")!.at),
        [10, 2, 2, 6],
      );
      assert.equal(aggregateSnapshot(runs[3], 4).rowsAtFirstOutput, undefined);
      if (partitions === 1)
        assert.deepEqual(
          runs.map((r) => aggregateSnapshot(r, Infinity).rowsAtFirstOutput),
          [10, 3, 3, 7],
        );
      assert.deepEqual(
        runs.map((r) => aggregateSnapshot(r, 4).groups[0].length),
        [5, 1, 1, 3],
      );
      const tuples = runs[1].inputs[0].flatMap((b) =>
        b.rows.map((r) => stationHour(r.key)),
      );
      assert.deepEqual(tuples.slice(0, 5), [
        [1, 9],
        [1, 9],
        [1, 10],
        [1, 10],
        [1, 11],
      ]);
    }
});

test("station lookup returns a full batch while the second index is still building", () => {
  const join = stationJoin(2, 4, true);
  const at = (t: number) => hashJoinFrame(join, t).snapshot!;
  assert.deepEqual(at(2).probe, [[], []]);
  assert.equal(at(3).buffered[0].length, 2);
  assert.deepEqual(at(5).buildReady, [true, false]);
  assert.deepEqual(at(5).outputs[0][0].rows[0].cells, {
    hour: 9,
    name: "Park",
  });
  assert.equal(at(7).lookups[0].at(-1)!.matches[0].buildIds.length, 0);
  assert.equal(at(9).buffered[0].length, 1);
  assert.deepEqual(at(11).ended, [true, false]);
  assert.deepEqual(
    at(13).outputs.map((part) => part.map((b) => b.rows.length)),
    [[4, 1], [4]],
  );
  assert.deepEqual(stationJoin(1, 2, false).columns, [
    "station",
    "name",
    "ref",
    "hour",
  ]);
});

test("station counts keep recurring hours open until the station changes", () => {
  const counts = stationCounts(2, 2);
  const at = (t: number) => aggregateFrame(counts, t).snapshot!;
  assert.deepEqual(
    at(4).groups[0].map((g) => g.count),
    [2, 2, 1],
  );
  assert.deepEqual(at(4).outputs[0], []);
  assert.deepEqual(
    at(6).outputs[0].map((r) => r.lineage.length),
    [2, 2, 1],
  );
  assert.deepEqual(
    at(6).groups[0].map((g) => g.clusterKey),
    ["2", "2"],
  );
  assert.deepEqual(at(10).ended, [true, false]);
  assert.equal(
    at(11)
      .outputs.flat()
      .flatMap((r) => r.lineage).length,
    20,
  );
  assert.equal(stationCounts(1, 4).plan.mode, "Single");
});
