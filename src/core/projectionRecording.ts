import { completedPolls, nodeNamed } from "./datafusionRecording.ts";
import type {
  DataFusionOptions,
  DataFusionRecording,
  RecordedRow,
} from "./datafusionRecording.ts";
import type { LessonEvent } from "./lessonTrace.ts";
import {
  arithmeticProjectionFixture,
  dateBin,
  dateBinProjectionFixture,
  projectionExpressions,
  projectionFixture,
} from "./projection.ts";
import type {
  ProjectedBatch,
  ProjectedRow,
  ProjectionConfig,
  ProjectionExpression,
  ProjectionMachine,
  ProjectionRow,
  ProjectionState,
} from "./projection.ts";

/** What the Projection lesson draws: a DataFusion run, or a model run in tests. */
export type ProjectionRun = Pick<
  ProjectionMachine,
  "config" | "inputs" | "expressions" | "initial" | "events" | "time"
>;

const projectionInputs = (config: ProjectionConfig): ProjectionRow[][] =>
  config.preset === "arithmetic"
    ? arithmeticProjectionFixture(
        config.partitions,
        config.batchesPerPartition,
        config.rowsPerBatch,
      )
    : config.preset === "date-bin"
      ? dateBinProjectionFixture(
          config.partitions,
          config.batchesPerPartition,
          config.rowsPerBatch,
        )
      : projectionFixture(config.partitions);

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

const sqlExpr = (expr: ProjectionExpression): string => {
  switch (expr.kind) {
    case "column":
      return `${expr.input} AS ${quoteIdent(expr.output)}`;
    case "add":
      return `a + b AS ${quoteIdent(expr.output)}`;
    case "multiply":
      return `a * b AS ${quoteIdent(expr.output)}`;
    case "date-bin":
      return `CAST(date_bin(INTERVAL '${expr.width} seconds', to_timestamp_seconds(${expr.input}), to_timestamp_seconds(${expr.origin})) AS BIGINT) / 1000000000 AS ${quoteIdent(expr.output)}`;
  }
};

/** The SQL the lesson runs over table `t` for these settings. */
export const projectionQuery = (config: ProjectionConfig): string => {
  dateBin(0, config.width, config.origin);
  const expressions = projectionExpressions(config);
  if (!expressions.length)
    throw new Error("DataFusion SQL requires at least one projected column");
  return `SELECT ${expressions.map(sqlExpr).join(", ")} FROM t`;
};

const chunk = <T>(rows: T[], size: number): T[][] => {
  const batches: T[][] = [];
  for (let i = 0; i < rows.length; i += size)
    batches.push(rows.slice(i, i + size));
  return batches;
};

/** The lesson's partitioned input as DataFusion options. */
export const projectionRecordingOptions = (
  config: ProjectionConfig,
): DataFusionOptions => {
  const inputs = projectionInputs(config);
  const isArithmetic = config.preset === "arithmetic";
  return {
    targetPartitions: config.partitions,
    batchSize: config.rowsPerBatch,
    tables: {
      t: {
        columns: isArithmetic
          ? [
              { name: "a", type: "int64", nullable: false },
              { name: "b", type: "int64", nullable: false },
            ]
          : [
              { name: "key", type: "utf8", nullable: false },
              { name: "timestamp", type: "int64", nullable: true },
              { name: "value", type: "int64", nullable: false },
            ],
        partitions: inputs.map((rows) =>
          chunk(rows, config.rowsPerBatch).map((batch) =>
            batch.map(
              (row): Record<string, string | number | boolean | null> =>
                "a" in row
                  ? { a: row.a, b: row.b }
                  : {
                      key: row.key,
                      timestamp: row.timestamp,
                      value: row.value,
                    },
            ),
          ),
        ),
      },
    },
  };
};

