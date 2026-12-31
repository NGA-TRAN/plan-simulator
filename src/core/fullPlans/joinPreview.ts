import { checkTime, type PlanBatch } from "../planStream.ts";
import { hashJoinFrame, prepareHashJoin } from "../hashJoinPlan.ts";
import {
  hourlyCountBranch,
  peakScanPlayback,
  pipelineSnapshot,
  type PeakNode,
} from "./hourlyPeak.ts";
import { peakFrame, schedulePipeline, transfer } from "./peakPlayback.ts";
import { planOutline } from "./planOutline.ts";

// Sorted hourly-peak-join subplan, stopping at the input to MAX. See
// docs/PEAK_HOUR_JOIN.md. Bike share v1 has exactly one Dock per station ID.
const stations = { id: "stations", op: "DataSourceExec", input: null } as const;
const join = {
  id: "join",
  op: "HashJoinExec",
  input: { build: "stations", probe: "trips" },
} as const;

type ProbeNode = Extract<PeakNode, { id: "scan" | "count" | "trips" }>;
export type BranchId = ProbeNode["id"] | "stations" | "join";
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
 * ready. Staggered build starts are a teaching schedule, not observations. */
export function joinPreview(buildStarts = [0, 0.25, 0.5, 0.75]) {
  const branch = hourlyCountBranch("ranges");
  const cuts = [1, ...branch.data.cuts!, 25];
  if (buildStarts.length !== branch.scan.length)
    throw new Error("Expected one build start per partition");
  buildStarts.forEach(checkTime);
  const probe = branch.nodes.map((node): ProbeNode => {
    if (node.id === "scan" || node.id === "count" || node.id === "trips")
      return node;
    throw new Error(`Unexpected sorted probe node ${node.id}`);
  });
  const outline = planOutline([...probe, stations, join], "join");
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

  // One station batch, then local build EOF and index construction.
  const build = buildStarts.map((start, p) =>
    send("stations", p, start + 1, `stations:P${p}`, cuts[p + 1] - cuts[p]),
  );
  const ready = build.map((b) => b.until + 1);
  const events = schedulePipeline(branch, ready);
  const batches = ready.map((): PlanBatch[] => []);
  const endAt: number[] = [];
  let rowId = 0;
  for (const event of events) {
    const { node, output, partition: p } = event;
    if (node !== "scan" && node !== "count" && node !== "trips")
      throw new Error(`Unexpected probe node ${node}`);
    if (output) send(node, p, event.at, output.id, output.rows);
    if (node !== "trips") continue;

    // Transfer ends when lookup starts. The Basic HashJoin model commits
    // the lookup on this clock and decides when each partition returns.
    const done = event.until + 0.625;
    if (output)
      batches[p].push({
        id: output.id,
        start: event.until,
        at: done,
        rows: output.values.map(({ station, trips }) => ({
          id: `R${++rowId}`,
          cells: { station_id: station, trips },
        })),
      });
    if (event.ended) endAt[p] = done;
  }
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
        batches: build.map((b, p) => [
          {
            id: b.id,
            at: b.until,
            rows: Array.from({ length: b.rows }, (_, i) => {
              const id = cuts[p] + i;
              return { id: `S${id}`, cells: { id, name: `Dock ${id}` } };
            }),
          },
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
  const outputs = operator.run.parts
    .flatMap(({ outputs }, p) =>
      outputs.map((b) => send("join", p, b.at, `join:${b.id}`, b.rows.length)),
    )
    .sort((a, b) => a.at - b.at);
  const lookups = batches.flat().map((b) => b.at);
  const duration = Math.max(...outputs.map((b) => b.until));
  const lifecycle = new Map(
    outline.map(({ node: { id } }) => {
      const outgoing = transfers.filter((b) => b.from === id);
      const incoming = transfers.filter((b) => b.to === id);
      const start = incoming.length
        ? Math.min(...incoming.map((b) => b.until))
        : Math.min(...outgoing.map((b) => b.at)) - 1;
      const end = Math.max(
        ...outgoing.map((b) => b.until),
        ...events.filter((e) => e.node === id).map((e) => e.at),
      );
      return [id, { start, end }] as const;
    }),
  );
  const stops = [
    ...new Set([
      0,
      ...ready,
      ...events.map((e) => e.at),
      ...transfers.map((b) => b.at),
      ...lookups,
      duration,
    ]),
  ].sort((a, b) => a - b);
  // A scan EOF or group update need not return a batch. Give these the
  // same plan step in focus and overview, including staggered starts.
  const steps = new Map(stops.map((at, step) => [at, step]));
  for (const event of events) event.step = steps.get(event.at)!;
  const rides = {
    ...branch,
    events,
    times: stops,
    transfer,
    scanPlayback: peakScanPlayback(branch, events),
  };
  const stationScan = {
    plan: {
      partitions: build.length,
      partitionSizes: build.map(() => 1),
      ordering: { scope: "partition" as const, ascending: ["id"] },
      batches: build.map(({ id, rows }, partition) => [
        { id, rows, lineage: { partition, batchId: id } },
      ]),
    },
    schedule: build.map(({ at, id, rows }) => ({
      readAt: [at],
      returns: [{ at, input: 0, id, rows }],
      endAt: at,
    })),
  };
  return {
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
    firstReturn: outputs[0].at,
  };
}

export type JoinPreview = ReturnType<typeof joinPreview>;

export function joinRideFocus(run: JoinPreview, time: number) {
  const frame = peakFrame(run.rides, time);
  return { frame, snapshot: pipelineSnapshot(run.rides, frame.step) };
}

export function joinPreviewFrame(run: JoinPreview, time: number) {
  const join = hashJoinFrame(run.operator, time).snapshot!;
  const flights = run.transfers.filter((b) => b.at <= time && time < b.until);
  const parts = run.ready.map((ready, p) => {
    const rows = { stations: 0, scan: 0, count: 0, trips: 0, join: 0 };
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
    join,
    flights,
    parts,
    matched: total("matched"),
    buffered: total("buffered"),
    returned: total("returned"),
    probeBatches: join.probe.reduce((n, b) => n + b.length, 0),
    joinBatches: parts.reduce((n, part) => n + part.batches.join, 0),
  };
}
