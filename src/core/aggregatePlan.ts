import {
  AGGREGATE_FUNCTIONS,
  AggregateMachine,
  aggregateSnapshot,
  type AggregateConfig,
  type AggregateInputStream,
  type AggregateOrder,
  type AggregateRun,
} from "./aggregate.ts";
import { checkOptions } from "./planStream.ts";

const stages = {
  Single: "single",
  SinglePartitioned: "single",
  Partial: "partial",
  Final: "final",
  FinalPartitioned: "final",
} as const;

/** One physical node. The host supplies a stable key for each complete key tuple. */
export type AggregatePlan = {
  mode: keyof typeof stages;
  fn: AggregateConfig["fn"];
  keys: readonly string[];
  partitions: number;
  order: AggregateOrder;
  /** With order "clustered", supply row.clusterKey for the first key only. */
  groupClusteringMode?: AggregateConfig["groupClusteringMode"];
};

export type PreparedAggregate = { plan: AggregatePlan; run?: AggregateRun };

/** The supplied-stream machine and the physical tree have different lane budgets. */
export function validateAggregatePlan(
  plan: AggregatePlan,
  maxPartitions: number,
) {
  checkOptions(
    plan,
    ["mode", "fn", "keys", "partitions", "order", "groupClusteringMode"],
    "aggregate",
  );
  if (!Object.hasOwn(stages, plan.mode))
    throw new Error("Unsupported aggregate mode");
  if (!AGGREGATE_FUNCTIONS.includes(plan.fn))
    throw new Error("Unsupported aggregate function");
  if (!plan.keys.length || plan.keys.some((key) => !key.trim()))
    throw new Error("Expected grouping keys");
  if (!["unordered", "sorted", "clustered"].includes(plan.order))
    throw new Error("Unsupported input order");
  if (plan.groupClusteringMode !== undefined) {
    if (
      plan.groupClusteringMode !== "Partial([0])" ||
      plan.order !== "clustered"
    )
      throw new Error("Unsupported group clustering mode or input order");
    if (plan.keys.length < 2)
      throw new Error("Partial clustering requires a composite grouping key");
  }
  const multiple = plan.partitions > 1;
  if (
    !Number.isInteger(plan.partitions) ||
    plan.partitions < 1 ||
    plan.partitions > maxPartitions ||
    (plan.mode !== "Partial" && plan.mode.endsWith("Partitioned") !== multiple)
  )
    throw new Error("Partition count does not match supported aggregate mode");
}

/** No sorting, routing, inferred input or private clock. Compile the host's
 * schedule once, then read it at any playhead position, including on rewind. */
export function prepareAggregate(
  plan: AggregatePlan,
  input?: AggregateInputStream & { outputBatchSize: number },
): PreparedAggregate {
  validateAggregatePlan(plan, 4);
  const prepared: PreparedAggregate = { plan: structuredClone(plan) };
  if (!input) return prepared;
  const machine = new AggregateMachine(
    {
      mode: stages[plan.mode],
      partitions: plan.partitions,
      fn: plan.fn,
      rowsPerBatch: input.outputBatchSize,
      pressure: false,
      groupClusteringMode: plan.groupClusteringMode,
    },
    plan.order,
    input,
  );
  machine.start();
  machine.advanceTo(Infinity);
  if (machine.status !== "complete")
    throw new Error(machine.events.at(-1)?.message ?? "Aggregate failed");
  prepared.run = {
    config: machine.config,
    order: machine.order,
    inputs: machine.inputs,
    events: machine.events,
    duration: machine.events.at(-1)!.at,
  };
  return prepared;
}

export function aggregateFrame({ plan, run }: PreparedAggregate, time: number) {
  if (!Number.isFinite(time) || time < 0)
    throw new Error("Invalid playhead time");
  return {
    plan,
    time,
    working: run?.inputs.flatMap((batches) =>
      batches.filter(
        (batch) =>
          batch.start !== undefined && batch.start <= time && time < batch.at,
      ),
    ),
    snapshot: run && aggregateSnapshot(run, time),
  };
}
