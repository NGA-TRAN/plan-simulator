import type { FullPlanLayout } from "../../fullPlans/contract.ts";
import type { AggregateRow } from "../aggregate.ts";
import { BatchAssembler } from "../repartition.ts";
import { hourlyPeakInput, type HourCount } from "./hourlyPeakInput.ts";
import { planOutline } from "./planOutline.ts";

// These unary pipelines are the reviewed typed counterparts of the two
// physical plans. stage links corresponding work across different layouts.
const pair = ["station_id", "start_hour"] as const;
const station = ["station_id"] as const;
const scan = {
  id: "scan",
  op: "DataSourceExec",
  stage: "scan",
  input: null,
} as const;
const trips = {
  id: "trips",
  input: "count",
  op: "ProjectionExec",
  stage: "trips",
  alias: "trips",
} as const;
const result = {
  id: "result",
  input: "max",
  op: "ProjectionExec",
  stage: "result",
  alias: "busiest_hour_trips",
} as const;
const count = {
  op: "AggregateExec",
  stage: "count",
  fn: "COUNT",
  keys: pair,
} as const;
const max = {
  op: "AggregateExec",
  stage: "max",
  fn: "MAX",
  keys: station,
} as const;

const countBranches = {
  original: [
    scan,
    {
      ...count,
      id: "partial-count",
      input: "scan",
      mode: "Partial",
      clustering: "None",
    },
    {
      id: "hash-count",
      input: "partial-count",
      op: "RepartitionExec",
      stage: "count",
      keys: pair,
    },
    {
      ...count,
      id: "count",
      input: "hash-count",
      mode: "FinalPartitioned",
      clustering: "None",
    },
    trips,
  ],
  ranges: [
    scan,
    {
      ...count,
      id: "count",
      input: "scan",
      mode: "SinglePartitioned",
      clustering: "Full",
    },
    trips,
  ],
} as const;

const plans = {
  original: [
    ...countBranches.original,
    {
      ...max,
      id: "partial-max",
      input: "trips",
      mode: "Partial",
      clustering: "None",
    },
    {
      id: "hash-max",
      input: "partial-max",
      op: "RepartitionExec",
      stage: "max",
      keys: station,
    },
    {
      ...max,
      id: "max",
      input: "hash-max",
      mode: "FinalPartitioned",
      clustering: "None",
    },
    result,
  ],
  ranges: [
    ...countBranches.ranges,
    {
      ...max,
      id: "max",
      input: "trips",
      mode: "SinglePartitioned",
      clustering: "Full",
    },
    result,
  ],
} as const;

export type PeakNode = (typeof plans)[FullPlanLayout][number];
type NodeId = PeakNode["id"];
type Value = { station: number; name?: string; hour?: number; trips: number };
type Batch = { id: string; rows: number; values: Value[] };
type Route = { from: number; to: number; values: Value[] };

function hourOf(row: Value) {
  if (row.hour === undefined)
    throw new Error("Missing start_hour before projection");
  return row.hour;
}

export const peakGroupKey = (row: Value) =>
  row.hour === undefined
    ? `${row.station}`
    : `${row.station}@${String(row.hour).padStart(2, "0")}`;

/** Adapt one contribution to the Basic AggregateExec contract. Final merges
 * typed states; only a scan contribution represents multiple raw rides. */
export function peakAggregateInput(
  node: Pick<Extract<PeakNode, { op: "AggregateExec" }>, "fn" | "mode">,
  input: Batch,
  index: number,
): AggregateRow {
  const row = input.values[index];
  const identity = {
    key: peakGroupKey(row),
    id: `${input.id} · ${index + 1}`,
    lineage: [input.id],
  };
  if (node.mode === "FinalPartitioned")
    return node.fn === "COUNT"
      ? { ...identity, kind: "state", fn: "COUNT", count: row.trips }
      : { ...identity, kind: "state", fn: "MAX", max: row.trips };
  return node.fn === "COUNT"
    ? { ...identity, kind: "raw", value: row.trips, multiplicity: row.trips }
    : { ...identity, kind: "raw", value: row.trips };
}

/** An update to a single partition, not a recorded DataFusion poll. At exchanges,
 * inputs and outputs are numbered independently; routes connect the two. */
