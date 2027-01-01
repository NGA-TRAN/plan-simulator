import { checkOptions, checkStream } from "../planStream.ts";
import { checkKey, ordering, type OrderKey } from "./ordering.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  workFor,
  type Batch,
  type PhysicalNode,
  type Row,
  type Stage,
  type Stream,
} from "./types.ts";

export type Merge = {
  operator: "SortPreservingMergeExec";
  keys: OrderKey[];
  fetch?: number;
};

// Local playback limits. Bound clocks so 1/64-unit work increments stay distinct.
const maxBatches = 10_000;
const validTime = (t: number) => Number.isFinite(t) && t >= 0 && t < 2 ** 45;

function checkInput(child: Stage, batchSize: number) {
  const partitions = child.node.partitions;
  if (partitions < 2 || partitions > 8 || child.batches.length !== partitions)
    throw new Error("Merge requires 2–8 input partitions");
  if (!Number.isSafeInteger(batchSize) || batchSize < 1)
    throw new Error("Invalid merge batch size");
  let batches = 0,
    rows = 0;
  for (const [p, lane] of child.batches.entries()) {
    if (!validTime(child.endAt[p])) throw new Error("Invalid merge end time");
    batches += lane.length;
    if (batches > maxBatches)
      throw new Error("Merge input batch budget exceeded");
    for (const batch of lane) {
      if (batch.partition !== p)
        throw new Error("Merge input partition mismatch");
      rows += batch.rows.length;
      if (rows > maxRows || rows > batchSize * maxBatches)
        throw new Error("Merge row or output batch budget exceeded");
    }
  }
  checkStream(partitions, child);
}

/** Finite, eager teaching schedule. A round ends at a refill or a full
 * output, not on each change of winner. See docs/PHYSICAL_MERGE.md. */
export function executeMerge(
  node: PhysicalNode<Merge>,
  child: Stage,
  batchSize: number,
  available: number[],
): Stream {
  if (node.partitions !== 1 || node.children.length !== 1)
    throw new Error("Merge requires one child and one output partition");
  if (available.length !== 1 || !validTime(available[0]))
    throw new Error("Invalid merge output schedule");
  checkInput(child, batchSize);
  checkOptions(node.op, ["operator", "keys", "fetch"], "merge");
  const { fetch } = node.op;
  // With one blocking TopK batch per lane all required input has arrived
  // before the first pick. Other fetch shapes require upstream cancellation.
  if (
    fetch !== undefined &&
    (!Number.isSafeInteger(fetch) ||
      fetch <= 0 ||
      child.node.op.operator !== "SortExec" ||
      child.node.op.inputOrdered ||
      child.node.op.fetch !== fetch ||
      child.batches.some((lane) => lane.length > 1))
  )
    throw new Error(
      "Merge fetch requires a matching blocking TopK with at most one output batch per partition",
    );
  const compare = ordering(node.op.keys, node.schema, child.node.schema);
  const lanes = child.batches.map((inputs, p) => {
    let previous: Row | undefined;
    for (const { rows } of inputs) {
      for (const row of rows) {
        if (row.cells.length !== node.schema.length)
          throw new Error("Invalid merge row width");
        for (const { slot } of node.op.keys)
          checkKey(row, slot, node.schema[slot]);
        if (previous && compare(previous, row) > 0)
          throw new Error(`Expected ordered merge input in P${p}`);
        previous = row;
      }
    }
    const batches = inputs.filter((b) => b.rows.length);
    return { p, batches, index: 0, offset: 0, picked: 0, ties: 0 };
  });
  const output: Batch[] = [];
  const stream: Stream = { batches: [output], updates: [], endAt: [] };
  let builder: Row[] = [];
  let ready = available[0];
  let remaining = fetch ?? Infinity;
  function emit(at: number) {
    output.push({
      id: batchId(node, 0, output.length),
      partition: 0,
      rows: builder,
      at,
    });
    builder = [];
    ready = at + transfer;
  }

  while (remaining && lanes.some((lane) => lane.index < lane.batches.length)) {
    const start = Math.max(
      ready,
      ...lanes.map(
        ({ p, batches, index }) =>
          (batches[index]?.at ?? child.endAt[p]) + transfer,
      ),
    );
    const before = builder.length;
    const winners = new Set<string>();
    while (builder.length < batchSize) {
      // Match the shared lesson's representative tie rule: fewer picks
      // within this tuple, then lower lane index. Not a native tie guarantee.
      let winner = -1;
      let best: Row | undefined;
      for (const { p, batches, index, offset, ties } of lanes) {
        const head = batches[index]?.rows[offset];
        if (!head) continue;
        const cmp = best ? compare(head, best) : -1;
        if (cmp < 0 || (cmp === 0 && ties < lanes[winner].ties)) {
          best = head;
          winner = p;
        }
      }
      if (!best) throw new Error("Expected a merge head");
      const lane = lanes[winner];
      winners.add(`P${winner}`);
      builder.push(best);
      remaining--;
      lane.picked++;
      const refill = ++lane.offset === lane.batches[lane.index].rows.length;
      if (refill) {
        lane.index++;
        lane.offset = 0;
      }
      const next = lane.batches[lane.index]?.rows[lane.offset];
      lane.ties = next && compare(next, best) === 0 ? lane.ties + 1 : 0;
      if (refill || !remaining) break;
    }
    ready = start + workFor(builder.length - before, batchSize);
    stream.updates.push({
      partition: 0,
      start,
      at: ready,
      phase: `Merge ${[...winners].join(", ")}`,
      mergePositions: lanes.map((lane) => lane.picked),
    });
    if (builder.length === batchSize || !remaining) emit(ready);
  }
  const eof = remaining
    ? Math.max(ready, Math.max(...child.endAt) + transfer)
    : ready;
  if (builder.length) emit(eof);
  stream.endAt.push(
    output.length ? Math.max(eof, output.at(-1)!.at + stride) : eof,
  );
  return stream;
}