const parseCell = (
  expr: ProjectionExpression,
  raw: string | null | undefined,
): number | string | null => {
  if (raw === undefined)
    throw new Error(`Missing recorded column ${expr.output}`);
  if (raw === null) return null;
  if (expr.kind === "column" && expr.input === "key") return raw;
  return Number(raw);
};

const projectedBatchRows = (
  source: ProjectionRow[],
  recorded: RecordedRow[],
  expressions: readonly ProjectionExpression[],
): ProjectedRow[] => {
  if (recorded.length !== source.length)
    throw new Error(
      `Expected ${source.length} projected rows, got ${recorded.length}`,
    );
  return recorded.map((row, i) => {
    const cells: ProjectedRow["cells"] = {};
    for (const expr of expressions)
      cells[expr.output] = parseCell(expr, row[expr.output]);
    return { id: source[i].id, cells };
  });
};

/**
 * Turns a recorded `ProjectionExec` over `DataSourceExec` run into the lesson's
 * run. Measured: each partition's input and projected output batches and their
 * cell values. Teaching times: each batch on a partition takes 2 units, with
 * input and output on the same poll.
 */
export function projectionRunFromRecording(
  config: ProjectionConfig,
  recording: DataFusionRecording,
): ProjectionRun {
  if (recording.nodes.length !== 2)
    throw new Error(
      `Expected ProjectionExec over DataSourceExec, got:\n${recording.plan}`,
    );
  const sourceNode = nodeNamed(recording, "DataSourceExec");
  const projectionNode = nodeNamed(recording, "ProjectionExec");
  const inputs = projectionInputs(config);
  const expressions = projectionExpressions(config);
  const columns = expressions.map((e) => e.output);
  const inputBatches = inputs.map((rows) => chunk(rows, config.rowsPerBatch));

  const outputBatches: RecordedRow[][][] = inputs.map(() => []);
  const inputCount = inputs.map(() => 0);
  const finished = inputs.map(() => false);
  for (const poll of completedPolls(recording)) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    if (poll.node === sourceNode && poll.result === "batch")
      inputCount[poll.partition]++;
    else if (poll.node === projectionNode && poll.result === "batch")
      outputBatches[poll.partition].push(poll.rows ?? []);
    else if (poll.node === projectionNode && poll.result === "end")
      finished[poll.partition] = true;
  }
  if (!finished.every(Boolean))
    throw new Error("The recording ended before ProjectionExec finished");

  const initial: ProjectionState = {
    status: "running",
    outputs: inputs.map(() => []),
    consumed: inputs.map(() => 0),
  };
  const state = structuredClone(initial);
  const events: LessonEvent<ProjectionState>[] = [];
  const record = (
    at: number,
    kind: string,
    partition: number,
    ids: string[] = [],
  ) =>
    events.push({
      at,
      sequence: events.length + 1,
      kind,
      partition,
      ids,
      state: structuredClone(state),
    });

  const maxBatches = Math.max(0, ...inputBatches.map((b) => b.length));
  let last = 0;
  for (let b = 0; b < maxBatches; b++) {
    const at = (b + 1) * 2;
    for (let p = 0; p < inputs.length; p++) {
      const source = inputBatches[p][b];
      if (!source) continue;
      if (b >= inputCount[p] || b >= outputBatches[p].length)
        throw new Error(`Missing recorded batch P${p}-B${b + 1}`);
      last = Math.max(last, at);
      const ids = source.map((r) => r.id);
      state.consumed[p] += source.length;
      record(at, "input", p, ids);
      const batch: ProjectedBatch = {
        id: `P${p}-B${b + 1}`,
        columns,
        rows: projectedBatchRows(source, outputBatches[p][b], expressions),
      };
      state.outputs[p].push(batch);
      record(at, "output", p, ids);
    }
  }
  state.status = "complete";
  record(last + 0.1, "complete", 0);

  return {
    config: { ...config },
    inputs,
    expressions,
    initial,
    events,
    time: events.at(-1)!.at,
  };
}
