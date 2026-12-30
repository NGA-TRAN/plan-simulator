import {
  RepartitionMachine,
  repartitionSnapshot,
  type RepartitionEvent,
  type RepartitionRun,
  type Row,
} from "./repartition.ts";

/** One physical exchange, not a comparison of alternate plans. */
export type RepartitionPlan = {
  inputs: number;
  outputs: number;
} & (
  | { mode: "hash"; keys: readonly string[]; preserveOrder?: boolean }
  | { mode: "round-robin"; keys?: never; preserveOrder?: false }
);

export type RepartitionBatch = {
  id: string;
  /** Optional work interval [start, at); assembly commits at its end. */
  start?: number;
  at: number;
  rows: Omit<Row, "batchId">[];
};
export type RepartitionStream = {
  batches: RepartitionBatch[][];
  endAt: number[];
  outputBatchSize: number;
  /** Hash only. Hosts encode the full key tuple and supply one output per key. */
  destinations?: ReadonlyMap<string, number>;
};

type Work = {
  input: number;
  batch: RepartitionBatch & { start: number };
  routes: RepartitionEvent[];
};
export type PreparedRepartition = {
  plan: RepartitionPlan;
  run?: RepartitionRun;
  work?: Work[];
  endAt?: number[];
};

/** Compile the host schedule once using the same router and assembler as the lesson. */
export function prepareRepartition(
  plan: RepartitionPlan,
  stream?: RepartitionStream,
): PreparedRepartition {
  for (const field of ["inputs", "outputs"] as const) {
    if (!Number.isInteger(plan[field]) || plan[field] < 1 || plan[field] > 8)
      throw new Error(`Expected 1–8 ${field}`);
  }
  if (plan.mode !== "hash" && plan.mode !== "round-robin")
    throw new Error("Unsupported repartition mode");
  if (
    plan.preserveOrder !== undefined &&
    typeof plan.preserveOrder !== "boolean"
  )
    throw new Error("Expected a boolean preserveOrder flag");
  if (
    plan.mode === "hash" &&
    (!plan.keys?.length || plan.keys.some((key) => !key.trim()))
  )
    throw new Error("Expected hash keys");
  if (
    plan.mode === "round-robin" &&
    (plan.keys || plan.preserveOrder || stream?.destinations)
  )
    throw new Error(
      "Round-robin requires whole batches without hash keys, destinations or ordered merge",
    );
  if (plan.preserveOrder && plan.inputs === 1)
    throw new Error("Preserved-order merge requires multiple inputs");
  const prepared: PreparedRepartition = { plan: structuredClone(plan) };
  if (!stream) return prepared;
  if (plan.mode === "hash" && !stream.destinations)
    throw new Error("Host hash routing requires explicit destinations");
  if (
    stream.batches.length !== plan.inputs ||
    stream.endAt.length !== plan.inputs
  )
    throw new Error("Input partition count mismatch");

  const work: Work[] = [];
  const routes = new Map<string, RepartitionEvent[]>();
  const inputs = Array.from(
    structuredClone(stream.batches),
    (batches, input) => {
      if (!Array.isArray(batches))
        throw new Error(`Missing batches for input ${input}`);
      let previous = 0;
      return batches.map((batch, index) => {
        const start = batch.start ?? batch.at;
        if (!Number.isFinite(start) || start < previous || start > batch.at)
          throw new Error(`Invalid work schedule for input ${input}`);
        previous = batch.at;
        if (!batch.id || routes.has(batch.id))
          throw new Error("Missing or duplicate batch ID");
        const pieces: RepartitionEvent[] = [];
        routes.set(batch.id, pieces);
        if (start < batch.at)
          work.push({ input, batch: { ...batch, start }, routes: pieces });
        const rows = batch.rows.map((row) => {
          if (!row.id || typeof row.key !== "string")
            throw new Error("Expected a row ID and string key");
          return { ...row, batchId: batch.id };
        });
        return { input, index, id: batch.id, readyAt: batch.at, rows };
      });
    },
  );
  const machine = new RepartitionMachine(
    inputs,
    plan.mode,
    plan.outputs,
    stream.outputBatchSize,
    stream.endAt,
    plan.preserveOrder,
    stream.destinations,
  );
  machine.start();
  machine.advanceTo(Infinity);
  if (machine.status !== "complete")
    throw new Error(machine.events.at(-1)?.message ?? "Repartition failed");
  for (const event of machine.events) {
    if (event.kind === "route") routes.get(event.batchId!)!.push(event);
  }
  return {
    ...prepared,
    run: {
      mode: plan.mode,
      outputCount: plan.outputs,
      preserveOrder: plan.preserveOrder,
      duration: machine.events.at(-1)!.at,
      events: machine.events,
    },
    work,
    endAt: stream.endAt.slice(),
  };
}

/** In-progress routes are not returned batches. The host owns all edge transfers. */
export function repartitionFrame(
  { plan, run, work, endAt }: PreparedRepartition,
  time: number,
) {
  if (!Number.isFinite(time) || time < 0)
    throw new Error("Invalid playhead time");
  return {
    plan,
    time,
    working: work?.filter(
      ({ batch }) => batch.start <= time && time < batch.at,
    ),
    endedInputs: endAt?.map((at) => at <= time),
    snapshot: run && repartitionSnapshot(run, time),
  };
}
