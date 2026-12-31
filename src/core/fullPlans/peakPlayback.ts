import {
  peakScanPlayback,
  type PeakEvent,
  type PeakRun,
} from "./hourlyPeak.ts";
import { inputProgress } from "./inputProgress.ts";
import { checkTime } from "../planStream.ts";

// Illustrative display units, not measured operator costs. Transfers overlap;
// operator work on the same partition must fit between successive arrivals.
export const transfer = 1.625;
const pressureBuild = 0.5;
const work = {
  DataSourceExec: 0,
  AggregateExec: 0.875,
  ProjectionExec: 0.75,
  RepartitionExec: 0.875,
};

export type TimedPeakEvent = PeakEvent & {
  start: number; // input consumed
  at: number; // update committed, optional output returned
  until: number; // downstream arrival
  sequence: number; // return number within this partition's stream
};

/** Retain the model's grouping and batch identities. Time each operation
 * from the actual producer of its input, including final flushes at EOF. */
export function schedulePipeline(
  model: Pick<PeakRun, "nodes" | "events" | "scan" | "batchSize" | "pressure">,
  pullAt?: readonly number[],
) {
  if (pullAt) {
    if (pullAt.length !== model.scan.length)
      throw new Error("Expected one pull time per scan partition");
    for (const time of pullAt) checkTime(time);
    if (
      model.nodes.some((node) => node.op === "RepartitionExec") &&
      new Set(pullAt).size > 1
    )
      throw new Error("Mixed exchanges require synchronized scan starts");
  }
  const events: TimedPeakEvent[] = [];
  const produced = new Map<NonNullable<PeakEvent["output"]>, TimedPeakEvent>();
  const ends = new Map<PeakEvent["node"], TimedPeakEvent[]>();
  for (const node of model.nodes) {
    const nextEnds: TimedPeakEvent[] = [];
    const last: TimedPeakEvent[] = [];
    const returns = model.scan.map(() => 0);
    for (const event of model.events) {
      if (event.node !== node.id) continue;
      let start = event.step;
      let duration = work[node.op];
      if (node.op === "DataSourceExec") {
        // Only the scan cadence depends on input size in this experiment.
        // Allow COUNT to finish its previous update, then scale the remaining
        // interval by actual rows. Keep a distinct end marker after the tail.
        const fraction = event.output ? event.output.rows / model.batchSize : 1;
        const interval =
          work.AggregateExec + (1 - work.AggregateExec) * fraction;
        start =
          (last[event.partition]?.at ?? pullAt?.[event.partition] ?? 0) +
          interval;
      } else if (event.pressureFlush) {
        // Keep the populated table visible before it clears. Split the same
        // work interval, so changing the exercise never retimes the scan.
        start = last[event.partition].at;
        duration = work.AggregateExec - pressureBuild;
      } else {
        // Mixed producers for a given exchange round arrive together.
        // Route their early states immediately, not at the last round's EOF.
        const upstream = event.input
          ? produced.get(event.input)
          : ends.get(node.input)?.[event.partition];
        if (!upstream || upstream.node !== node.input)
          throw new Error(`Missing producer for ${event.node}`);
        start = upstream.until;
        if (model.pressure && node.id === "partial-count" && event.input)
          duration = pressureBuild;
      }
      const at = start + duration;
      const timed = {
        ...event,
        sequence: event.output ? ++returns[event.partition] : 0,
        start,
        at,
        until: at + transfer,
      };
      events.push(timed);
      last[event.partition] = timed;
      if (event.output) produced.set(event.output, timed);
      if (event.ended) nextEnds[event.partition] = timed;
    }
    ends.set(node.id, nextEnds);
  }
  return events.sort((a, b) => a.at - b.at);
}

export function peakPlayback(model: PeakRun) {
  const events = schedulePipeline(model);
  // Steps now identify distinct committed prefixes, rather than advancing
  // every operator at the start of the same scan round.
  const times = [0];
  const stationReady = new Map<number, number>();
  for (const event of events) {
    // Give isolated reductions and exchanges their own inspection stop
    // during work. In a busy pipeline other returns already provide stops.
    if (event.start > times.at(-1)! && event.at - event.start > 0)
      times.push(event.start);
    if (times.at(-1) !== event.at) times.push(event.at);
    event.step = times.length - 1;
    if (event.node === "result")
      for (const row of event.output?.values ?? [])
        stationReady.set(row.station, event.step);
  }
  const duration = Math.max(...events.map((e) => (e.output ? e.until : e.at)));
  if (duration > times.at(-1)!) times.push(duration);
  const stops = times.map((at, i) =>
    i === 0 || at === duration
      ? at
      : at + Math.min(transfer / 2, (times[i + 1] - at) / 2),
  );
  return {
    ...model,
    events,
    duration,
    stops,
    times,
    transfer,
    inputProgress: inputProgress(events.filter((e) => e.node === "scan")),
    scanPlayback: peakScanPlayback(model, events),
    playbackVersion: 3,
    milestones: {
      firstHour: events.find((e) => e.node === "count" && e.output)!.step,
      firstStation: events.find((e) => e.node === "result" && e.output)!.step,
      stationReady,
      complete: stops.length - 1,
    },
  };
}

export type PeakPlayback = ReturnType<typeof peakPlayback>;

/** Both ends of an edge use this one half-open interval. No output history
 * is left on a stream after delivery, including on rewind and final drain. */
export function peakFrame(
  plan: Pick<PeakPlayback, "events" | "times">,
  time: number,
) {
  const flights: TimedPeakEvent[] = [];
  const working: TimedPeakEvent[] = [];
  let step = 0;
  while (step + 1 < plan.times.length && plan.times[step + 1] <= time) step++;
  for (const event of plan.events) {
    if (event.start <= time && time < event.at) working.push(event);
    if (event.at > time) continue;
    if (event.output && time < event.until) flights.push(event);
  }
  return { time, step, flights, working };
}

export type PeakFrame = ReturnType<typeof peakFrame>;