export type PeakEvent = {
  node: NodeId | "join";
  partition: number;
  step: number;
  input?: Batch;
  output?: Batch;
  open?: Value[];
  routes?: Route[];
  pressureFlush?: boolean;
  bufferedRows?: number;
  ended: boolean;
};

function batch(node: NodeId, partition: number, step: number, values: Value[]) {
  if (values.length)
    return { id: `${node}:P${partition}:${step}`, rows: values.length, values };
}

function scanEvents(inputs: ReturnType<typeof hourlyPeakInput>["scan"]) {
  const events: PeakEvent[] = [];
  for (const [partition, lane] of inputs.entries()) {
    for (const [i, output] of lane.entries())
      events.push({
        node: "scan",
        partition,
        step: i + 1,
        output,
        ended: false,
      });
    events.push({
      node: "scan",
      partition,
      step: lane.length + 1,
      ended: true,
    });
  }
  return events;
}

function aggregate(
  node: Extract<PeakNode, { op: "AggregateExec" }>,
  upstream: PeakEvent[],
  partitions: number,
  pressure: boolean,
) {
  const groups = Array.from(
    { length: partitions },
    () => new Map<number, Value>(),
  );
  const events: PeakEvent[] = [];
  // Separate mixed-layout reductions for inspection. In ranges, propagate
  // returned values downstream within the current local scan round.
  const delay =
    node.mode === "FinalPartitioned" || node.id === "partial-max" ? 1 : 0;
  for (const { partition, step, output: input, ended } of upstream) {
    if (!input && !ended) continue;
    const open = groups[partition];
    const closed: Value[] = [];
    for (const row of input?.values ?? []) {
      const key =
        node.fn === "COUNT" ? row.station * 24 + hourOf(row) : row.station;
      if (node.clustering === "Full" && !open.has(key)) {
        closed.push(...open.values());
        open.clear();
      }
      const previous = open.get(key)?.trips ?? 0;
      // A scan value represents several rides. At FinalPartitioned COUNT
      // the same addition merges partial states, not the number of states.
      const trips =
        node.fn === "COUNT"
          ? previous + row.trips
          : Math.max(previous, row.trips);
      open.set(key, { ...row, trips });
    }
    if (ended) {
      closed.push(...open.values());
      open.clear();
    }
    events.push({
      node: node.id,
      partition,
      step: step + delay,
      input,
      ended,
      output: batch(node.id, partition, step + delay, closed),
      open: [...open.values()],
    });
    // Teaching exercise: assume the Partial COUNT reservation cannot grow
    // after each input batch. These states are mergeable, not final counts.
    if (pressure && node.id === "partial-count" && input && !ended) {
      events.push({
        node: node.id,
        partition,
        step,
        pressureFlush: true,
        ended: false,
        output: batch(node.id, partition, step, [...open.values()]),
        open: [],
      });
      open.clear();
    }
  }
  return events;
}

function project(
  node: Extract<PeakNode, { op: "ProjectionExec" }>,
  upstream: PeakEvent[],
) {
  const events: PeakEvent[] = [];
  for (const { partition, step, output: input, ended } of upstream) {
    if (!input && !ended) continue;
    const values =
      input?.values.map(({ station, trips }) => ({ station, trips })) ?? [];
    events.push({
      node: node.id,
      partition,
      step,
      input,
      output: batch(node.id, partition, step, values),
      ended,
    });
  }
  return events;
}

/** The four mixed producers advance in lockstep in this lesson. Route each
 * round's fragments through one persistent assembler per output, including
 * rounds with no ready output. Only the last sender closing drains the tail. */
