import type { CoalesceRun } from "./coalescePartitionsRecording.ts";
import type { LimitRun } from "./limitRecording.ts";
import { namedStops } from "./operatorMilestones.ts";
import type { RepartitionRun } from "./repartition.ts";

type Event = { kind: string; at: number };

export function bufferMilestones(events: readonly Event[]) {
  const first = (kind: string) => events.find((e) => e.kind === kind);
  return namedStops(
    ["first-queued", "First batch queued", first("queued")],
    ["producer-wait", "Producer waits", first("waiting-for-room")],
    ["consumer-wait", "Consumer waits", first("pending")],
    ["first-output", "First output", first("output")],
    ["input-end", "First input end", first("input-end")],
    ["complete", "Queues drained", first("complete")],
  );
}

export function projectionMilestones(events: readonly Event[]) {
  // Input and output share a poll. Don't invent an intermediate return.
  const outputs = events.filter((e) => e.kind === "output");
  const last = outputs.at(-1);
  return namedStops(
    ["first-output", "First projection", outputs[0]],
    [
      "last-output",
      "Last projection",
      last?.at !== outputs[0]?.at ? last : undefined,
    ],
    [
      "complete",
      "Projection complete",
      events.find((e) => e.kind === "complete"),
    ],
  );
}

export function limitMilestones(events: LimitRun["events"]) {
  // Decisions are inferred for the IDs in this batch. The returned rows and
  // stream ends come from separate polls, including for fetch=0.
  const decision = (status: "Skipped" | "Selected" | "Excluded") =>
    events.find((e) =>
      e.ids.some((id) => e.state.lanes[e.partition].rows[id] === status),
    );
  return namedStops(
    ["first-read", "First read", events.find((e) => e.kind === "read")],
    ["first-skip", "First skip", decision("Skipped")],
    ["first-selected", "First selection", decision("Selected")],
    ["first-excluded", "First exclusion", decision("Excluded")],
    ["first-output", "First output", events.find((e) => e.kind === "return")],
    [
      "fetch-met",
      "Fetch reached",
      events.find(
        (e) =>
          e.kind === "return" && e.state.lanes[e.partition].remaining === 0,
      ),
    ],
    [
      "input-end",
      "First input end",
      events.find((e) => e.kind === "input end"),
    ],
    [
      "first-end",
      "First output end",
      events.find(
        (e) => e.kind === "output end" && e.state.status !== "complete",
      ),
    ],
    [
      "complete",
      "All outputs ended",
      events.find((e) => e.state.status === "complete"),
    ],
  );
}

export function coalesceMilestones({ events, inputs, outputs }: CoalesceRun) {
  return namedStops(
    ["first-input", "First input", events.find((e) => e.kind === "input")],
    ["first-output", "First output", outputs[0]],
    [
      "source-change",
      "First source change",
      outputs.find((b) => b.source !== outputs[0].source),
    ],
    [
      "trimmed",
      "Shortened batch",
      outputs.find(
        (b) => b.rows.length < inputs[b.source][b.number - 1].rows.length,
      ),
    ],
    [
      "extra-read",
      "Read after fetch",
      events.find((e) => e.kind === "read after fetch"),
    ],
    [
      "empty-input",
      "Empty input ended",
      events.find(
        (e) => e.kind === "input end" && !e.state.lanes[e.partition].received,
      ),
    ],
    ["complete", "Output ended", events.find((e) => e.kind === "output end")],
  );
}

/** Compare the visible exchanges on their shared execution clock, before
 * any display delay for routing or spacing the outgoing batches. */
export function repartitionMilestones(runs: readonly RepartitionRun[]) {
  const events = runs.flatMap((r) => r.events).sort((a, b) => a.at - b.at);
  const firstOutput = (mode: RepartitionRun["mode"]) =>
    runs.find((r) => r.mode === mode)?.events.find((e) => e.kind === "output");
  // A normal return can coincide with the end of one sender. Only a return
  // after the last input end in the same exchange is a tail flush.
  const flush = runs
    .flatMap(({ events }) => {
      const end = events.filter((e) => e.kind === "input-end").at(-1);
      return end
        ? events.filter((e) => e.kind === "output" && e.sequence > end.sequence)
        : [];
    })
    .sort((a, b) => a.at - b.at)
    .at(-1);
  const ends = events.filter((e) => e.kind === "output-end");
  return namedStops(
    ["first-route", "First routing", events.find((e) => e.kind === "route")],
    [
      "first-buffer",
      "First buffered rows",
      events.find((e) => e.kind === "buffer" && e.rows?.length),
    ],
    ["round-robin-output", "Round-robin output", firstOutput("round-robin")],
    ["hash-output", "First hash output", firstOutput("hash")],
    ["final-flush", "Final flush", flush],
    [
      "complete",
      "All outputs ended",
      ends.length === runs.reduce((n, r) => n + r.outputCount, 0)
        ? ends.at(-1)
        : undefined,
    ],
  );
}
