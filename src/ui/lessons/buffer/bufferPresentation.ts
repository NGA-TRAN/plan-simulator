import { MOTION } from "../../../presentation/motion.ts";
import { bufferPermitCost } from "../../../core/buffer.ts";
import type { BufferMachine } from "../../../core/buffer.ts";
import type { SmallBatch } from "../../../core/lessonTrace.ts";

/** A display projection of consumed events; never schedules queue work. */
export function bufferActivity(
  run: BufferMachine,
  time: number,
  partition: number,
) {
  let previous = run.initial;
  let fetched: { at: number; batch: SmallBatch } | undefined;
  let queued: { at: number; batch: SmallBatch } | undefined;
  let returned: { at: number; batch: SmallBatch; released: number } | undefined;
  let transition: { at: number; before: SmallBatch[] } | undefined;
  let consumerPending = false;
  for (const event of run.events) {
    if (event.at > time) break;
    if (event.kind === "cancelled" || event.kind === "failed") {
      fetched = queued = returned = transition = undefined;
      consumerPending = false;
      break;
    }
    if (event.partition === partition) {
      if (event.kind === "fetched")
        fetched = { at: event.at, batch: event.state.inFlight[partition]! };
      if (event.kind === "pending") consumerPending = true;
      if (event.kind === "queued" || event.kind === "output") {
        if (transition?.at !== event.at)
          transition = { at: event.at, before: previous.queues[partition] };
        if (event.kind === "queued") {
          queued = {
            at: event.at,
            batch: event.state.queues[partition].find(
              (batch) => batch.id === event.ids[0],
            )!,
          };
        } else {
          const batch = event.state.outputs[partition].at(-1)!;
          returned = {
            at: event.at,
            batch,
            released: bufferPermitCost(batch.bytes, run.config.capacity),
          };
          consumerPending = false;
        }
      }
    }
    previous = event.state;
  }
  return {
    fetched,
    queued:
      queued && time < queued.at + MOTION.buffer.enqueue ? queued : undefined,
    returned:
      returned && time < returned.at + MOTION.buffer.receipt
        ? returned
        : undefined,
    transition:
      transition && time < transition.at + MOTION.buffer.dequeue
        ? transition
        : undefined,
    consumerPending,
  };
}
