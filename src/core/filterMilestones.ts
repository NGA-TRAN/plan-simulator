import { FILTER_BATCH_TARGET, type buildFilterRun } from "./filter.ts";
import type { PreparedFilter } from "./filterPlan.ts";
import type { OperatorMilestone } from "./operatorMilestones.ts";

type FilterEvent = ReturnType<typeof buildFilterRun>["events"][number];

/** A match may go straight to ready, and a ready batch is not yet a return. */
export function filterMilestones(
  source: readonly FilterEvent[] | PreparedFilter,
): OperatorMilestone[] {
  let match: number | undefined;
  let full: number | undefined;
  let output: number | undefined;
  let flush: number | undefined;
  let complete: number | undefined;
  if ("plan" in source) {
    if (!source.run) return [];
    const { parts, input, duration } = source.run;
    complete = duration;
    for (const [p, { evaluations, outputs }] of parts.entries()) {
      const hit = evaluations.find((e) => e.matched);
      if (hit) match = Math.min(match ?? Infinity, hit.at);
      // The host model drains ready batches at each input boundary.
      const batch = outputs.find(
        (b) => b.rows.length === input.outputBatchSize,
      );
      if (batch) full = Math.min(full ?? Infinity, batch.at);
      if (outputs.length) output = Math.min(output ?? Infinity, outputs[0].at);
      const last = evaluations.at(-1);
      const end = input.endAt[p];
      // A return tied with a final input could be a bypass. Don't infer a flush.
      if (last && last.at < end && outputs.at(-1)?.at === end)
        flush = Math.max(flush ?? end, end);
    }
  } else {
    for (const [i, { at, kind, partition, state }] of source.entries()) {
      if (kind === "evaluate") {
        const lane = state.lanes[partition];
        if (lane.matched) match ??= at;
        if (lane.ready.some((b) => b.length === FILTER_BATCH_TARGET))
          full ??= at;
      }
      if (kind === "output") output ??= at;
      if (
        kind === "input ended" &&
        source[i - 1]?.state.lanes[partition].buffered.length
      )
        flush = at;
      if (kind === "complete") complete = at;
    }
  }
  const stops: OperatorMilestone[] = [];
  const add = (id: string, label: string, at?: number) => {
    if (at !== undefined) stops.push({ id, label, at });
  };
  add("first-match", "First match", match);
  add("full-batch", "First full batch ready", full);
  add("first-output", "First output", output);
  add("final-flush", "Final flush", flush);
  add("complete", "All partitions ended", complete);
  return stops.sort((a, b) => a.at - b.at);
}
