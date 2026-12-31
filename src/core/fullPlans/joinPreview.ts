import { checkTime } from "../planStream.ts";
import { BatchAssembler } from "../repartition.ts";
import { hourlyCountBranch, type PeakNode } from "./hourlyPeak.ts";
import { schedulePipeline, transfer } from "./peakPlayback.ts";
import { planOutline } from "./planOutline.ts";

// Sorted hourly-peak-join subplan, stopping at the input to MAX. See
// docs/PEAK_HOUR_JOIN.md. This fixture accounts for row counts, not payloads.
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
  const build = buildStarts.map((start, p) => {
    const batch = send(
      "stations",
      p,
      start + 1,
      `stations:P${p}`,
      cuts[p + 1] - cuts[p],
    );
    return batch;
  });
  const ready = build.map((b) => b.until + 1);
  const events = schedulePipeline(branch, ready);
  const buffers = ready.map(() => new BatchAssembler<number>(branch.batchSize));
  const matches: { partition: number; at: number; rows: number }[] = [];
  for (const event of events) {
    const { node, output, partition: p } = event;
    if (node !== "scan" && node !== "count" && node !== "trips")
      throw new Error(`Unexpected probe node ${node}`);
    if (output) send(node, p, event.at, output.id, output.rows);
    if (node !== "trips") continue;

    // Every probe key in this fixture has exactly one local build row.
    // Reject changes to this assumption rather than modeling a general join.
    const done = event.until + 0.625;
    if (output) {
      const keys = output.values.map((row) => row.station);
      if (keys.some((key) => key < cuts[p] || key >= cuts[p + 1]))
        throw new Error("Station outside its build partition");
      if (buffers[p].push(keys).length)
        throw new Error(
          "Expected only end-of-stream tails in the sorted sample",
        );
      matches.push({ partition: p, at: done, rows: keys.length });
    }
    if (event.ended) {
      const [tail] = buffers[p].finish();
      if (tail) send("join", p, done, `join:P${p}`, tail.length);
    }
  }
  const outputs = transfers.filter((b) => b.from === "join");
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
      ...transfers.map((b) => b.at),
      ...matches.map((m) => m.at),
      duration,
    ]),
  ].sort((a, b) => a - b);
  return {
    outline,
    lifecycle,
    transfers,
    build,
    ready,
    matches,
    batchSize: branch.batchSize,
    duration,
    stops,
    transfer,
    firstMatch: matches[0].at,
    firstReturn: outputs[0].at,
  };
}

export type JoinPreview = ReturnType<typeof joinPreview>;

export function joinPreviewFrame(run: JoinPreview, time: number) {
  checkTime(time);
  const flights = run.transfers.filter((b) => b.at <= time && time < b.until);
  const parts = run.ready.map((ready, p) => {
    const rows = { stations: 0, scan: 0, count: 0, trips: 0, join: 0 };
    const batches = { ...rows };
    for (const b of run.transfers)
      if (b.source === p && b.at <= time) {
        rows[b.from] += b.rows;
        batches[b.from]++;
      }
    let matched = 0;
    for (const match of run.matches)
      if (match.partition === p && match.at <= time) matched += match.rows;
    return {
      rows,
      batches,
      building: run.build[p].until <= time && time < ready,
      ready: ready <= time,
      matched,
      returned: rows.join,
      buffered: matched - rows.join,
    };
  });
  const total = (field: "matched" | "buffered" | "returned") =>
    parts.reduce((n, part) => n + part[field], 0);
  return {
    time,
    flights,
    parts,
    matched: total("matched"),
    buffered: total("buffered"),
    returned: total("returned"),
    probeBatches: run.matches.filter((match) => match.at <= time).length,
    joinBatches: parts.reduce((n, part) => n + part.batches.join, 0),
  };
}
