import { prepareHashJoin } from "../hashJoinPlan.ts";
import { choice } from "../lessonTrace.ts";
import type { PlanRow } from "../planStream.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  work,
  workFor,
  type Join,
  type PhysicalNode,
  type Row,
  type Stage,
  type Stream,
  type Update,
  type Value,
} from "./types.ts";

export function joinReady(node: PhysicalNode<Join>, build: Stage): number[] {
  choice(node.op.mode, ["CollectLeft", "Partitioned"], "join mode");
  choice(node.op.type, ["Inner", "Left"], "join type");
  const shared = node.op.mode === "CollectLeft";
  if (
    build.endAt.length !== build.node.partitions ||
    build.endAt.length !== (shared ? 1 : node.partitions)
  )
    throw new Error("HashJoinExec build partition count mismatch");
  return Array.from(
    { length: node.partitions },
    (_, p) => build.endAt[shared ? 0 : p] + transfer + work,
  );
}

// Bound pair expansion *before* prepareHashJoin materializes lookup IDs and rows.
// Equal non-null keys must be colocated (checked by the shared operator), so
// global frequencies suffice for both layouts, including shared Left visits.
function checkFanout(op: Join, build: Stage, probe: Stage) {
  const counts = new Map<Value, number>();
  let unmatched = 0;
  for (const batch of build.batches.flat())
    for (const row of batch.rows) {
      const key = row.cells[op.buildKey];
      if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
      unmatched++;
    }
  const seen = new Set<Value>();
  let pairs = 0;
  for (const batch of probe.batches.flat())
    for (const row of batch.rows) {
      const key = row.cells[op.probeKey];
      const matches = counts.get(key) ?? 0;
      pairs += matches;
      if (!seen.has(key)) unmatched -= matches;
      seen.add(key);
    }
  const rows = pairs + (op.type === "Left" ? unmatched : 0);
  if (rows > maxRows || rows * op.projection.length > 2_000_000)
    throw new Error("HashJoinExec output exceeds row or cell limit");
}

// Supply only the equality key. The shared operator preserves pair identity
// and ordered source IDs even with an empty projection. Dereference payloads
// by source ID so repeated names/slots and exact Int64s never need coercion.
function edge(stage: Stage, slot: number) {
  const rows = new Map<string, Row>();
  const batches = stage.batches.map((lane, p) =>
    lane.map(({ id, at, partition, rows: input }) => {
      if (partition !== p)
        throw new Error("HashJoinExec input partition mismatch");
      const keys = input.map((row) => {
        const key = row.cells[slot];
        if (
          row.cells.length !== stage.node.schema.length ||
          (key !== null && typeof key !== "string" && typeof key !== "number")
        )
          throw new Error("Invalid HashJoinExec input row");
        rows.set(row.id, row);
        return { id: row.id, cells: { key } };
      });
      return { id, at, rows: keys };
    }),
  );
  return { rows, stream: { batches, endAt: stage.endAt } };
}

