import { MOTION } from "../../../presentation/motion.ts";
import type {
  RepartitionComparison,
  RepartitionEvent,
  RepartitionMode,
  Row,
} from "../../../core/repartition.ts";

export { KEY_COLORS } from "../../../presentation/colors.ts";
export const repartitionModeName = (mode: RepartitionMode) =>
  mode === "hash" ? "Hash by key" : "Round-robin";

export const ROUTE_TIME = MOTION.repartition.routing;
export const INPUT_ROUTE_STAGGER = MOTION.repartition.inputStagger;
export function routingDisplayDelay(inputCount: number) {
  return ROUTE_TIME + (inputCount - 1) * INPUT_ROUTE_STAGGER;
}
export const OUTPUT_FLIGHT = MOTION.repartition.output;
export const OUTPUT_TRAVEL = 170;
export const BATCH_GAP = 14;
/** Shared row-by-row routing geometry for standalone and connected exchanges. */
export function repartitionRouteRows(
  rows: Row[],
  sourceRows: readonly { id: string }[],
  progress: number,
  source: { x: number; bottom: number; step: number },
  target: { x: number; top: number; step: number },
) {
  return rows.map((row, index) => {
    const sourceIndex = sourceRows.findIndex((r) => r.id === row.id);
    const fromY =
      source.bottom -
      sourceRows.length * source.step +
      sourceIndex * source.step;
    const toY = target.top + index * target.step;
    return {
      row,
      x: source.x + (target.x - source.x) * progress,
      y: fromY + (toY - fromY) * progress,
      step: source.step + (target.step - source.step) * progress,
    };
  });
}
export function batchRowStep(rowCount: number) {
  return Math.min(12, 72 / Math.max(6, rowCount));
}
export function batchHeight(rowCount: number) {
  return rowCount * batchRowStep(rowCount);
}
export type BatchFlight = {
  event: RepartitionEvent;
  start: number;
  end: number;
};
export function prepareRepartitionPresentation(
  comparison: RepartitionComparison,
) {
  const flights = new Map<RepartitionMode, BatchFlight[]>();
  let duration = comparison.duration;
  for (const run of comparison.runs) {
    const next = Array(run.outputCount).fill(0) as number[];
    const batches = run.events
      .filter((e) => e.kind === "output")
      .map((event) => {
        const output = event.output!;
        // Visual separation only. The core event retains its actual virtual time.
        const start = Math.max(
          event.at + routingDisplayDelay(comparison.input.inputs),
          next[output],
        );
        next[output] =
          start +
          ((batchHeight(event.rows!.length) + BATCH_GAP) / OUTPUT_TRAVEL) *
            OUTPUT_FLIGHT;
        const end = start + OUTPUT_FLIGHT;
        duration = Math.max(duration, end);
        return { event, start, end };
      });
    flights.set(run.mode, batches);
  }
  return { flights, duration };
}
export function visiblePartitions(count: number): (number | null)[] {
  return count <= 4
    ? Array.from({ length: count }, (_, i) => i)
    : [0, 1, null, count - 2, count - 1];
}
export function laneX(partition: number, count: number) {
  const visible = visiblePartitions(count);
  const index = visible.indexOf(partition);
  // Hidden lanes route through the ellipsis, while semantic work stays distinct.
  const slot = index < 0 ? visible.indexOf(null) : index;
  return 50 + ((slot + 0.5) * 480) / visible.length;
}
