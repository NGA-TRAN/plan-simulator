import { filterFrame, prepareFilter, type FilterPlan } from "./filterPlan.ts";
import {
  prepareMemoryScan,
  scanFrame,
  type ScanLaneSchedule,
} from "./memoryScanFrame.ts";
import {
  checkStream,
  checkTime,
  type PlanBatch,
  type PlanRow,
} from "./planStream.ts";
import {
  prepareProjection,
  projectionFrame,
  type ProjectionPlan,
} from "./projectionPlan.ts";

export type Field = { name: string; type: string; nullable: boolean };
export type SourceBatch = {
  sourcePartition: number;
  sourceBatch: number;
  rowCount: number;
};
export type BoundSource = {
  path: number[];
  table: string;
  schema: Field[];
  partitions: (SourceBatch & { rows: PlanRow[] })[][];
};
export type BoundStep = { path: number[]; schema: Field[] } & (
  | { operator: "FilterExec"; plan: FilterPlan }
  | { operator: "ProjectionExec"; plan: ProjectionPlan }
);
export type BoundPlan = {
  batchSize: number;
  source: BoundSource;
  steps: BoundStep[];
};

// Teaching units, not DataFusion costs. Partitions have independent clocks.
const transfer = 1;
const work = 0.5;
const finish = 0.25;

/** Whole assignments stay visible in the scan. DataFusion 56's
 * BatchSplitStream slices each large batch separately, never combining tails. */
function scanStage(source: BoundSource, batchSize: number) {
  const model = prepareMemoryScan({
    partitions: source.partitions.length,
    partitionSizes: source.partitions.map((p) => p.length),
    batches: source.partitions.map((part, p) =>
      part.map((b, i) => ({
        id: `P${p}-B${i + 1}`,
        rows: b.rowCount,
        lineage: {
          partition: b.sourcePartition,
          batchId: `B${b.sourceBatch + 1}`,
        },
      })),
    ),
  });
  const schedule = source.partitions.map(() => ({
    readAt: [] as number[],
    returns: [] as ScanLaneSchedule["returns"][number][],
    endAt: 0,
  }));
  const batches = source.partitions.map((part, p) => {
    const output: PlanBatch[] = [];
    part.forEach((batch, input) => {
      if (batch.rows.length !== batch.rowCount)
        throw new Error("Assigned scan row count mismatch");
      // An explicitly supplied zero-row batch is different from an empty partition.
      const count = Math.max(1, Math.ceil(batch.rowCount / batchSize));
      for (let slice = 0; slice < count; slice++) {
        const offset = slice * batchSize;
        const id = `P${p}-R${output.length + 1}`;
        const rows = batch.rows.slice(offset, offset + batchSize);
        output.push({ id, at: 0, rows });
        schedule[p].returns.push({ at: 0, input, id, rows: rows.length });
      }
    });
    return output;
  });
  const output = { batches, endAt: batches.map(() => 0) };
  return {
    operator: "DataSourceExec" as const,
    path: source.path,
    schema: source.schema,
    model,
    schedule,
    output,
  };
}

type Flight = {
  from: number;
  to: number | null;
  partition: number;
  batch: PlanBatch;
  until: number;
};

// First compute data dependencies with the Basic Operator models. An input's
// ordinal is its logical clock; N+1 is EOF. Two batches can become ready at
// the same ordinal, but they will need separate polls to leave the operator.
function unaryStage(step: BoundStep, child: PlanBatch[][], batchSize: number) {
  const { path, schema, operator } = step;
  const input = {
    batches: child.map((part) => part.map((b, i) => ({ ...b, at: i + 1 }))),
    endAt: child.map((part) => part.length + 1),
  };
  const endAt = child.map(() => 0);
  if (step.operator === "FilterExec") {
    const model = prepareFilter(step.plan, {
      ...input,
      outputBatchSize: batchSize,
    });
    const run = model.run!;
    run.input = { ...input, outputBatchSize: batchSize };
    const batches = run.parts.map((part) => part.outputs);
    return {
      operator: step.operator,
      path,
      schema,
      input,
      model,
      ready: batches.map((part) => part.map((b) => b.at)),
      output: { batches, endAt },
    };
  }
  if (step.operator === "ProjectionExec") {
    const model = prepareProjection(step.plan, input);
    const run = model.run!;
    run.endAt = endAt;
    const batches = run.work.map((part, p) =>
      part.map((poll, i) => {
        poll.input = input.batches[p][i];
        return { id: poll.output.id, rows: poll.output.rows, at: 0 };
      }),
    );
    return {
      operator: step.operator,
      path,
      schema,
      input,
      model,
      ready: batches.map((part) => part.map((_, i) => i + 1)),
      output: { batches, endAt },
    };
  }
  throw new Error(`Unsupported unary step: ${operator}`);
}

type Scan = ReturnType<typeof scanStage>;
type Stage = Scan | ReturnType<typeof unaryStage>;

/** Resolve dependencies for one result lane. A filter may need several
 * inputs or already have output ready. This models batch availability,
 * not poll_next calls, task wakeups or the runtime's partition selection. */
