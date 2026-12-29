import type { FullPlanLayout } from "../../fullPlans/contract.ts";
import { hourlyPeakInput, type HourCount } from "./hourlyPeakInput.ts";

// These unary pipelines are the reviewed typed counterparts of the two
// physical plans. stage links corresponding work across different layouts.
const pair = ["station_id", "start_hour"] as const;
const station = ["station_id"] as const;
const scan = { id: "scan", op: "DataSourceExec", stage: "scan" } as const;
const trips = {
  id: "trips",
  op: "ProjectionExec",
  stage: "trips",
  alias: "trips",
} as const;
const result = {
  id: "result",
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

const plans = {
  original: [
    scan,
    { ...count, id: "partial-count", mode: "Partial", clustering: "None" },
    { id: "hash-count", op: "RepartitionExec", stage: "count", keys: pair },
    { ...count, id: "count", mode: "FinalPartitioned", clustering: "None" },
    trips,
    { ...max, id: "partial-max", mode: "Partial", clustering: "None" },
    { id: "hash-max", op: "RepartitionExec", stage: "max", keys: station },
    { ...max, id: "max", mode: "FinalPartitioned", clustering: "None" },
    result,
  ],
  ranges: [
    scan,
    { ...count, id: "count", mode: "SinglePartitioned", clustering: "Full" },
    trips,
    { ...max, id: "max", mode: "SinglePartitioned", clustering: "Full" },
    result,
  ],
} as const;

export type PeakNode = (typeof plans)[FullPlanLayout][number];
type NodeId = PeakNode["id"];
type Value = { station: number; hour?: number; trips: number };
type Batch = { id: string; rows: number; values: Value[] };
type Route = { from: number; to: number; values: Value[] };

function hourOf(row: Value) {
  if (row.hour === undefined)
    throw new Error("Missing start_hour before projection");
  return row.hour;
}

/** An update to a single lane, not a recorded DataFusion poll. At exchanges,
 * inputs and outputs are numbered independently; routes connect the two. */
export type PeakEvent = {
  node: NodeId;
  partition: number;
  step: number;
  input?: Batch;
  output?: Batch;
  open?: Value[];
  routes?: Route[];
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

/** In this no-spill model each Partial emits only at EOF. Inspect a single
 * round of transfers once every producer is accounted for, not a native barrier. */
function exchange(
  node: Extract<PeakNode, { op: "RepartitionExec" }>,
  upstream: PeakEvent[],
  partitions: number,
) {
  const producers = upstream.filter((e) => e.ended);
  if (
    producers.length !== partitions ||
    upstream.some((e) => e.output && !e.ended)
  )
    throw new Error("Expected one completed partial reduction per lane");
  const step = Math.max(...producers.map((e) => e.step)) + 1;
  const incoming = Array.from({ length: partitions }, () => [] as Value[]);
  const outgoing = producers.map(({ partition: from, output }) => {
    const routes = new Map<number, Route>();
    for (const row of output?.values ?? []) {
      // Deterministic example buckets. Only equal-key colocation is required.
      const to =
        (row.station + (node.id === "hash-count" ? hourOf(row) : 0)) %
        partitions;
      const route = routes.get(to) ?? { from, to, values: [] };
      route.values.push(row);
      routes.set(to, route);
      incoming[to].push(row);
    }
    return [...routes.values()];
  });
  return producers.map(({ partition, output: input }, i) => ({
    node: node.id,
    partition,
    step,
    input,
    ended: true,
    routes: outgoing[i],
    output: batch(node.id, partition, step, incoming[partition]),
  }));
}

export function simulateHourlyPeak(layout: FullPlanLayout) {
  const input = hourlyPeakInput(layout);
  const nodes = plans[layout];
  const partitions = input.scan.length;
  const events: PeakEvent[] = [];
  let stream: PeakEvent[] = [];
  for (const node of nodes) {
    switch (node.op) {
      case "DataSourceExec":
        stream = scanEvents(input.scan);
        break;
      case "AggregateExec":
        stream = aggregate(node, stream, partitions);
        break;
      case "ProjectionExec":
        stream = project(node, stream);
        break;
      case "RepartitionExec":
        stream = exchange(node, stream, partitions);
        break;
      default:
        throw new Error("Unsupported Peak hour operator");
    }
    events.push(...stream);
  }
  // Stable sort preserves upstream-before-downstream and lane order for ties.
  events.sort((a, b) => a.step - b.step);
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
    ...input,
    layout,
    nodes,
    events,
    hourly,
    results,
    modelVersion: 1,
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
export function peakScanPlayback(run: PeakRun) {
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
    const events = run.events.filter(
      (e) => e.node === "scan" && e.partition === p,
    );
    const returns = events.flatMap(({ step, output }, input) =>
      output ? [{ at: step, input, id: output.id, rows: output.rows }] : [],
    );
    return {
      readAt: returns.map((r) => r.at),
      returns,
      endAt: events.find((e) => e.ended)?.step,
    };
  });
  return { plan, schedule };
}

type Lane = {
  inputRows: number;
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

/** Overview and operator focus project the same prefix of the run. */
export function peakSnapshot(run: PeakRun, step: number) {
  checkStep(run, step);
  const nodes: Record<string, Lane[]> = {};
  for (const node of run.nodes)
    nodes[node.id] = run.scan.map(() => ({
      inputRows: 0,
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
    lane.open = e.open ?? [];
  }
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
