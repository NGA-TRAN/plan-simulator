import { MOTION, progressWithin } from "../../presentation/motion.ts";
import type {
  AggregateGroup,
  AggregateRow,
  AggregateRun,
  AggregateEvent,
} from "../../core/aggregate.ts";

type Activity = {
  kind: "update" | "merge" | "emit";
  at: number;
  inputs: AggregateRow[];
  before: AggregateGroup[];
  after?: AggregateGroup[];
  outputs: AggregateRow[];
  reason?: AggregateEvent["reason"];
};

/** Explain already-consumed events; never schedule work or calculate new aggregate states. */
export function aggregateActivity(
  run: AggregateRun,
  time: number,
  partition: number,
) {
  let groups: AggregateGroup[] = [];
  let activity: Activity | undefined;
  for (const event of run.events) {
    if (event.at > time) break;
    if (event.partition !== partition) continue;
    if (event.kind === "input") {
      activity = {
        kind: run.config.mode === "final" ? "merge" : "update",
        at: event.at,
        inputs: event.rows!,
        before: groups,
        outputs: [],
      };
    } else if (event.kind === "groups") {
      if (
        activity &&
        activity.kind !== "emit" &&
        activity.at === event.at &&
        !activity.after
      )
        activity.after = event.groups!;
      groups = event.groups!;
    } else if (event.kind === "output") {
      if (!activity || activity.at !== event.at) {
        activity = {
          kind: "emit",
          at: event.at,
          inputs: [],
          before: groups,
          after: groups,
          outputs: [],
        };
      }
      activity.outputs.push(...event.rows!);
      activity.reason = event.reason;
    } else if (event.kind === "cancelled" || event.kind === "error") {
      activity = undefined;
    }
  }
  const next =
    activity &&
    run.events.find(
      (event) =>
        event.partition === partition &&
        event.at > activity.at &&
        ["input", "output", "end", "cancelled", "error"].includes(event.kind),
    );
  const duration = Math.min(
    MOTION.aggregate.activity,
    next && activity ? next.at - activity.at : MOTION.aggregate.activity,
  );
  if (!activity?.after || time >= activity.at + duration) return;
  return {
    ...activity,
    after: activity.after,
    phase: progressWithin(time, activity.at, duration),
  };
}
