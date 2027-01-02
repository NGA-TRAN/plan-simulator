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
  // A boundary can also close groups untouched by this batch. Give each
  // such key its own receipt, without routing unrelated inputs to it.
  const keys = [
    ...new Set([...activity.inputs, ...activity.outputs].map((row) => row.key)),
  ];
  if (!keys.length) return;
  const phase = progressWithin(time, activity.at, duration);
  const position = phase * keys.length;
  const index = Math.min(keys.length - 1, Math.floor(position));
  const focus = keys[index];
  const hasInput = activity.inputs.some((row) => row.key === focus);
  return {
    ...activity,
    kind: hasInput ? activity.kind : ("emit" as const),
    inputs: hasInput ? activity.inputs : [],
    after: activity.after,
    focus,
    phase,
    routePhase: position - index,
  };
}
