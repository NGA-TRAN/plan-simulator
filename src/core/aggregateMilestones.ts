import type { AggregateEvent, AggregateRun } from "./aggregate.ts";
import type { AggregatePipeline } from "./aggregatePipeline.ts";
import type { OperatorMilestone } from "./operatorMilestones.ts";

const output = (event: AggregateEvent) =>
  event.kind === "output" && !!event.rows?.length;
const boundary = (event: AggregateEvent) =>
  output(event) && event.reason === "boundary";

/** Compare only visible runs. In the pipeline, Partial builds the first
 * groups, but only Final can produce completed results. */
export function aggregateMilestones(
  source: readonly AggregateRun[] | AggregatePipeline,
): OperatorMilestone[] {
  const milestones: OperatorMilestone[] = [];
  const add = (id: string, label: string, event?: AggregateEvent) => {
    if (event) milestones.push({ id, label, at: event.at });
  };
  const pipeline = "partial" in source;
  const results = pipeline
    ? source.final.events
    : source.flatMap((run) => run.events).sort((a, b) => a.at - b.at);
  const inputs = pipeline ? source.partial.events : results;
  add(
    "first-group",
    "First group",
    inputs.find((e) => e.kind === "groups" && !!e.groups?.length),
  );
  if (pipeline) {
    const firstPartial = inputs.find(output);
    if (firstPartial?.reason !== "pressure")
      add("first-partial-output", "First partial output", firstPartial);
    add(
      "first-pressure-flush",
      "First pressure flush",
      inputs.find((e) => output(e) && e.reason === "pressure"),
    );
    add(
      "first-merge",
      "First merge",
      results.find((e) => e.kind === "input" && e.rows?.[0]?.kind === "state"),
    );
  }
  // EOF alone doesn't demonstrate early completion at a key or station change.
  add("first-completed-group", "First completed group", results.find(boundary));
  add("first-output", "First output", results.find(output));
  if (!pipeline && source.length > 1) {
    add(
      "first-station-change",
      "First station change",
      source
        .find((run) => run.config.groupClusteringMode)
        ?.events.find(boundary),
    );
    add(
      "first-unordered-output",
      "First unordered output",
      source.find((run) => run.order === "unordered")?.events.find(output),
    );
  }
  return milestones.sort((a, b) => a.at - b.at);
}
