import {
  dateBin,
  projectCells,
  type ProjectedBatch,
  type ProjectedRow,
  type ProjectionExpression,
} from "./projection.ts";

/** Names refer to columns reaching this physical node, not the table schema. */
export type ProjectionPlan = {
  partitions: number;
  inputColumns: readonly string[];
  expressions: readonly ProjectionExpression<string>[];
};

type InputBatch = {
  id: string;
  outputId?: string;
  rows: readonly ProjectedRow[];
  /** Optional illustrative lead-in. Input and output commit together at `at`. */
  start?: number;
  at: number;
};

export type ProjectionStream = {
  batches: readonly (readonly InputBatch[])[];
  endAt: readonly number[];
};

type ProjectionWork = {
  partition: number;
  input: InputBatch;
  output: ProjectedBatch;
};

export type PreparedProjection = {
  plan: ProjectionPlan;
  columns: string[];
  run?: {
    work: ProjectionWork[][];
    endAt: readonly number[];
    duration: number;
  };
};

function unique(seen: Set<string>, value: string, label: string) {
  if (!value?.trim() || seen.has(value))
    throw new Error(`Missing or duplicate ${label}: ${value}`);
  seen.add(value);
}

function projectionSchema({
  partitions,
  inputColumns,
  expressions,
}: ProjectionPlan) {
  if (!Number.isSafeInteger(partitions) || partitions < 1)
    throw new Error("Invalid projection partition count");
  const inputs = new Set<string>();
  for (const name of inputColumns) unique(inputs, name, "input column");
  const outputs = new Set<string>();
  for (const expr of expressions) {
    unique(outputs, expr.output, "output column");
    switch (expr.kind) {
      case "date-bin":
      case "column":
        if (expr.kind === "date-bin") dateBin(null, expr.width, expr.origin);
        if (!inputs.has(expr.input))
          throw new Error(`Invalid input column for ${expr.output}`);
        break;
      case "add":
      case "multiply":
        if (
          expr.inputs?.length !== 2 ||
          expr.inputs.some((name) => !inputs.has(name))
        )
          throw new Error(`Expected two input columns for ${expr.output}`);
        break;
      default:
        throw new Error("Unsupported projection expression");
    }
  }
  return [...outputs];
}

/** Prepare each batch once. No supplied stream means unknown execution, not EOF. */
export function prepareProjection(
  supplied: ProjectionPlan,
  stream?: ProjectionStream,
): PreparedProjection {
  const plan = structuredClone(supplied);
  const columns = projectionSchema(plan);
  if (!stream) return { plan, columns };
  if (
    stream.batches.length !== plan.partitions ||
    stream.endAt.length !== plan.partitions
  )
    throw new Error("Expected batches and end times for each partition");

  const { batches, endAt } = structuredClone(stream);
  const inputIds = new Set<string>();
  const outputIds = new Set<string>();
  const rowIds = new Set<string>();
  const work = Array.from(batches, (part, partition) => {
    if (!part) throw new Error(`Missing batches for partition ${partition}`);
    let previous = 0;
    const polls = Array.from(part, (input) => {
      if (!input) throw new Error(`Missing batch in partition ${partition}`);
      const { at, start = at, id, outputId = id } = input;
      if (
        !Number.isFinite(at) ||
        !Number.isFinite(start) ||
        start < previous ||
        at < start
      )
        throw new Error(
          `Invalid projection schedule in partition ${partition}`,
        );
      previous = at;
      unique(inputIds, id, "input batch ID");
      unique(outputIds, outputId, "output batch ID");
      const rows = Array.from(input.rows, (row) => {
        if (!row) throw new Error(`Missing row in batch ${id}`);
        unique(rowIds, row.id, "row ID");
        for (const name of plan.inputColumns) {
          if (!Object.hasOwn(row.cells, name) || row.cells[name] === undefined)
            throw new Error(`Missing projection input column ${name}`);
          const value = row.cells[name];
          if (
            value !== null &&
            typeof value !== "string" &&
            !Number.isFinite(value)
          )
            throw new Error(`Unsupported projection input value for ${name}`);
        }
        return { ...row, cells: projectCells(row.cells, plan.expressions) };
      });
      return { partition, input, output: { id: outputId, columns, rows } };
    });
    if (!Number.isFinite(endAt[partition]) || endAt[partition] < previous)
      throw new Error(`Invalid projection end time in partition ${partition}`);
    return polls;
  });
  const duration = endAt.reduce((latest, at) => Math.max(latest, at), 0);
  return { plan, columns, run: { work, endAt, duration } };
}

/** Read the host playhead in either direction. Preview work is not returned data. */
export function projectionFrame(
  { plan, columns, run }: PreparedProjection,
  time: number,
) {
  if (!Number.isFinite(time) || time < 0)
    throw new Error("Invalid playhead time");
  const working: ProjectionWork[] = [];
  const outputs = run?.work.map((part) => {
    const returned: ProjectedBatch[] = [];
    for (const poll of part) {
      const { start, at } = poll.input;
      if (at > time) {
        if (start !== undefined && start <= time) working.push(poll);
        break;
      }
      returned.push(poll.output);
    }
    return returned;
  });
  const ended = run?.endAt.map((at) => at <= time);
  const snapshot = outputs &&
    ended && {
      outputs,
      ended,
      done: ended.every(Boolean),
      consumed: outputs.map((part) =>
        part.reduce((n, batch) => n + batch.rows.length, 0),
      ),
    };
  return { plan, columns, time, working: run && working, snapshot };
}
