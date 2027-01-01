import { namedStops } from "./operatorMilestones.ts";
import type { SortLessonRun } from "./sortRecording.ts";
import type { MergeRun } from "./sortPreservingMergeRecording.ts";

export function sortMilestones({ events, lanes, root, nodes }: SortLessonRun) {
  const input = nodes[root].children[0];
  // A forwarded ordered batch can be read and returned at the same time.
  // A limited ordered scan need not observe its input's end at all.
  const decisions = lanes
    .flatMap((lane) => lane.decisions)
    .sort((a, b) => a.at - b.at);
  return namedStops(
    [
      "first-input",
      "First input",
      events.find((e) => e.state.nodes[root].batchesIn > 0),
    ],
    [
      "cutoff",
      "First TopK cutoff",
      decisions.find((d) => d.cutoff !== undefined),
    ],
    ["eviction", "First eviction", decisions.find((d) => d.evicted)],
    ["rejection", "First rejection", decisions.find((d) => d.rejected)],
    [
      "input-end",
      "First input end",
      events.find((e) => e.state.nodes[input].finishedPartitions > 0),
    ],
    [
      "first-output",
      "First output",
      events.find((e) => e.state.nodes[root].batchesOut > 0),
    ],
    [
      "complete",
      "All outputs ended",
      events.find((e) => e.state.nodes[root].finished),
    ],
  );
}

export function mergeMilestones({
  events,
  outputs,
  limitOutputs,
  limit,
}: MergeRun) {
  // Picks are inferred from the recorded order. OFFSET can consume a whole
  // merged batch without ever producing a GlobalLimit return.
  return namedStops(
    [
      "first-input",
      "First merge input",
      events.find((e) => e.kind === (limit ? "sort output" : "input")),
    ],
    ["first-pick", "First winning row", events.find((e) => e.state.pick)],
    ["first-tie", "First tied keys", events.find((e) => e.state.pick?.tie)],
    ["first-output", "First merge output", outputs[0]],
    ["limit-output", "First limit output", limitOutputs[0]],
    [
      "complete",
      "Output ended",
      events.find((e) => e.state.status === "complete"),
    ],
  );
}