function exchange(
  node: Extract<PeakNode, { op: "RepartitionExec" }>,
  upstream: PeakEvent[],
  partitions: number,
  batchSize: number,
) {
  const assemblers = Array.from(
    { length: partitions },
    () => new BatchAssembler<Value>(batchSize),
  );
  const rounds = new Map<number, PeakEvent[]>();
  for (const event of upstream) {
    if (!event.output && !event.ended) continue;
    const round = rounds.get(event.step) ?? [];
    round.push(event);
    rounds.set(event.step, round);
  }
  const events: PeakEvent[] = [];
  for (const [round, producers] of rounds) {
    const ended = producers.every((e) => e.ended);
    if (
      producers.length !== partitions ||
      producers.some((e, i) => e.partition !== i || e.ended !== ended)
    )
      throw new Error("Expected synchronized mixed partial producers");
    const step = round + 1;
    const ready = assemblers.map(() => [] as Value[][]);
    const outgoing = producers.map(({ partition: from, output }) => {
      if (!output) return undefined;
      const routes = new Map<number, Route>();
      for (const row of output.values) {
        // Deterministic example buckets. Only equal-key colocation is required.
        const to =
          (row.station + (node.id === "hash-count" ? hourOf(row) : 0)) %
          partitions;
        const route = routes.get(to) ?? { from, to, values: [] };
        route.values.push(row);
        routes.set(to, route);
      }
      for (const { to, values } of routes.values())
        ready[to].push(...assemblers[to].push(values));
      return [...routes.values()];
    });
    for (const { partition, output: input } of producers) {
      const assembler = assemblers[partition];
      if (ended) ready[partition].push(...assembler.finish());
      // Both pinned exchanges produce at most one batch per output per round.
      if (ready[partition].length > 1)
        throw new Error("Unsupported mixed exchange batch schedule");
      events.push({
        node: node.id,
        partition,
        step,
        input,
        ended,
        routes: outgoing[partition],
        bufferedRows: assembler.buffered.length,
        output: batch(node.id, partition, step, ready[partition][0] ?? []),
      });
    }
  }
  return events;
}

/** The join preset shares the entire rides → COUNT → trips subplan.
 * Resolve streams by physical input, never the previous array position. */
export function hourlyCountBranch(
  layout: FullPlanLayout,
  { pressure = false }: { pressure?: boolean } = {},
) {
  return pipeline(layout, countBranches[layout], "trips", pressure);
}

function pipeline(
  layout: FullPlanLayout,
  plan: readonly PeakNode[],
  root: NodeId,
  pressure: boolean,
) {
  if (pressure && layout !== "original")
    throw new Error("Memory pressure requires the mixed layout");
  const input = hourlyPeakInput(layout);
  const outline = planOutline(plan, root);
  const nodes = outline.map(({ node }) => node).reverse();
  const partitions = input.scan.length;
  const events: PeakEvent[] = [];
  const outputs = new Map<NodeId, PeakEvent[]>();
  for (const node of nodes) {
    const upstream = node.input === null ? [] : outputs.get(node.input);
    if (!upstream) throw new Error(`Missing input for ${node.id}`);
    let stream: PeakEvent[];
    switch (node.op) {
      case "DataSourceExec":
        stream = scanEvents(input.scan);
        break;
      case "AggregateExec":
        stream = aggregate(node, upstream, partitions, pressure);
        break;
      case "ProjectionExec":
        stream = project(node, upstream);
        break;
      case "RepartitionExec":
        stream = exchange(node, upstream, partitions, input.batchSize);
        break;
      default:
        throw new Error("Unsupported Peak hour operator");
    }
    outputs.set(node.id, stream);
    events.push(...stream);
  }
  // Stable sort preserves upstream-before-downstream and lane order for ties.
  events.sort((a, b) => a.step - b.step);
  return { ...input, layout, pressure, outline, nodes, events };
}

export function simulateHourlyPeak(
  layout: FullPlanLayout,
  { pressure = false }: { pressure?: boolean } = {},
) {
  const model = pipeline(layout, plans[layout], "result", pressure);
  const { events } = model;
  const hourly: HourCount[] = [];
  const results: { station: number; trips: number }[] = [];
  const stationReady = new Map<number, number>();
  for (const { node, step, output } of events) {
    if (!output) continue;
    if (node === "count") {
      for (const row of output.values)
        hourly.push({ ...row, hour: hourOf(row) });
    }
    if (node === "result") {
      for (const row of output.values) {
        stationReady.set(row.station, step);
        results.push(row);
      }
    }
  }
  return {
    ...model,
    hourly,
    results,
    modelVersion: 2,
    scheduler: "lane-rounds-v1",
    evidence: "modeled",
    milestones: {
      firstHour: events.find((e) => e.node === "count" && e.output)!.step,
      firstStation: events.find((e) => e.node === "result" && e.output)!.step,
      stationReady,
      complete: events.at(-1)!.step,
    },
  } as const;
}

