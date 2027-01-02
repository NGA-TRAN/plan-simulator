import { checkTime, type PlanBatch } from "../planStream.ts";
import { hashJoinFrame, prepareHashJoin } from "../hashJoinPlan.ts";
import {
  hourlyCountBranch,
  peakScanPlayback,
  pipelineSnapshot,
  type PeakNode,
} from "./hourlyPeak.ts";
import {
  peakFrame,
  schedulePipeline,
  transfer,
  type TimedPeakEvent,
} from "./peakPlayback.ts";
import { planOutline } from "./planOutline.ts";
import { inputProgress } from "./inputProgress.ts";
import { stationExchange } from "./joinExchange.ts";
import { joinTail } from "./joinTail.ts";
import type { FullPlanLayout } from "../../fullPlans/contract.ts";

// Typed counterparts of the two supplied plans, not optimizer rules.
const stations = { id: "stations", op: "DataSourceExec", input: null } as const;
const exchanges = [
  { id: "hash-stations", op: "RepartitionExec", input: "stations" },
  { id: "hash-trips", op: "RepartitionExec", input: "trips" },
] as const;
const result = {
  id: "result",
  op: "ProjectionExec",
  input: "max",
  stage: "result",
  alias: "busiest_hour_trips",
  named: true,
} as const;

type ProbeNode = Extract<
  PeakNode,
  { id: "scan" | "partial-count" | "hash-count" | "count" | "trips" }
>;
export type BranchId =
  | ProbeNode["id"]
  | "stations"
  | "join"
  | "max"
  | "result"
  | (typeof exchanges)[number]["id"];
type Transfer = {
  id: string;
  from: BranchId;
  to: BranchId | null;
  role?: "build" | "probe";
  source: number;
  destination: number;
  rows: number;
  at: number;
  until: number;
};

/** Direct sorted probe inputs are pulled only after the local index is
 * ready. Align the default build starts for comparison; supplied starts
 * can still demonstrate independent progress, not observed worker timing. */
