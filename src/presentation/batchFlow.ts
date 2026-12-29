import { progressWithin } from "./motion.ts";

type Batch = { at: number; ids: readonly string[] };
export const batchTableHeight = (rows: number) => 26 + rows * 22;

/** Move the whole queue up by one table pitch between input events. The
 * caller clips the stream at the operator edge and omits consumed batches. */
export function inputPositions<T extends Batch>(
  batches: readonly T[],
  time: number,
  bottom: number,
  reducedMotion = false,
  maxApproach = Infinity,
) {
  const gap = 10;
  let offset = 0;
  let previousAt = 0;
  for (const batch of batches) {
    const pitch = batchTableHeight(batch.ids.length) + gap;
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
    const height = batchTableHeight(batch.ids.length);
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
) {
  let y = top;
  const positions = [];
  for (let index = emitted.length - 1; index >= 0; index--) {
    const batch = emitted[index];
    const height = batchTableHeight(batch.ids.length);
    const progress = reducedMotion
      ? 1
      : progressWithin(time, batch.at, duration);
    y -= (height + 4) * progress;
    positions.push({ batch, index, height, y });
  }
  return positions.reverse();
}
