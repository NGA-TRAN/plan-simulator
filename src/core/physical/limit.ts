import { integer } from "../lessonTrace.ts";
import { limitSlice, prepareLimit } from "../limitPlan.ts";
import {
  batchId,
  stride,
  transfer,
  work,
  type Batch,
  type Gather,
  type PhysicalNode,
  type Stage,
  type Stream,
  type Update,
} from "./types.ts";

export type Limit = {
  operator: "GlobalLimitExec" | "LocalLimitExec";
  skip: number;
  fetch: number | null;
};

// A finite consumer must decide before the source schedules another poll.
// Return the earliest next poll time, or undefined to release this input.
export type Consumer = {
  gather: boolean;
  consume(input: Batch): number | undefined;
  finish(child: Stage): Stream;
};

export function limitConsumer(node: PhysicalNode<Limit>): Consumer {
  const { op, partitions } = node;
  const local = op.operator === "LocalLimitExec";
  if (node.children.length !== 1 || node.children[0].partitions !== partitions)
    throw new Error(`${op.operator} requires matching input partitions`);
  prepareLimit({
    kind: local ? "local" : "global",
    partitions,
    skip: op.skip,
    fetch: op.fetch,
  });
  const updates: Update[] = [];
  const lanes = Array.from({ length: partitions }, () => ({
    skip: op.skip,
    skipping: op.skip > 0,
    remaining: op.fetch,
    batches: [] as Batch[],
    stoppedAt: undefined as number | undefined,
  }));
  return {
    gather: false,
    consume(input) {
      const { partition, rows } = input;
      const lane = lanes[partition];
      const start = input.at + transfer;
      const at = start + work;
      const slice = limitSlice(rows, lane.skip, lane.remaining);
      // poll_and_skip keeps polling through empty batches after an exact
      // skip. Teaching steps between memory batches are not Pending polls.
      lane.skipping &&= rows.length <= lane.skip;
      lane.skip -= slice.skipped.length;
      if (lane.remaining !== null) lane.remaining -= slice.selected.length;
      const emit = !lane.skipping && slice.emit;
      updates.push({
        partition,
        input,
        start,
        at,
        skipped: slice.skipped.length,
        excluded: slice.excluded.length,
        phase: lane.skipping ? "Skip" : emit ? "Return" : "Stop",
      });
      if (emit)
        lane.batches.push({
          id: batchId(node, partition, lane.batches.length),
          partition,
          rows: slice.selected,
          at,
        });
      if (!lane.skipping && slice.stopped) {
        lane.stoppedAt = at + stride;
        return undefined;
      }
      return at;
    },
    finish(child) {
      return {
        updates,
        batches: lanes.map((lane) => lane.batches),
        endAt: lanes.map(
          (lane, p) =>
            lane.stoppedAt ??
            Math.max(
              child.endAt[p] + transfer,
              (lane.batches.at(-1)?.at ?? 0) + stride,
            ),
        ),
      };
    },
  };
}

/** ObservedStream polls before checking an already satisfied fetch.
 * A slice drops the stream immediately; an exact fit leaves the decision
 * to the next poll, which a downstream LimitStream may never request. */
export function gatherConsumer(
  node: PhysicalNode<Gather>,
  downstream?: Consumer,
): Consumer {
  if (
    node.partitions !== 1 ||
    node.children.length !== 1 ||
    !node.children[0].partitions
  )
    throw new Error("Invalid CoalescePartitionsExec partitions");
  let remaining = node.op.fetch;
  if (remaining !== undefined)
    integer(remaining, "Fetch", 0, Number.MAX_SAFE_INTEGER);
  const updates: Update[] = [];
  const batches: Batch[] = [];
  let next = 0;
  return {
    gather: true,
    consume(input) {
      const at = Math.max(input.at + stride, next);
      next = at + stride;
      const full = remaining === 0;
      const rows =
        remaining === undefined ? input.rows : input.rows.slice(0, remaining);
      const excluded = input.rows.length - rows.length;
      updates.push({
        partition: 0,
        input,
        start: at - work,
        at,
        phase: `${full ? "Discard" : "Forward"} P${input.partition}`,
        excluded,
      });
      if (full) return undefined;
      if (remaining !== undefined) remaining -= rows.length;
      const batch = {
        id: batchId(node, 0, batches.length),
        at,
        partition: 0,
        rows,
      };
      batches.push(batch);
      if (downstream && downstream.consume(batch) === undefined)
        return undefined;
      // Concurrent producers can refill the channel as soon as this head
      // has been forwarded, while the limit is processing its delivery.
      return excluded ? undefined : at;
    },
    finish(child) {
      return {
        updates,
        batches: [batches],
        endAt: [Math.max(next, Math.max(...child.endAt) + transfer)],
      };
    },
  };
}
