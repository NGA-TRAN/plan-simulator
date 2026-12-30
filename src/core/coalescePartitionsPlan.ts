import { integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  workingAt,
  type PlanBatch,
  type PlanStream,
} from "./planStream.ts";

export type CoalescePartitionsPlan = {
  partitions: number;
  fetch: number | null;
};
export type CoalescePartitionsStream = PlanStream & {
  /** Complete delivery order by batch ID. Required for cross-partition ties. */
  order?: readonly string[];
};

function deliveries({ batches, order }: CoalescePartitionsStream) {
  const all = batches.flatMap((part, source) =>
    part.map((batch, index) => ({ source, index, batch })),
  );
  if (order === undefined) {
    all.sort((a, b) => a.batch.at - b.batch.at);
    if (
      all.some(
        ({ source, batch }, i) =>
          i > 0 &&
          all[i - 1].batch.at === batch.at &&
          all[i - 1].source !== source,
      )
    )
      throw new Error(
        "Simultaneous gather inputs require an explicit batch order",
      );
    return all;
  }
  if (!Array.isArray(order) || order.length !== all.length)
    throw new Error("Expected a complete gather batch order");
  const byId = new Map(all.map((item) => [item.batch.id, item]));
  const next = batches.map(() => 0);
  let previous = 0;
  return Array.from(order, (id) => {
    const item = byId.get(id);
    if (!item || item.index !== next[item.source] || item.batch.at < previous)
      throw new Error(`Invalid gather order at batch ${id}`);
    previous = item.batch.at;
    next[item.source]++;
    return item;
  });
}

/** One consumer drains ready deliveries at each host time. A producer's
 * possible read-ahead into a native channel is not a gather read. */
export function prepareCoalescePartitions(
  supplied: CoalescePartitionsPlan,
  stream?: CoalescePartitionsStream,
) {
  const plan = structuredClone(supplied);
  checkOptions(plan, ["partitions", "fetch"], "coalesce partitions");
  checkPartitions(plan.partitions);
  if (plan.fetch !== null)
    integer(plan.fetch, "Fetch", 0, Number.MAX_SAFE_INTEGER);
  if (!stream) return { plan };
  const input = structuredClone(stream);
  checkStream(plan.partitions, input);
  const reads = input.batches.map((): PlanBatch[] => []);
  const outputs: (PlanBatch & { source: number })[] = [];
  let remaining = plan.fetch;
  let duration =
    remaining === 0 ? 0 : input.endAt.reduce((a, b) => Math.max(a, b), 0);
  let released = false;
  for (const { source, batch } of deliveries(input)) {
    const { at, id, rows } = batch;
    if (at > duration) break;
    reads[source].push(batch);
    // ObservedStream polls before testing an already met fetch. A pending
    // next poll also ends the stream: don't wait for a future batch.
    if (remaining === 0) {
      released = true;
      break;
    }
    const returned =
      remaining !== null && rows.length > remaining
        ? rows.slice(0, remaining)
        : rows;
    outputs.push({ source, at, id, rows: returned });
    if (remaining !== null) remaining -= returned.length;
    if (remaining === 0) duration = at;
    if (returned.length < rows.length) {
      released = true;
      break;
    }
  }
  // At a tie, deliver batches before polling for EOF.
  const inputEnded = input.endAt.map(
    (at) => at < duration || (at === duration && !released),
  );
  return { plan, run: { input, reads, outputs, inputEnded, duration } };
}

export type PreparedCoalescePartitions = ReturnType<
  typeof prepareCoalescePartitions
>;
export function coalescePartitionsFrame(
  { plan, run }: PreparedCoalescePartitions,
  time: number,
) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const done = time >= run.duration;
  return {
    plan,
    time,
    working: done ? [] : workingAt(run.input, time),
    snapshot: {
      reads: run.reads.map((part) => part.filter((b) => b.at <= time)),
      inputEnded: run.inputEnded.map(
        (ended, p) => ended && run.input.endAt[p] <= time,
      ),
      outputs: [run.outputs.filter((b) => b.at <= time)],
      ended: [done],
      done,
    },
  };
}
