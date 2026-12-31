import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateLessonFixture,
  createAggregateComparison,
  DEFAULT_AGGREGATE,
} from "../../src/core/aggregate.ts";
import type { AggregateConfig } from "../../src/core/aggregate.ts";
import { createAggregatePipeline } from "../../src/core/aggregatePipeline.ts";
import type { AggregatePipelineScenario } from "../../src/core/aggregatePipeline.ts";
import {
  aggregateComparisonFromDataFusion,
  aggregatePipelineFromDataFusion,
} from "../../src/core/aggregateRecording.ts";
import { runDataFusion } from "./dataFusion.ts";
import {
  completedPolls,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";
import {
  aggregateFrame,
  prepareAggregate,
} from "../../src/core/aggregatePlan.ts";

test("Partial([0]) emits the same completed prefix after each sorted input as DataFusion 56", () => {
  const recording = runDataFusion(
    "SELECT fk, qty, count(*) FROM (SELECT * FROM r ORDER BY fk LIMIT 100) GROUP BY fk, qty",
    {
      targetPartitions: 1,
      batchSize: 4,
      tables: {
        r: {
          columns: [
            { name: "fk", type: "int32" },
            { name: "qty", type: "int32" },
          ],
          batches: [
            [
              [1, 1],
              [1, 2],
              [1, 1],
              [1, 2],
            ],
            [
              [1, 1],
              [2, 1],
              [2, 1],
              [2, 2],
            ],
            [
              [3, 2],
              [3, 3],
              [4, 1],
              [4, 2],
            ],
          ].map((batch) => batch.map(([fk, qty]) => ({ fk, qty }))),
        },
      },
    },
  );
  const agg = nodeNamed(recording, "AggregateExec");
  const [sort] = recording.nodes[agg].children;
  assert.match(
    recording.nodes[agg].display,
    /group_clustering_mode=Partial\(\[0\]\)/,
  );
  const polls = completedPolls(recording);
  const inputs = polls.filter((p) => p.node === sort);
  // Use actual batches: order within a first-key run is unspecified.
  const prepared = prepareAggregate(
    {
      mode: "Single",
      fn: "COUNT",
      keys: ["fk", "qty"],
      partitions: 1,
      order: "clustered",
      groupClusteringMode: "Partial([0])",
    },
    {
      outputBatchSize: 4,
      batches: [
        inputs
          .filter((p) => p.result === "batch")
          .map((p) => ({
            id: `b${p.seq}`,
            partition: 0,
            at: p.seq,
            rows: p.rows!.map(({ fk, qty }, i) => ({
              id: `${p.seq}:${i}`,
              key: `${fk}:${qty}`,
              clusterKey: fk!,
              kind: "raw" as const,
              value: 1,
              lineage: [`b${p.seq}`],
            })),
          })),
      ],
      endAt: [inputs.find((p) => p.result === "end")!.seq],
    },
  );
  const actual = prepared.run!.events.filter((e) => e.kind === "output");
  const expected = polls.filter((p) => p.node === agg && p.result === "batch");
  assert.deepEqual(
    actual.map((e) => e.rows!.length),
    [2, 4, 2],
  );
  assert.deepEqual(
    actual.map((e) => [
      e.at,
      e.rows!.map((r) => [r.key, r.kind === "value" && r.value]).sort(),
    ]),
    expected.map((p) => [
      inputs.filter((input) => input.seq < p.seq).at(-1)!.seq,
      p
        .rows!.map((r) => [`${r.fk}:${r.qty}`, Number(r["count(Int64(1))"])])
        .sort(),
    ]),
  );
});

test("four-partition Final merges DataFusion 56 exchange states, including all-negative MAX", () => {
  const recording = runDataFusion(
    "SELECT key, COUNT(val) AS n, MAX(val) AS m FROM t GROUP BY key",
    {
      targetPartitions: 4,
      batchSize: 1024,
      tables: {
        t: {
          columns: [
            { name: "key", type: "utf8", nullable: false },
            { name: "val", type: "float64", nullable: false },
          ],
          partitions: [
            [
              [
                { key: "a", val: -8 },
                { key: "b", val: 0 },
              ],
            ],
            [[{ key: "a", val: -3 }]],
            [[{ key: "b", val: -1 }]],
            [[{ key: "a", val: -6 }]],
          ],
        },
      },
    },
  );
  assert.equal(recording.engineVersion, "56.0.0");
  assert.match(recording.plan, /mode=FinalPartitioned/);
  assert.match(recording.plan, /mode=Partial/);
  const exchange = nodeNamed(recording, "RepartitionExec");
  assert.equal(recording.nodes.find((n) => n.node === exchange)?.partitions, 4);
  const polls = completedPolls(recording);
  assert.ok(!polls.some((e) => e.result === "error"));
  const root = recording.nodes.at(-1)!.node;
  const results = polls
    .filter((e) => e.node === root)
    .flatMap((e) => e.rows ?? []);
  for (const fn of ["COUNT", "MAX"] as const) {
    // Preserve actual exchange batches and partition placement. Sequence
    // numbers establish order only; this is not a measured time interval.
    const parts = Array.from({ length: 4 }, (_, p) =>
      polls.filter((e) => e.node === exchange && e.partition === p),
    );
    const plan = prepareAggregate(
      {
        fn,
        mode: "FinalPartitioned",
        order: "unordered",
        partitions: 4,
        keys: ["key"],
      },
      {
        outputBatchSize: 1024,
        batches: parts.map((events) =>
          events
            .filter((e) => e.result === "batch")
            .map((e) => ({
              partition: e.partition,
              id: `B${e.seq}`,
              at: e.seq,
              rows: e.rows!.map((r, i) => {
                const id = `${e.seq}:${i}`;
                const base = {
                  kind: "state" as const,
                  key: r.key!,
                  id,
                  lineage: [id],
                };
                return fn === "COUNT"
                  ? { ...base, fn, count: Number(r["count(t.val)[count]"]) }
                  : { ...base, fn, max: Number(r["max(t.val)[value]"]) };
              }),
            })),
        ),
        endAt: parts.map(
          (events) => events.find((e) => e.result === "end")!.seq,
        ),
      },
    );
    const actual = aggregateFrame(plan, plan.run!.duration)
      .snapshot!.outputs.flat()
      .map((r) => [r.key, r.kind === "value" && r.value])
      .sort();
    assert.deepEqual(
      actual,
      results.map((r) => [r.key, Number(fn === "COUNT" ? r.n : r.m)]).sort(),
    );
    assert.deepEqual(
      actual,
      fn === "COUNT"
        ? [
            ["a", 3],
            ["b", 2],
          ]
        : [
            ["a", -3],
            ["b", 0],
          ],
    );
  }
});

test("DataFusion aggregate comparison runs match AggregateMachine values", () => {
  for (const fn of ["AVG", "SUM", "COUNT", "MAX"] as const) {
    for (const rowsPerBatch of [2, 3, 4]) {
      const config: AggregateConfig = {
        ...DEFAULT_AGGREGATE,
        fn,
        rowsPerBatch,
      };
      const got = aggregateComparisonFromDataFusion(runDataFusion, config);
      const expected = createAggregateComparison(
        config,
        aggregateLessonFixture(config),
      );
      assert.deepEqual(got, expected, `${fn} rowsPerBatch=${rowsPerBatch}`);
    }
  }
});

test("DataFusion aggregate pipeline runs match createAggregatePipeline values", () => {
  const scenarios: AggregatePipelineScenario[] = [
    "unordered",
    "sorted-hash",
    "sorted-preserve",
  ];
  for (const fn of ["AVG", "SUM", "COUNT", "MAX"] as const) {
    for (const scenario of scenarios) {
      const config = {
        ...DEFAULT_AGGREGATE,
        mode: "partial" as const,
        fn,
        partitions: 3,
        scenario,
      };
      const got = aggregatePipelineFromDataFusion(runDataFusion, config);
      const expected = createAggregatePipeline(config);
      assert.deepEqual(got, expected, `${fn} ${scenario}`);
    }
  }
});
