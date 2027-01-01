import { integer } from "./lessonTrace.ts";
import { maxPhysicalPartitions } from "./planStream.ts";

export type ScanBatch = {
  id: string;
  rows?: number;
  lineage?: { partition: number; batchId: string };
};

export type MemoryScanPlan = {
  partitions: number;
  partitionSizes: readonly number[];
  /** Already assigned to physical lanes, in read order. Never rebalance. */
  batches?: readonly (readonly ScanBatch[])[];
  ordering?: { scope: "partition"; ascending: readonly string[] } | null;
};

/** The host owns these times. An incomplete prefix does not imply EOF. */
export type ScanLaneSchedule = {
  readAt: readonly number[];
  returns: readonly { at: number; input: number; id: string; rows?: number }[];
  endAt?: number;
};

export function prepareMemoryScan(plan: MemoryScanPlan) {
  const { partitions, partitionSizes, ordering } = plan;
  integer(partitions, "Partitions", 1, maxPhysicalPartitions);
  if (
    partitionSizes.length !== partitions ||
    (plan.batches && plan.batches.length !== partitions)
  )
    throw new Error("Partition count does not match partition sizes");
  if (
    ordering &&
    (ordering.scope !== "partition" ||
      !ordering.ascending.length ||
      ordering.ascending.some((k) => !k.trim()))
  )
    throw new Error("Expected ascending per-partition ordering keys");
  const batches = partitionSizes.map((count, p) => {
    integer(count, "Assigned batches", 0, 64);
    const lane = plan.batches?.[p];
    if (plan.batches && lane?.length !== count)
      throw new Error(`P${p} batch assignments conflict with partition sizes`);
    const seen = new Set<string>();
    return Array.from({ length: count }, (_, i): ScanBatch => {
      if (!lane) return { id: `P${p}·${i + 1}` };
      const batch = lane[i];
      if (!batch?.id.trim() || seen.has(batch.id))
        throw new Error(`Missing or duplicate batch ID in P${p}`);
      seen.add(batch.id);
      if (batch.rows !== undefined)
        integer(batch.rows, "Batch rows", 0, Number.MAX_SAFE_INTEGER);
      if (batch.lineage) {
        integer(
          batch.lineage.partition,
          "Source partition",
          0,
          Number.MAX_SAFE_INTEGER,
        );
        if (!batch.lineage.batchId.trim())
          throw new Error("Missing source batch ID");
      }
      return batch;
    });
  });
  return { batches, ordering };
}

export type PreparedMemoryScan = ReturnType<typeof prepareMemoryScan>;
export type TimedBatch = ScanBatch & { at: number; ids: string[] };

/** Project the host timeline at a shared playhead. No tasks, clocks or polls. */
export function scanFrame(
  scan: PreparedMemoryScan,
  schedule: readonly ScanLaneSchedule[],
  time: number,
) {
  if (!Number.isFinite(time) || time < 0)
    throw new Error("Invalid scan playhead");
  if (schedule.length !== scan.batches.length)
    throw new Error("Schedule must match scan partitions");
  const lanes = scan.batches.map((batches, p) => {
    const { readAt, returns, endAt } = schedule[p];
    if (
      readAt.length > batches.length ||
      readAt.some((at, i) => !Number.isFinite(at) || at < (readAt[i - 1] ?? 0))
    )
      throw new Error(`Invalid P${p} read times`);
    const inputs: TimedBatch[] = batches.map((batch, i) => ({
      ...batch,
      ids: [batch.id],
      at: readAt[i] ?? Infinity,
    }));
    const outputs: TimedBatch[] = [];
    const ids = new Set<string>();
    const totals = new Map<number, number>();
    for (const [i, r] of returns.entries()) {
      const input = inputs[r.input];
      if (
        !input ||
        !Number.isFinite(r.at) ||
        r.at < input.at ||
        r.at < (returns[i - 1]?.at ?? 0)
      )
        throw new Error(`Invalid P${p} return or missing read`);
      if (!r.id.trim() || ids.has(r.id))
        throw new Error(`Missing or duplicate P${p} output ID`);
      ids.add(r.id);
      if (r.rows !== undefined) {
        integer(r.rows, "Returned rows", 0, Number.MAX_SAFE_INTEGER);
        const total = (totals.get(r.input) ?? 0) + r.rows;
        if (input.rows !== undefined && total > input.rows)
          throw new Error(`P${p} returned more rows than assigned`);
        totals.set(r.input, total);
      }
      if (r.at <= time)
        outputs.push({
          id: r.id,
          rows: r.rows,
          at: r.at,
          ids: [input.id],
          lineage: input.lineage,
        });
    }
    if (
      endAt !== undefined &&
      (!Number.isFinite(endAt) ||
        endAt < Math.max(0, readAt.at(-1) ?? 0, returns.at(-1)?.at ?? 0))
    )
      throw new Error(`Invalid P${p} end time`);
    return {
      inputs,
      outputs,
      read: readAt.filter((at) => at <= time).length,
      ended: endAt !== undefined && endAt <= time,
    };
  });
  return { lanes, ordering: scan.ordering, time };
}

export type MemoryScanFrame = ReturnType<typeof scanFrame>;
