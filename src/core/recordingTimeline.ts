import type { RecordedEvent } from "./datafusionRecording.ts";

/**
 * Teaching times for recorded events. A recording has an order but no time, so
 * each lesson states how long each kind of event takes on screen: an event
 * happens `spacing(event)` after the one before it. Events with spacing 0 share
 * the previous event's time. The result is presentation, not measured timing.
 */
export function recordingTimes(
  events: RecordedEvent[],
  spacing: (event: RecordedEvent) => number,
): number[] {
  let time = 0;
  return events.map((event) => (time += spacing(event)));
}
