import { choice, integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  workingAt,
  type PlanBatch,
  type PlanStream,
} from "./planStream.ts";

export type LimitPlan = {
  kind: "local" | "global";
  partitions: number;
  skip: number;
  fetch: number | null;
};

/** LimitStream checks fetch only after polling and skipping. A whole batch
 * consumed by poll_and_skip is not a return, even for fetch=0. */
export function limitSlice<R>(
  rows: readonly R[],
  skip: number,
  remaining: number | null,
) {
  const skipped = rows.slice(0, skip);
  const selected = rows.slice(
    skip,
    remaining === null ? undefined : skip + remaining,
  );
  const excluded = rows.slice(skip + selected.length);
  const checkFetch = skip === 0 || rows.length > skip;
  const emit = checkFetch && remaining !== 0;
  const stopped = checkFetch && selected.length === remaining;
  return { skipped, selected, excluded, emit, stopped };
}

function prepareLane(
  plan: LimitPlan,
  batches: readonly PlanBatch[],
  endAt: number,
) {
  let { skip, fetch: remaining } = plan;
  const reads: PlanBatch[] = [];
  const outputs: PlanBatch[] = [];
  let skippingAt: number | undefined;
  for (const batch of batches) {
    const { at, id, rows } = batch;
    reads.push(batch);
    // Within one poll, poll_and_skip keeps consuming empty batches even
    // after an exact skip. A later host time starts a fresh poll.
    if (skippingAt === at && !rows.length) continue;
    const { skipped, selected, emit, stopped } = limitSlice(
      rows,
      skip,
      remaining,
    );
    skip -= skipped.length;
    if (emit) outputs.push({ at, id, rows: selected });
    if (stopped) return { reads, outputs, endAt: at, inputEnded: false };
    if (remaining !== null) remaining -= selected.length;
    skippingAt = emit ? undefined : at;
  }
  return { reads, outputs, endAt, inputEnded: true };
}

export function prepareLimit(supplied: LimitPlan, stream?: PlanStream) {
  const plan = structuredClone(supplied);
  checkOptions(plan, ["kind", "partitions", "skip", "fetch"], "limit");
  choice(plan.kind, ["local", "global"], "limit kind");
  checkPartitions(plan.partitions);
  const local = plan.kind === "local";
  if (!local && plan.partitions !== 1)
    throw new Error("GlobalLimitExec requires a single input partition");
  integer(plan.skip, "Skip", 0, local ? 0 : Number.MAX_SAFE_INTEGER);
  if (plan.fetch !== null)
    integer(plan.fetch, "Fetch", 0, Number.MAX_SAFE_INTEGER);
  else if (local) throw new Error("LocalLimitExec requires a fetch");
  if (!stream) return { plan };
  const input = structuredClone(stream);
  checkStream(plan.partitions, input);
  const parts = input.batches.map((part, p) =>
    prepareLane(plan, part, input.endAt[p]),
  );
  const duration = parts.reduce(
    (latest, part) => Math.max(latest, part.endAt),
    0,
  );
  return { plan, run: { input, parts, duration } };
}

export type PreparedLimit = ReturnType<typeof prepareLimit>;
export function limitFrame({ plan, run }: PreparedLimit, time: number) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const ended = run.parts.map((part) => part.endAt <= time);
  const reads = run.parts.map((part) => part.reads.filter((b) => b.at <= time));
  const outputs = run.parts.map((part) =>
    part.outputs.filter((b) => b.at <= time),
  );
  const skipped = reads.map((part) =>
    Math.min(
      plan.skip,
      part.reduce((n, b) => n + b.rows.length, 0),
    ),
  );
  return {
    plan,
    time,
    working: workingAt(run.input, time).filter(
      ({ partition }) => !ended[partition],
    ),
    snapshot: {
      reads,
      skipped,
      outputs,
      inputEnded: run.parts.map((part, p) => part.inputEnded && ended[p]),
      ended,
      done: ended.every(Boolean),
    },
  };
}
