/** A complete, host-scheduled input. Omit the whole stream for a plan-only view.
 * `start` is an optional preview; only `at` makes a batch available. */
export type PlanRow = {
  id: string;
  cells: Record<string, number | string | null>;
  lineage?: readonly string[];
};
export type PlanBatch<R = PlanRow> = {
  id: string;
  start?: number;
  at: number;
  rows: readonly R[];
};
export type PlanStream<R = PlanRow> = {
  batches: readonly (readonly PlanBatch<R>[])[];
  endAt: readonly number[];
};

export function checkTime(time: number) {
  if (!Number.isFinite(time) || time < 0)
    throw new Error("Invalid playhead time");
}

/** Display and trace budget for imported physical plans, not a session setting. */
export const maxPhysicalPartitions = 8;

export function checkPartitions(count: number) {
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Error("Invalid partition count");
}

/** A structurally compatible object may still carry an unsupported physical flag. */
export function checkOptions(
  plan: object,
  allowed: readonly string[],
  operator: string,
) {
  for (const name of Object.keys(plan)) {
    if (!allowed.includes(name))
      throw new Error(`Unsupported ${operator} option: ${name}`);
  }
}

function unique(seen: Set<string>, id: string, kind: string) {
  if (typeof id !== "string" || !id.trim() || seen.has(id))
    throw new Error(`Missing or duplicate ${kind} ID: ${id}`);
  seen.add(id);
}

/** Check one edge, never reorder it. An explicitly empty partition is valid. */
export function checkStream<R extends { id: string }>(
  partitions: number,
  { batches, endAt }: PlanStream<R>,
) {
  checkPartitions(partitions);
  if (batches.length !== partitions || endAt.length !== partitions)
    throw new Error("Expected batches and end times for each partition");
  const batchIds = new Set<string>();
  const rowIds = new Set<string>();
  for (const [p, part] of batches.entries()) {
    if (!Array.isArray(part))
      throw new Error(`Missing batches for partition ${p}`);
    let previous = 0;
    for (const batch of part) {
      unique(batchIds, batch?.id, "batch");
      const { at, start = at } = batch;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(at) ||
        start < previous ||
        at < start
      )
        throw new Error(`Invalid schedule for partition ${p}`);
      previous = at;
      if (!Array.isArray(batch.rows))
        throw new Error(`Missing rows for batch ${batch.id}`);
      for (const row of batch.rows) unique(rowIds, row?.id, "row");
    }
    if (!Number.isFinite(endAt[p]) || endAt[p] < previous)
      throw new Error(`Invalid end time for partition ${p}`);
  }
}

export function workingAt<R>(stream: PlanStream<R>, time: number) {
  return stream.batches.flatMap((part, partition) => {
    const batch = part.find(
      (b) => b.start !== undefined && b.start <= time && time < b.at,
    );
    return batch ? [{ partition, batch }] : [];
  });
}
