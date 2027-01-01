import { countThrough } from "./lessonTrace.ts";

/** A named stop on the supplied event clock, not an extra execution event.
 * Distinct milestones can share a timestamp across partitions or stages. */
export type OperatorMilestone = {
  id: string;
  label: string;
  at: number;
};

/** [first, count) covers the last visible timestamp, including every lane.
 * Between timestamps, Previous returns to that instant rather than skipping it. */
export function eventWindowAt(events: readonly { at: number }[], time: number) {
  const count = countThrough(events, time);
  const at = events[count - 1]?.at;
  let first = count;
  while (first > 0 && events[first - 1].at === at) first--;
  return {
    first,
    count,
    previous: at === time ? events[first - 1]?.at : at,
    next: events[count]?.at,
  };
}

/** Only observed stops belong in the menu. Keep declaration order for ties. */
export function namedStops(
  ...stops: [id: string, label: string, event: { at: number } | undefined][]
): OperatorMilestone[] {
  return stops
    .flatMap(([id, label, event]) =>
      event ? [{ id, label, at: event.at }] : [],
    )
    .sort((a, b) => a.at - b.at);
}