function pullLane(stages: Stage[], partition: number, flights: Flight[]) {
  let time = 0;
  const cursor = stages.map(() => ({
    consumed: 0,
    returned: 0,
    inputEnded: false,
  }));
  function pull(i: number): PlanBatch | undefined {
    const stage = stages[i];
    const lane = cursor[i];
    const batch: PlanBatch = stage.output.batches[partition][lane.returned];
    if (stage.operator === "DataSourceExec") {
      const scan = stage.schedule[partition];
      if (batch) {
        const slice = scan.returns[lane.returned];
        if (slice.input === scan.readAt.length) scan.readAt.push(time);
        batch.start = time;
        time += work;
        slice.at = time;
      } else {
        time += finish;
        scan.endAt = time;
      }
    } else {
      const needed = stage.ready[partition][lane.returned] ?? Infinity;
      while (!lane.inputEnded && lane.consumed < needed) {
        const child = pull(i - 1);
        if (!child) {
          time += finish;
          lane.inputEnded = true;
          stage.input.endAt[partition] = time;
          break;
        }
        const input = stage.input.batches[partition][lane.consumed];
        input.start = time;
        time += work;
        input.at = time;
        if (stage.operator === "FilterExec")
          stage.model.run!.parts[partition].evaluations[lane.consumed].at =
            time;
        lane.consumed++;
      }
    }
    if (!batch) {
      stage.output.endAt[partition] = time;
      return;
    }
    lane.returned++;
    batch.at = time;
    time += transfer;
    flights.push({
      from: i,
      to: i === stages.length - 1 ? null : i + 1,
      partition,
      batch,
      until: time,
    });
    return batch;
  }
  const results: PlanBatch[] = [];
  for (;;) {
    const batch = pull(stages.length - 1);
    if (!batch) return { results, endAt: time };
    results.push({ ...batch, start: time, at: time });
  }
}

/** Bound expansion before cloning rows or preparing any operator. Each
 * supported step preserves or reduces the number of rows. */
export function fitsUnaryBudget(plan: BoundPlan) {
  const assigned = plan.source.partitions.flat();
  const rows = assigned.reduce((n, b) => n + b.rows.length, 0);
  const slices = assigned.reduce(
    (n, b) => n + Math.max(1, Math.ceil(b.rows.length / plan.batchSize)),
    0,
  );
  const chain = [plan.source, ...plan.steps];
  return (
    slices * chain.length <= 100_000 &&
    rows * chain.reduce((n, node) => n + node.schema.length, 0) <= 2_000_000
  );
}

/** Finite, fully consumed, partition-preserving chains only. */
export function prepareUnaryPlan(plan: BoundPlan) {
  if (!Number.isSafeInteger(plan.batchSize) || plan.batchSize < 1)
    throw new Error("Invalid scan batch size");
  if (!fitsUnaryBudget(plan))
    throw new RangeError("Execution exceeds the bounded unary plan budget");
  const chain = [plan.source, ...plan.steps];
  for (const [i, node] of chain.entries()) {
    if (
      node.path.length !== chain.length - 1 - i ||
      node.path.some((index) => index !== 0)
    )
      throw new Error("Expected consecutive physical paths in a unary plan");
  }
  const { source, steps, batchSize } = structuredClone(plan);
  const scan = scanStage(source, batchSize);
  const stages: Stage[] = [scan];
  for (const step of steps)
    stages.push(unaryStage(step, stages.at(-1)!.output.batches, batchSize));
  const flights: Flight[] = [];
  const lanes = source.partitions.map((_, p) => pullLane(stages, p, flights));
  const results = {
    batches: lanes.map((l) => l.results),
    endAt: lanes.map((l) => l.endAt),
  };
  const duration = Math.max(...results.endAt);
  const times = new Set([0, ...results.endAt]);
  for (const stage of stages) {
    checkStream(lanes.length, stage.output);
    for (const at of stage.output.endAt) times.add(at);
    if (stage.operator === "DataSourceExec") {
      for (const part of stage.schedule)
        for (const at of part.readAt) times.add(at);
    } else {
      stage.model.run!.duration = Math.max(...stage.output.endAt);
      for (const part of stage.input.batches)
        for (const batch of part) times.add(batch.at);
    }
  }
  for (const f of flights) {
    times.add(f.batch.at);
    times.add(f.until);
  }
  return {
    stages,
    flights,
    transfer,
    results,
    duration,
    stops: [...times].sort((a, b) => a - b),
    batchSize,
    table: source.table,
  };
}

export type UnaryRun = ReturnType<typeof prepareUnaryPlan>;

/** Pure seek in either direction. History stays in the operator details;
 * only batches between return and acceptance occupy a connection. */
export function unaryFrame(run: UnaryRun, time: number) {
  checkTime(time);
  const stages = run.stages.map((stage) => {
    const { path } = stage;
    switch (stage.operator) {
      case "DataSourceExec":
        return {
          operator: stage.operator,
          path,
          frame: scanFrame(stage.model, stage.schedule, time),
        };
      case "FilterExec":
        return {
          operator: stage.operator,
          path,
          frame: filterFrame(stage.model, time, stage.output.endAt),
        };
      case "ProjectionExec":
        return {
          operator: stage.operator,
          path,
          frame: projectionFrame(stage.model, time),
        };
    }
  });
  return {
    time,
    stages,
    flights: run.flights.filter((f) => f.batch.at <= time && time < f.until),
    results: run.results.batches.map((part) =>
      part.filter((batch) => batch.at <= time),
    ),
    ended: run.results.endAt.map((at) => at <= time),
    done: time >= run.duration,
  };
}