export function joinPreview(
  buildStarts?: number[],
  layout: FullPlanLayout = "ranges",
  options: { pressure?: boolean } = {},
) {
  const mixed = layout === "original";
  const branch = hourlyCountBranch(layout, options);
  const cuts = [1, ...(branch.data.cuts ?? []), 25];
  const starts = buildStarts ?? cuts.slice(1).map(() => 0);
  if (starts.length !== cuts.length - 1)
    throw new Error("Expected one build start per partition");
  starts.forEach(checkTime);
  const join = {
    id: "join",
    op: "HashJoinExec",
    input: mixed
      ? { build: "hash-stations", probe: "hash-trips" }
      : { build: "stations", probe: "trips" },
  } as const;
  const max = {
    id: "max",
    input: "join",
    op: "AggregateExec",
    stage: "max",
    fn: "MAX",
    mode: "SinglePartitioned",
    keys: ["id", "name"],
    clustering: mixed ? "None" : "Partial([0])",
  } as const;
  const probe = branch.nodes.map((node): ProbeNode => {
    if (
      node.id === "scan" ||
      node.id === "count" ||
      node.id === "trips" ||
      node.id === "partial-count" ||
      node.id === "hash-count"
    )
      return node;
    throw new Error(`Unexpected probe node ${node.id}`);
  });
  const outline = planOutline(
    [...probe, stations, ...(mixed ? exchanges : []), join, max, result],
    "result",
  );
  const transfers: Transfer[] = [];
  function send(
    from: BranchId,
    p: number,
    at: number,
    id: string,
    rows: number,
  ) {
    const { consumer, role } = outline.find(({ node }) => node.id === from)!;
    const to = consumer?.id ?? null;
    const batch = {
      from,
      to,
      role,
      source: p,
      destination: p,
      at,
      until: at + transfer,
      id,
      rows,
    };
    transfers.push(batch);
    return batch;
  }

  const sources = starts.map((start, p) =>
    send("stations", p, start + 1, `stations:P${p}`, cuts[p + 1] - cuts[p]),
  );
  const stationBatches: PlanBatch[] = sources.map((b, p) => ({
    id: b.id,
    at: b.at,
    rows: Array.from({ length: b.rows }, (_, i) => {
      const id = cuts[p] + i;
      return { id: `S${id}`, cells: { id, name: `Dock ${id}` } };
    }),
  }));
  const buildExchange = mixed
    ? stationExchange("id", stationBatches, branch.batchSize)
    : undefined;
  const build = buildExchange
    ? buildExchange.outputs.map((b, p) =>
        send("hash-stations", p, b.at, b.id, b.rows.length),
      )
    : sources;
  const ready = build.map((b) => b.until + 1);
  const events = schedulePipeline(branch, ready);
  const projected = ready.map((): PlanBatch[] => []);
  const ends: number[] = [];
  let rowId = 0;
  for (const event of events) {
    const { node, output, partition: p } = event;
    if (
      node !== "scan" &&
      node !== "count" &&
      node !== "trips" &&
      node !== "partial-count" &&
      node !== "hash-count"
    )
      throw new Error(`Unexpected probe node ${node}`);
    if (output) send(node, p, event.at, output.id, output.rows);
    if (node !== "trips") continue;

    if (output)
      projected[p].push({
        id: output.id,
        at: event.at,
        rows: output.values.map(({ station, trips }) => ({
          id: `R${++rowId}`,
          cells: { station_id: station, trips },
        })),
      });
    if (event.ended) ends[p] = event.at;
  }
  const probeExchange = mixed
    ? stationExchange(
        "station_id",
        projected.map((part) => {
          if (part.length !== 1)
            throw new Error(
              "Expected one final COUNT batch per mixed partition",
            );
          return part[0];
        }),
        branch.batchSize,
      )
    : undefined;
  const probes = probeExchange
    ? probeExchange.outputs.map((b, p) => {
        send("hash-trips", p, b.at, b.id, b.rows.length);
        ends[p] = b.at;
        return [b];
      })
    : projected;
  const batches = probes.map((part) =>
    part.map((b) => ({
      ...b,
      start: b.at + transfer,
      at: b.at + transfer + 0.625,
    })),
  );
  const endAt = ends.map((at) => at + transfer + 0.625);
  const prepared = prepareHashJoin(
    {
      partitions: ready.length,
      mode: "partitioned",
      type: "inner",
      nullsEqual: false,
      keyType: "int32",
      build: { key: "id", columns: ["id", "name"] },
      probe: { key: "station_id", columns: ["station_id", "trips"] },
      projection: [0, 1, 3],
    },
    {
      build: {
        batches: (buildExchange?.outputs ?? stationBatches).map((b, p) => [
          { ...b, at: build[p].until },
        ]),
        endAt: build.map((b) => b.until),
      },
      buildReadyAt: ready,
      probe: { batches, endAt },
      outputBatchSize: branch.batchSize,
    },
  );
  if (!prepared.run) throw new Error("Missing join execution");
  const operator = { ...prepared, run: prepared.run };
  const joined = operator.run.parts.map(({ outputs }, p) =>
    outputs.map((b) => {
      send("join", p, b.at, b.id, b.rows.length);
      return b;
    }),
  );
  const tail = joinTail(layout, joined, branch.batchSize);
  const joinEvents: TimedPeakEvent[] = joined.flatMap((part, partition) =>
    part.map((b, i) => {
      const output = tail.events.find(
        (e) => e.node === "max" && e.input?.id === b.id,
      )?.input;
      if (!output) throw new Error("MAX input must come from the join");
      return {
        node: "join",
        output,
        partition,
        at: b.at,
        start: b.at,
        until: b.at + transfer,
        step: 0,
        sequence: i + 1,
        ended: i === part.length - 1,
      };
    }),
  );
  for (const e of tail.events) {
    if (e.node !== "max" && e.node !== "result")
      throw new Error("Unexpected join tail");
    if (e.output) send(e.node, e.partition, e.at, e.output.id, e.output.rows);
  }
  const timeline = [...events, ...joinEvents, ...tail.events].sort(
    (a, b) => a.at - b.at,
  );
  const lookups = batches.flat().map((b) => b.at);
  const firstReturn = Math.min(...joinEvents.map((e) => e.at));
  const duration = Math.max(
    ...transfers.map((b) => b.until),
    ...timeline.map((e) => e.at),
  );
  const lifecycle = new Map(
    outline.map(({ node: { id } }) => {
      const outgoing = transfers.filter((b) => b.from === id);
      const incoming = transfers.filter((b) => b.to === id);
      const start = incoming.length
        ? Math.min(...incoming.map((b) => b.until))
        : Math.min(...outgoing.map((b) => b.at)) - 1;
      const end = Math.max(
        ...outgoing.map((b) => b.until),
        ...timeline.filter((e) => e.node === id).map((e) => e.at),
      );
      return [id, { start, end }] as const;
    }),
  );
  const stops = [
    ...new Set([
      0,
      ...ready,
      ...timeline.map((e) => e.at),
      ...events
        .filter((e) => e.routes?.length)
        .map((e) => (e.start + e.at) / 2),
      ...[buildExchange, probeExchange].flatMap(
        (ex) => ex?.work.map(({ batch }) => (batch.start + batch.at) / 2) ?? [],
      ),
      ...transfers.map((b) => b.at),
      ...lookups,
      firstReturn + transfer / 2,
      duration,
    ]),
  ].sort((a, b) => a - b);
  // A scan EOF or group update need not return a batch. Give these the
  // same plan step in focus and overview, including staggered starts.
  const steps = new Map(stops.map((at, step) => [at, step]));
  for (const event of timeline) event.step = steps.get(event.at)!;
  const rides = {
    ...branch,
    nodes: [...branch.nodes, join, max, result],
    events: timeline,
    times: stops,
    transfer,
    scanPlayback: peakScanPlayback(branch, events),
  };
  const stationScan = {
    plan: {
      partitions: sources.length,
      partitionSizes: sources.map(() => 1),
      ordering: mixed
        ? null
        : { scope: "partition" as const, ascending: ["id"] },
      batches: sources.map(({ id, rows }, partition) => [
        { id, rows, lineage: { partition, batchId: id } },
      ]),
    },
    schedule: sources.map(({ at, id, rows }) => ({
      readAt: [at],
      returns: [{ at, input: 0, id, rows }],
      endAt: at,
    })),
  };
  return {
    layout,
    tail,
    stationBatches,
    buildExchange,
    probeExchange,
    inputProgress: inputProgress(events.filter((e) => e.node === "scan")),
    rides,
    stations: stationScan,
    outline,
    lifecycle,
    transfers,
    build,
    operator,
    ready,
    batchSize: branch.batchSize,
    duration,
    stops,
    transfer,
    firstMatch: Math.min(...lookups),
    firstReturn,
    firstHour: events.find((e) => e.node === "count" && e.output)!.at,
    firstStation: Math.min(
      ...tail.events
        .filter((e) => e.node === "result" && e.output)
        .map((e) => e.at),
    ),
  };
}

