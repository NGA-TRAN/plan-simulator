import { bufferPermitCost, bufferUsage, type BufferConfig } from "./buffer.ts";
import { integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  type PlanBatch,
} from "./planStream.ts";

export type BufferPlan = Pick<BufferConfig, "partitions" | "capacity">;
export type BufferBatch = PlanBatch & { bytes: number };
export type BufferStream = {
  batches: readonly (readonly BufferBatch[])[];
  endAt: readonly number[];
  /** Earliest readiness for each successive return, optionally followed by EOF demand. */
  demandAt: readonly (readonly number[])[];
};

function preparePartition(
  capacity: number,
  batches: readonly BufferBatch[],
  endAt: number,
  demand: readonly number[],
) {
  if (!Array.isArray(demand) || demand.length > batches.length + 1)
    throw new Error("Expected consumer demand per batch and optional EOF");
  let previous = 0;
  for (const at of demand) {
    if (!Number.isFinite(at) || at < previous)
      throw new Error("Invalid consumer demand schedule");
    previous = at;
  }
  let total = 0;
  for (const batch of batches) {
    integer(batch.bytes, "Batch bytes", 0, Number.MAX_SAFE_INTEGER - total);
    total += batch.bytes;
  }

  // FIFO makes each return time known once its batch is admitted. Consume
  // those releases in order only as needed, without copying queue snapshots.
  const fetchedAt: number[] = [];
  const queuedAt: number[] = [];
  const outputs: BufferBatch[] = [];
  let charged = 0;
  let front = 0;
  let ready = 0;
  for (const [index, batch] of batches.entries()) {
    ready = Math.max(ready, batch.at);
    fetchedAt.push(ready);
    const cost = bufferPermitCost(batch.bytes, capacity);
    while (charged + cost > capacity) {
      const release = outputs[front++];
      if (!release) {
        // No further demand: the producer cannot fetch another batch or EOF.
        return { fetchedAt, queuedAt, outputs, inputEndAt: undefined };
      }
      ready = Math.max(ready, release.at);
      charged -= bufferPermitCost(release.bytes, capacity);
    }
    charged += cost;
    queuedAt.push(ready);
    if (index < demand.length) {
      const { id, bytes, rows } = batch;
      outputs.push({ id, bytes, rows, at: Math.max(ready, demand[index]) });
    }
  }
  return { fetchedAt, queuedAt, outputs, inputEndAt: Math.max(endAt, ready) };
}

export function prepareBuffer(supplied: BufferPlan, stream?: BufferStream) {
  const plan = structuredClone(supplied);
  checkOptions(plan, ["partitions", "capacity"], "buffer");
  checkPartitions(plan.partitions);
  // DataFusion casts the capped charge to u32; exclude truncating capacities.
  integer(plan.capacity, "Capacity", 0, 0xffff_ffff);
  if (!stream) return { plan };
  const input = structuredClone(stream);
  checkStream(plan.partitions, input);
  if (input.demandAt?.length !== plan.partitions)
    throw new Error("Expected consumer demand for each partition");
  const parts = input.batches.map((part, p) =>
    preparePartition(plan.capacity, part, input.endAt[p], input.demandAt[p]),
  );
  const duration = parts.reduce(
    (latest, part, p) =>
      Math.max(latest, input.endAt[p], part.outputs.at(-1)?.at ?? 0),
    0,
  );
  return { plan, run: { input, parts, duration } };
}

export type PreparedBuffer = ReturnType<typeof prepareBuffer>;

function countThrough(times: number[], time: number) {
  const next = times.findIndex((at) => at > time);
  return next < 0 ? times.length : next;
}

/** Read the host playhead. Drained means that EOF is available, not that a
 * separate downstream poll has already observed it. */
export function bufferFrame({ plan, run }: PreparedBuffer, time: number) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const { input, parts } = run;
  const outputs = parts.map((part) => part.outputs.filter((b) => b.at <= time));
  const produced = parts.map((part) => countThrough(part.fetchedAt, time));
  const queued = parts.map((part) => countThrough(part.queuedAt, time));
  const queues = input.batches.map((part, p) =>
    part.slice(outputs[p].length, queued[p]),
  );
  const inFlight = input.batches.map((part, p) =>
    produced[p] > queued[p] ? part[queued[p]] : null,
  );
  const working = input.batches.flatMap((part, partition) => {
    const batch = part[produced[partition]];
    return !inFlight[partition] &&
      batch?.start !== undefined &&
      batch.start <= time
      ? [{ partition, batch }]
      : [];
  });
  const inputEnded = parts.map(
    ({ inputEndAt }) => inputEndAt !== undefined && inputEndAt <= time,
  );
  const ended = inputEnded.map((eof, p) => eof && !queues[p].length);
  const consumerPending = outputs.map((part, p) => {
    const demand = input.demandAt[p][part.length];
    return !ended[p] && demand !== undefined && demand <= time;
  });
  return {
    plan,
    time,
    working,
    snapshot: {
      produced,
      queues,
      inFlight,
      outputs,
      inputEnded,
      ended,
      waiting: inFlight.map(Boolean),
      consumerPending,
      usage: parts.map((_, p) => bufferUsage({ queues, inFlight }, plan, p)),
      done: ended.every(Boolean),
    },
  };
}
