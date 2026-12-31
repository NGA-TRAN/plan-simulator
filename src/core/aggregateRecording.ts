import { completedPolls } from "./datafusionRecording.ts";
import type { DataFusion, DataFusionTable } from "./datafusionRecording.ts";
import {
  aggregateLessonFixture,
  createAggregateComparison,
} from "./aggregate.ts";
import type {
  AggregateConfig,
  AggregateRow,
  AggregateRun,
} from "./aggregate.ts";
import { createAggregatePipeline } from "./aggregatePipeline.ts";
import {
  RIDE_GROUP_KEYS,
  stationCounts,
  stationHour,
  stationHourKey,
} from "./stationExamples.ts";
import type {
  AggregatePipeline,
  AggregatePipelineConfig,
} from "./aggregatePipeline.ts";

const AGGREGATE_COLUMNS: DataFusionTable["columns"] = [
  { name: "key", type: "utf8", nullable: false },
  { name: "val", type: "float64", nullable: false },
];

/** The SQL the lesson runs over table `t` (columns `key`, `val`). */
export const aggregateQuery = (fn: AggregateConfig["fn"]) =>
  `SELECT key, ${fn}(val) AS agg FROM t GROUP BY key`;

const runAggregateValues = (
  dataFusion: DataFusion,
  fn: AggregateConfig["fn"],
  partitions: { key: string; val: number }[][][],
): Map<string, number> =>
  measuredGroups(
    dataFusion(aggregateQuery(fn), {
      targetPartitions: partitions.length,
      tables: {
        t: { columns: AGGREGATE_COLUMNS, partitions },
      },
    }),
    (row) => row.key,
  );

function measuredGroups(
  recording: ReturnType<DataFusion>,
  groupKey: (row: Record<string, string | null>) => string | null,
) {
  if (!recording.nodes.some((n) => n.name === "AggregateExec"))
    throw new Error(`Expected AggregateExec in plan:\n${recording.plan}`);
  const root = recording.nodes.at(-1)!.node;
  const values = new Map<string, number>();
  for (const poll of completedPolls(recording)) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    if (poll.node === root && poll.result === "batch") {
      for (const row of poll.rows ?? []) {
        const key = groupKey(row);
        if (key !== null && row.agg !== null) values.set(key, Number(row.agg));
      }
    }
  }
  return values;
}

const withMeasuredValue = (
  row: AggregateRow,
  measured: Map<string, number>,
): AggregateRow => {
  if (row.kind !== "value") return row;
  const value = measured.get(row.key);
  if (value === undefined)
    throw new Error(`DataFusion did not return group ${row.key}`);
  return { ...row, value };
};

const applyMeasuredValues = (
  run: AggregateRun,
  measured: Map<string, number>,
): AggregateRun => ({
  ...run,
  events: run.events.map((event) =>
    event.kind === "output" && event.rows
      ? {
          ...event,
          rows: event.rows.map((row) => withMeasuredValue(row, measured)),
        }
      : event,
  ),
});

/**
 * Runs DataFusion's `AggregateExec` on the lesson's fixture and uses its
 * measured group values for the order-comparison runs. Ordering-based early
 * emission and teaching times come from `AggregateMachine`.
 */
export function aggregateComparisonFromDataFusion(
  dataFusion: DataFusion,
  config: AggregateConfig,
) {
  const fixture = aggregateLessonFixture(config);
  const measured = runAggregateValues(
    dataFusion,
    config.fn,
    fixture.map((rows) => [
      rows.map((row) => {
        if (row.kind !== "raw") throw new Error("Expected raw input row");
        return { key: row.key, val: row.value };
      }),
    ]),
  );
  const comparison = createAggregateComparison(config, fixture);
  return {
    ...comparison,
    runs: comparison.runs.map((run) => applyMeasuredValues(run, measured)),
  };
}

/** Measure counts once on the same rides; each supplied order has its own
 * illustrative group lifetime, not a replay of the SQL planner's choices. */
export function stationComparisonFromDataFusion(
  dataFusion: DataFusion,
  partitions: number,
  outputBatchSize: number,
) {
  const runs = (
    ["unordered", "sorted", "clustered", "partially-clustered"] as const
  ).map((order) => stationCounts(partitions, outputBatchSize, order).run);
  const { inputs, config } = runs[0];
  const recording = dataFusion(
    'SELECT "stationID", "time", COUNT(*) AS agg FROM rides GROUP BY "stationID", "time"',
    {
      targetPartitions: partitions,
      batchSize: outputBatchSize,
      tables: {
        rides: {
          columns: RIDE_GROUP_KEYS.map((name) => ({
            name,
            type: "int32",
            nullable: false,
          })),
          partitions: inputs.map((part) =>
            part.map((b) =>
              b.rows.map((row) => {
                const [stationID, time] = stationHour(row.key);
                return { stationID, time };
              }),
            ),
          ),
        },
      },
    },
  );
  const measured = measuredGroups(recording, (row) =>
    stationHourKey(Number(row.stationID), Number(row.time)),
  );
  return {
    config,
    runs: runs.map((run) => applyMeasuredValues(run, measured)),
    duration: Math.max(...runs.map((run) => run.duration)),
    totalRows: inputs.flat().reduce((sum, b) => sum + b.rows.length, 0),
  };
}

/**
 * Runs DataFusion's multi-partition `AggregateExec` (Partial → Hash
 * Repartition → FinalPartitioned) on the pipeline's input partitions and uses
 * its measured final group values in the pipeline's final outputs.
 */
export function aggregatePipelineFromDataFusion(
  dataFusion: DataFusion,
  config: AggregatePipelineConfig,
): AggregatePipeline {
  const pipeline = createAggregatePipeline(config);
  const partitions = pipeline.partial.inputs.map((batches) =>
    batches.map((batch) =>
      batch.rows.map((row) => {
        if (row.kind !== "raw") throw new Error("Expected raw input row");
        return { key: row.key, val: row.value };
      }),
    ),
  );
  const measured = runAggregateValues(dataFusion, config.fn, partitions);
  return {
    ...pipeline,
    final: applyMeasuredValues(pipeline.final, measured),
    resultLinks: pipeline.resultLinks.map((link) => ({
      ...link,
      rows: link.rows.map((row) => withMeasuredValue(row, measured)),
    })),
  };
}