export type JoinPreview = ReturnType<typeof joinPreview>;

export function joinRideFocus(run: JoinPreview, time: number) {
  const frame = peakFrame(run.rides, time);
  return { frame, snapshot: pipelineSnapshot(run.rides, frame.step) };
}

export function joinPreviewFrame(run: JoinPreview, time: number) {
  const frame = hashJoinFrame(run.operator, time);
  const join = frame.snapshot!;
  const flights = run.transfers.filter((b) => b.at <= time && time < b.until);
  const parts = run.ready.map((ready, p) => {
    const rows = {
      stations: 0,
      scan: 0,
      count: 0,
      trips: 0,
      join: 0,
      "partial-count": 0,
      "hash-count": 0,
      "hash-trips": 0,
      "hash-stations": 0,
      max: 0,
      result: 0,
    };
    const batches = { ...rows };
    for (const b of run.transfers)
      if (b.source === p && b.at <= time) {
        rows[b.from] += b.rows;
        batches[b.from]++;
      }
    const buffered = join.buffered[p].length;
    return {
      rows,
      batches,
      buildRows: join.build[p].reduce((n, b) => n + b.rows.length, 0),
      building: run.build[p].until <= time && time < ready,
      ready: join.buildReady[p],
      matched: buffered + rows.join,
      returned: rows.join,
      buffered,
    };
  });
  const total = (field: "matched" | "buffered" | "returned") =>
    parts.reduce((n, part) => n + part[field], 0);
  return {
    time,
    read: parts.reduce((n, p) => n + p.rows.scan, 0),
    hours: parts.reduce((n, p) => n + p.rows.count, 0),
    results: run.tail.events.flatMap((e) =>
      e.node === "result" && e.at <= time ? (e.output?.values ?? []) : [],
    ),
    join,
    working: frame.working!,
    flights,
    parts,
    matched: total("matched"),
    buffered: total("buffered"),
    returned: total("returned"),
    probeBatches: join.probe.reduce((n, b) => n + b.length, 0),
    joinBatches: parts.reduce((n, part) => n + part.batches.join, 0),
  };
}