export function executeJoin(
  node: PhysicalNode<Join>,
  build: Stage,
  probe: Stage,
  batchSize: number,
): Stream {
  const { op, partitions } = node;
  const readyAt = joinReady(node, build);
  if (probe.node.partitions !== partitions)
    throw new Error("HashJoinExec probe partition count mismatch");
  const keyType = build.node.schema[op.buildKey]?.type;
  if (
    (keyType !== "Int32" && keyType !== "Utf8") ||
    keyType !== probe.node.schema[op.probeKey]?.type
  )
    throw new Error("HashJoinExec requires matching Int32 or Utf8 keys");
  const width = build.node.schema.length;
  if (
    op.projection.some(
      (i) =>
        !Number.isInteger(i) || i < 0 || i >= width + probe.node.schema.length,
    )
  )
    throw new Error("Invalid HashJoinExec projection slot");
  checkFanout(op, build, probe);
  const left = edge(build, op.buildKey);
  const right = edge(probe, op.probeKey);
  function project({ id, lineage }: PlanRow): Row {
    const [l, r] = lineage!;
    const a = left.rows.get(l)!;
    const b = right.rows.get(r);
    return {
      id,
      cells: op.projection.map((i) =>
        i < width ? a.cells[i] : (b?.cells[i - width] ?? null),
      ),
    };
  }

  const key = { key: "key", columns: ["key"] };
  const { run } = prepareHashJoin(
    {
      partitions,
      mode: op.mode === "CollectLeft" ? "collect-left" : "partitioned",
      type: op.type === "Inner" ? "inner" : "left",
      nullsEqual: false,
      keyType: keyType === "Int32" ? "int32" : "utf8",
      build: key,
      probe: key,
      projection: [],
    },
    {
      build: left.stream,
      probe: right.stream,
      buildReadyAt: op.mode === "CollectLeft" ? [readyAt[0]] : readyAt,
      outputBatchSize: batchSize,
    },
  );
  // A fully scheduled child cannot represent cancellation of an unpolled
  // probe, especially when the exchange below it serves other consumers.
  if (run!.parts.some((part) => part.skip))
    throw new Error(
      "HashJoinExec skipped probe requires unsupported cancellation",
    );

  const updates: Update[] = [];
  build.batches.forEach((lane, partition) => {
    for (const input of lane)
      updates.push({
        side: "build",
        phase: "Collect build",
        partition,
        input,
        start: input.at + transfer,
        at: input.at + transfer + workFor(input.rows.length, batchSize),
      });
    updates.push({
      side: "build",
      phase: "Build index",
      partition,
      start: build.endAt[partition] + transfer,
      at: readyAt[partition],
    });
  });

  const endAt: number[] = [];
  const batches = run!.parts.map((part, partition) => {
    // The shared model uses departure times. Commit each lookup and EOF
    // after transfer + work, serializing multiple returns on the same edge.
    const commits = new Map<number, number>();
    const probes = probe.batches[partition].map((input, i) => {
      const lookups = part.lookups[i].matches;
      const pairs = lookups.reduce((n, m) => n + m.buildIds.length, 0);
      const at =
        input.at +
        transfer +
        workFor(Math.max(input.rows.length, pairs), batchSize);
      commits.set(input.at, at);
      return { input, at, pairs, lookups };
    });
    const eof = part.endAt + stride;
    commits.set(part.endAt, eof);
    let next = 0;
    const assembledAt: number[] = [];
    const output = part.outputs.map((batch, i) => {
      const commit = commits.get(batch.at);
      if (commit === undefined)
        throw new Error("Join output without a probe or EOF");
      assembledAt.push(commit);
      const at = Math.max(commit, next);
      next = at + stride;
      return {
        id: batchId(node, partition, i),
        partition,
        at,
        rows: batch.rows.map(project),
      };
    });
    const rows = output.flatMap((b) => b.rows);
    endAt.push(Math.max(eof, next));
    let matched = 0;
    let returned = 0;
    let cursor = 0;
    let assembled = 0;
    let completed = 0;
    function record(
      at: number,
      phase: string,
      probe?: (typeof probes)[number],
    ) {
      const input = probe?.input;
      // A single probe can produce several complete batches. Their assembly
      // time comes from the shared model, not the serialized departure clock.
      while (assembledAt[completed] <= at)
        assembled += output[completed++].rows.length;
      if (output[cursor]?.at === at) returned += output[cursor++].rows.length;
      // Store immutable bounds, not a quadratic sequence of buffer copies.
      const first = returned;
      const split = assembled;
      const last = at < eof ? matched : rows.length;
      updates.push({
        partition,
        side: "probe",
        phase,
        input,
        lookups: probe?.lookups,
        start: input ? input.at + transfer : at - work,
        at,
        matched,
        get readyRows() {
          return rows.slice(first, split);
        },
        get buffered() {
          return rows.slice(split, last);
        },
      });
    }
    function drainBefore(at: number) {
      while (output[cursor]?.at < at) record(output[cursor].at, "Return batch");
    }
    probes.forEach((probe) => {
      drainBefore(probe.at);
      matched += probe.pairs;
      record(probe.at, "Probe", probe);
    });
    drainBefore(eof);
    record(eof, "Finish probe");
    drainBefore(Infinity);
    return output;
  });
  updates.sort((a, b) => a.at - b.at || a.partition - b.partition);
  return { batches, updates, endAt, readyAt };
}