export type PeakRun = ReturnType<typeof simulateHourlyPeak>;

/** Memory Scan's externally driven presentation input. These two plans return
 * each assigned batch intact. Use the actual scan events, not another clock. */
export function peakScanPlayback(
  run: Pick<PeakRun, "scan" | "data" | "events">,
  timeline: readonly (PeakEvent & { at?: number })[] = run.events,
) {
  const plan = {
    partitions: run.scan.length,
    partitionSizes: run.data.scanBatches,
    ordering: run.data.ordering && {
      scope: "partition" as const,
      ascending: run.data.ordering.ascending,
    },
    batches: run.scan.map((lane) =>
      lane.map(({ id, rows, source }) => ({
        id,
        rows,
        lineage: { partition: source, batchId: id },
      })),
    ),
  };
  const schedule = run.scan.map((_, p) => {
    const events = timeline.filter(
      (e) => e.node === "scan" && e.partition === p,
    );
    const returns = events.flatMap(({ at, step, output }, input) =>
      output
        ? [{ at: at ?? step, input, id: output.id, rows: output.rows }]
        : [],
    );
    const end = events.find((e) => e.ended);
    return {
      readAt: returns.map((r) => r.at),
      returns,
      endAt: end?.at ?? end?.step,
    };
  });
  return { plan, schedule };
}

type Lane = {
  inputRows: number;
  bufferedRows: number;
  pressureFlush: boolean;
  outputRows: number;
  returned: number;
  ended: boolean;
  open: Value[];
  latest?: Batch;
};

function checkStep(run: PeakRun, step: number) {
  if (!Number.isInteger(step) || step < 0 || step > run.milestones.complete)
    throw new Error("Invalid Peak hour step");
}

/** A branch can end at the probe input, without a final result operator. */
export function pipelineSnapshot(
  run: Pick<PeakRun, "scan" | "events"> & {
    nodes: readonly { id: PeakEvent["node"] }[];
  },
  step: number,
) {
  const nodes: Record<string, Lane[]> = {};
  for (const node of run.nodes)
    nodes[node.id] = run.scan.map(() => ({
      inputRows: 0,
      bufferedRows: 0,
      pressureFlush: false,
      outputRows: 0,
      returned: 0,
      ended: false,
      open: [],
    }));
  for (const e of run.events) {
    if (e.step > step) break;
    const lane = nodes[e.node][e.partition];
    lane.inputRows += e.input?.rows ?? 0;
    if (e.output) {
      lane.outputRows += e.output.rows;
      lane.returned++;
      lane.latest = e.output;
    }
    lane.ended = e.ended;
    lane.bufferedRows = e.bufferedRows ?? 0;
    lane.pressureFlush = !!e.pressureFlush;
    lane.open = e.open ?? [];
  }
  return { step, nodes };
}

/** Overview and operator focus project the same prefix of the run. */
export function peakSnapshot(run: PeakRun, step: number) {
  checkStep(run, step);
  const { nodes } = pipelineSnapshot(run, step);
  const total = (id: NodeId) =>
    nodes[id].reduce((n, lane) => n + lane.outputRows, 0);
  return {
    step,
    nodes,
    rides: total("scan"),
    hours: total("count"),
    stations: total("result"),
  };
}

/** Mixed parts are partial counts, range parts are batch contributions.
 * Null means no returned value, including absent groups in a finished run. */
export function inspectStation(
  run: PeakRun,
  station: number,
  step = run.milestones.complete,
) {
  checkStep(run, step);
  const hours = Array.from(
    { length: 24 },
    (): { trips: number | null; parts: number[] } => ({
      trips: null,
      parts: [],
    }),
  );
  let peak: number | null = null;
  const parts = run.layout === "original" ? "partial-count" : "scan";
  for (const e of run.events) {
    if (e.step > step) break;
    if (e.node !== parts && e.node !== "count" && e.node !== "result") continue;
    for (const row of e.output?.values ?? []) {
      if (row.station !== station) continue;
      if (e.node === "result") peak = row.trips;
      else if (e.node === "count") hours[hourOf(row)].trips = row.trips;
      else hours[hourOf(row)].parts.push(row.trips);
    }
  }
  return { peak, hours };
}
