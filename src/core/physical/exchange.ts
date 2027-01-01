import {
  BatchAssembler,
  BatchRouter,
  type Row as RouterRow,
} from "../repartition.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  work,
  workFor,
  type Batch,
  type Exchange,
  type PhysicalNode,
  type Row,
  type Stage,
  type Stream,
  type Update,
} from "./types.ts";

// Teaching trace budgets, not DataFusion settings or channel capacities.
const maxBatches = 8192;
const maxBatchRows = 8192;
const maxSnapshotRows = 1_000_000;

function checkSchedule(child: Stage, outputs: number, availableAt: number[]) {
  const inputs = child.batches.length;
  if (
    inputs < 1 ||
    inputs > 8 ||
    inputs !== child.node.partitions ||
    !Number.isInteger(outputs) ||
    outputs < 1 ||
    outputs > 8
  )
    throw new Error("Exchange requires 1–8 input and output partitions");
  const validTime = (t: number) => Number.isFinite(t) && t >= 0 && t < 2 ** 50;
  if (
    availableAt.length !== outputs ||
    !Array.from(availableAt).every(validTime)
  )
    throw new Error("Invalid exchange output schedule");
  if (
    child.endAt.length !== inputs ||
    !Array.from(child.endAt).every(validTime)
  )
    throw new Error("Invalid exchange sender end schedule");
  let batches = 0;
  let rows = 0;
  for (const [p, lane] of child.batches.entries()) {
    batches += lane.length;
    if (batches > maxBatches)
      throw new Error("Too many exchange input batches");
    let previous = 0;
    for (const batch of lane) {
      if (
        batch.partition !== p ||
        !validTime(batch.at) ||
        batch.at < previous ||
        batch.at + work > child.endAt[p]
      )
        throw new Error("Invalid exchange input schedule or end time");
      previous = batch.at;
      rows += batch.rows.length;
      if (batch.rows.length > maxBatchRows || rows > maxRows)
        throw new Error("Exchange input row budget exceeded");
    }
  }
}

/** Illustrative, stable across join sides. Only the ordered types and values
 * participate; names, nullability, positions and first-seen order do not. */
function exchangeRouter(node: PhysicalNode<Exchange>, child: Stage) {
  const { mode, keys } = node.op;
  const outputs = node.partitions;
  const hash = mode === "Hash";
  if (!hash && mode !== "RoundRobinBatch")
    throw new Error("Unsupported exchange mode");
  if (
    (hash ? keys.length === 0 : keys.length !== 0) ||
    keys.length > 16 ||
    Array.from(keys).some((k) => !Number.isInteger(k) || !child.node.schema[k])
  )
    throw new Error("Invalid exchange keys");

  // Feed the lesson router a small fixed map of bucket labels. No key dictionary
  // proportional to the number or width of distinct values is retained.
  const destinations = new Map<string, number>();
  for (let p = 0; p < outputs; p++) destinations.set(String(p), p);
  const router = new BatchRouter(
    hash ? "hash" : "round-robin",
    child.batches.length,
    outputs,
    hash ? destinations : undefined,
  );
  let keyUnits = 0;
  function bucket(row: Row) {
    const tuple = keys.map((k) => {
      const value = row.cells[k];
      const type = child.node.schema[k].type;
      if (
        value === undefined ||
        type.length > 128 ||
        (typeof value === "string" && value.length > 4096)
      )
        throw new Error("Missing or excessive exchange key");
      return [type, value === null ? null : String(value)];
    });
    const text = JSON.stringify(tuple);
    keyUnits += text.length;
    if (keyUnits > 16_000_000) throw new Error("Exchange key budget exceeded");
    let h = 2166136261;
    for (let i = 0; i < text.length; i++)
      h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return String(((h ^ (h >>> 16)) >>> 0) % outputs);
  }

  return (input: Batch, index: number, at: number) => {
    const originals = new Map<RouterRow, Row>();
    for (const row of input.rows)
      originals.set(
        { id: row.id, batchId: input.id, key: hash ? bucket(row) : "" },
        row,
      );
    return router
      .route({
        id: input.id,
        input: input.partition,
        index,
        readyAt: at,
        rows: Array.from(originals.keys()),
      })
      .map(({ output, rows }) => ({
        to: output,
        rows: rows.map((row) => originals.get(row)!),
      }));
  };
}

/** Bounded, unordered, no-spill full drain. See docs/PHYSICAL_EXCHANGE.md. */
export function executeExchange(
  node: PhysicalNode<Exchange>,
  child: Stage,
  batchSize: number,
  availableAt: number[],
): Stream {
  checkSchedule(child, node.partitions, availableAt);
  if (batchSize > maxBatchRows)
    throw new Error("Exchange batch target too large");
  const route = exchangeRouter(node, child);
  const assemblers = availableAt.map(() => new BatchAssembler<Row>(batchSize));
  const batches: Batch[][] = availableAt.map(() => []);
  const next = availableAt.slice();
  const updates: Update[] = [];
  let snapshotRows = 0;
  let outputCount = 0;

  function publish(
    partition: number,
    at: number,
    completed: Row[][],
    phase: string,
  ) {
    const buffered = assemblers[partition].buffered;
    snapshotRows += buffered.length;
    if (snapshotRows > maxSnapshotRows)
      throw new Error("Exchange snapshot budget exceeded");
    updates.push({ partition, start: at, at, buffered, phase });
    const lane = batches[partition];
    for (const rows of completed) {
      if (++outputCount > maxBatches)
        throw new Error("Too many exchange output batches");
      const departure = Math.max(at, next[partition]);
      lane.push({
        id: batchId(node, partition, lane.length),
        partition,
        rows,
        at: departure,
      });
      next[partition] = departure + stride;
    }
  }

  // A small piece can complete before another sender's larger batch.
  // Preserve order within each sender and assemble in commit order.
  const inputs = child.batches
    .flatMap((lane) => {
      let previous = 0;
      return lane.map((input, index) => {
        const start = input.at + transfer;
        const at = Math.max(
          previous,
          start + workFor(input.rows.length, batchSize),
        );
        previous = at;
        return { input, index, start, at };
      });
    })
    .sort((a, b) => a.at - b.at);
  for (const { input, index, start, at } of inputs) {
    const { partition } = input;
    const routes = route(input, index, at);
    updates.push({ partition, start, at, input, routes, phase: "Route" });
    for (const { to, rows } of routes)
      publish(to, at, assemblers[to].push(rows), "Assemble");
  }
  const closed = Math.max(...child.endAt) + transfer;
  assemblers.forEach((assembler, p) => {
    const tail = assembler.finish();
    if (tail.length) publish(p, closed, tail, "Flush tail");
  });
  return { batches, updates, endAt: next.map((t) => Math.max(t, closed)) };
}
