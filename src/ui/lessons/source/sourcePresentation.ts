import { MOTION } from "../../../presentation/motion.ts";
import type {
  BatchView,
  Comparison,
  SourceInput,
} from "../../../core/source.ts";

export interface BatchFlight extends BatchView {
  sequence: number;
  displayAt: number;
}

export function batchGeometry(input: SourceInput) {
  // A short output window leaves room for the file queue, even with many batches.
  const flightDuration = Math.max(
    MOTION.scan.outputMin,
    Math.min(MOTION.scan.outputMax, input.batchesPerFile),
  );
  const batchHeight = Math.max(6, Math.min(20, 32 / input.batchesPerFile));
  const labelSpace = input.filterEnabled ? 22 : 11;
  const outputHeight = input.filterEnabled ? 100 : 80;
  const spawnInset = 2;
  const batchTravelPerUnit =
    (outputHeight + spawnInset + batchHeight + labelSpace + 4) / flightDuration;
  return {
    flightDuration,
    batchHeight,
    labelSpace,
    outputHeight,
    spawnInset,
    batchTravelPerUnit,
  };
}

/** Space simultaneous output pieces for display only; keep semantic times intact. */
export function prepareSourcePresentation(comparison: Comparison) {
  const geometry = batchGeometry(comparison.input);
  const gap =
    (geometry.batchHeight + geometry.labelSpace + 6) /
    geometry.batchTravelPerUnit;
  const runs = new Map<string, BatchFlight[][]>(
    comparison.runs.map((run) => [run.id, run.groups.map(() => [])]),
  );
  let duration = comparison.duration;
  for (const event of comparison.events) {
    if (event.kind !== "batch") continue;
    if (event.fileId === null || event.batchIndex === null)
      throw new Error("Batch event has no lineage");
    const lane = runs.get(event.runId)![event.partition];
    const previous = lane.at(-1);
    const displayAt = Math.max(
      event.at,
      previous ? previous.displayAt + gap : event.at,
    );
    lane.push({
      fileId: event.fileId,
      batchIndex: event.batchIndex,
      rows: event.rows,
      at: event.at,
      sequence: event.sequence,
      displayAt,
    });
    duration = Math.max(duration, displayAt + geometry.flightDuration);
  }
  return { runs, duration };
}
