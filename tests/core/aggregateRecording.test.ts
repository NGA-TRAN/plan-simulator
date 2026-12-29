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

test("DataFusion aggregate comparison runs match AggregateMachine values", () => {
  for (const fn of ["AVG", "SUM"] as const) {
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
  for (const fn of ["AVG", "SUM"] as const) {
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
