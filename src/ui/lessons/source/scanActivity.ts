import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import type { Comparison, ScanEvent } from "../../../core/source.ts";

/** A brief explanation of an already-consumed read, including same-time stepping. */
export function scanActivity(
  comparison: Comparison,
  runId: string,
  partition: number,
  eventCount: number,
  time: number,
) {
  let activity:
    | {
        read: ScanEvent;
        kept: number | undefined;
        removed: number | undefined;
        outputs: ScanEvent[];
        fileEnded: boolean;
      }
    | undefined;
  for (let i = 0; i < Math.min(eventCount, comparison.events.length); i++) {
    const event = comparison.events[i];
    if (event.at > time) break;
    if (event.runId !== runId || event.partition !== partition) continue;
    if (event.kind === "read") {
      activity = {
        read: event,
        kept: comparison.input.filterEnabled ? undefined : event.rows,
        removed: comparison.input.filterEnabled ? undefined : 0,
        outputs: [],
        fileEnded: false,
      };
    } else if (activity && event.kind === "filter") {
      activity.kept = event.rows;
      activity.removed = activity.read.rows - event.rows;
    } else if (activity && event.kind === "batch") {
      activity.outputs.push(event);
    } else if (activity && event.kind === "file-end") {
      activity.fileEnded = true;
    }
  }
  if (!activity || time >= activity.read.at + MOTION.scan.activity) return;
  return {
    ...activity,
    phase: progressWithin(time, activity.read.at, MOTION.scan.activity),
  };
}
