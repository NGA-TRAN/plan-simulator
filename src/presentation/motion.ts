/** Durations in display units, never operator processing/arrival settings.
 * At 1× every lesson advances one unit/second. Spatial distances stay in views.
 * Profiles explain different stages without scheduling or mutating model work.
 */
export const MOTION = {
  playback: {
    unitsPerSecond: 1,
    speeds: [0.25, 0.5, 1, 2, 4],
    scanFrameMs: 32,
  },
  flow: { input: 1, output: 1.8 },
  plan: { transfer: 0.85 },
  scan: {
    activity: 0.85,
    readFraction: 0.3,
    packFraction: 0.65,
    outputMax: 2,
    outputMin: 1,
  },
  repartition: {
    input: 0.9,
    routing: 0.7,
    inputStagger: 0.18,
    output: 1.6,
    receipt: 0.9,
    fadeStart: 0.85,
  },
  aggregate: { inputPause: 0.2, activity: 1.2, output: 1.8 },
  projection: {
    poll: 1.2,
    output: 0.8,
    entryFraction: 0.2,
    expressionFraction: 0.2,
    resultFraction: 0.15,
    fadeStart: 0.95,
  },
  hashJoin: { input: 0.8, index: 0.5, probe: 1.8, output: 0.8 },
  buffer: { enqueue: 0.9, dequeue: 0.6, receipt: 0.9, output: 1.8 },
  sort: { reorder: 0.8, moveFraction: 0.4 },
  merge: { pick: 0.4 },
} as const;

export function progressWithin(time: number, start: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Animation duration must be positive and finite");
  return Math.max(0, Math.min(1, (time - start) / duration));
}

/** Start with the first sorted slot, independent of ASC/DESC or layout. */
export function staggeredSortProgress(
  elapsed: number,
  sortedSlot: number,
  rows: number,
) {
  if (rows <= 0) return 0;
  const { reorder, moveFraction } = MOTION.sort;
  const move = reorder * moveFraction;
  const start = ((reorder - move) * sortedSlot) / rows;
  const linear = progressWithin(elapsed, start, move);
  return linear * linear * (3 - 2 * linear);
}

/** Keep a common minimum inspection tail, extended for the actual stage windows. */
export function presentationEnd(eventEnd: number, ...durations: number[]) {
  if (
    !Number.isFinite(eventEnd) ||
    eventEnd < 0 ||
    durations.some((n) => !Number.isFinite(n) || n <= 0)
  )
    throw new Error(
      "Playback end and animation durations must be finite and positive",
    );
  return (
    Math.ceil((eventEnd + Math.max(MOTION.flow.output, ...durations)) * 10) / 10
  );
}
