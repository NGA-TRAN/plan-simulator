import { progressWithin } from "./motion.ts";

type Batch = { at: number; ids: readonly string[] };
export const batchTableHeight = (rows: number) => 26 + rows * 22;
// Compact tokens have a fixed height regardless of the number of source IDs.
const heightOf = (batch: Batch, tokenHeight?: number) =>
  tokenHeight ?? batchTableHeight(batch.ids.length);

/** Flights are already in FIFO order and active at this playhead. Give
 * each its own path: a later return can queue behind a batch, never push
 * it forward. Equal-time returns to the collector travel as one stack. */
export function flightPositions<
  T extends { batch: { at: number }; until: number },
>(live: readonly T[], time: number, distance: number, reduced: boolean) {
  const gap = 2;
  const height = reduced
    ? Math.min(34, (distance - 10) / Math.max(1, live.length) - gap)
    : 34;
  const pitch = height + gap;
  let trailingEdge = -Infinity;
  return live.map((flight, i) => {
    if (reduced)
      return {
        flight,
        height,
        y: (distance - live.length * pitch + gap) / 2 + i * pitch,
        opacity: 1,
      };
    const phase = progressWithin(
      time,
      flight.batch.at,
      flight.until - flight.batch.at,
    );
    // Keep the ID visible at the exact return stop. Clip the glyph as
    // it emerges from the producer and as it enters the next operator.
    // The 90-unit lane gives three full pitches of travel, enough
    // spacing even for a flush one third of a flight behind its leader.
    const start = distance - 16;
    const paired = live[i + 1]?.until === flight.until;
    const end = -height - (paired ? pitch : 0);
    const y = Math.max(trailingEdge, start + (end - start) * phase);
    trailingEdge = y + pitch;
    const visible = Math.min(distance - y, y + height);
    return {
      flight,
      height,
      y,
      opacity: Math.min(1, Math.max(0, visible) / height),
    };
  });
}

/** A connected stream, unlike a history, empties as batches reach the
 * consumer. Travel the entire glyph through both clipping edges. */
export function transferPositions<T extends { at: number }>(
  batches: readonly T[],
  time: number,
  duration: number,
  bottom: number,
  distance: number,
  height: (batch: T) => number,
  reduced: boolean,
) {
  const live = batches.filter((b) => b.at <= time && time < b.at + duration);
  return live.map((batch, i) => {
    const progress = reduced
      ? (live.length - i) / (live.length + 1)
      : progressWithin(time, batch.at, duration);
    return { batch, y: bottom - (distance + height(batch)) * progress };
  });
}

/** Move the whole queue up by one table pitch between input events. The
 * caller clips the stream at the operator edge and omits consumed batches. */
export function inputPositions<T extends Batch>(
  batches: readonly T[],
  time: number,
  bottom: number,
  reducedMotion = false,
  maxApproach = Infinity,
  tokenHeight?: number,
  gap = 10,
) {
  let offset = 0;
  let previousAt = 0;
  for (const batch of batches) {
    const pitch = heightOf(batch, tokenHeight) + gap;
    if (time < batch.at) {
      if (!reducedMotion) {
        // A merge can consume many other rows before asking for this refill.
        const start = Math.max(previousAt, batch.at - maxApproach);
        offset += pitch * progressWithin(time, start, batch.at - start);
      }
      break;
    }
    offset += pitch;
    previousAt = batch.at;
  }
  let prefix = 0;
  return batches.map((batch, index) => {
    const height = heightOf(batch, tokenHeight);
    const y = bottom + gap + prefix - offset;
    prefix += height + gap;
    return { batch, index, y, height };
  });
}

/** Each returned batch emerges at the top edge, pushing older history up.
 * Even during a partial reveal, the new table never overlaps the prior one. */
export function outputPositions<T extends Batch>(
  emitted: readonly T[],
  time: number,
  top: number,
  duration: number,
  reducedMotion = false,
  tokenHeight?: number,
  gap = 4,
) {
  let y = top;
  const positions = [];
  for (let index = emitted.length - 1; index >= 0; index--) {
    const batch = emitted[index];
    const height = heightOf(batch, tokenHeight);
    const progress = reducedMotion
      ? 1
      : progressWithin(time, batch.at, duration);
    y -= (height + gap) * progress;
    positions.push({ batch, index, height, y });
  }
  return positions.reverse();
}
