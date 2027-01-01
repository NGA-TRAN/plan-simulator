import { checkOptions, checkStream } from "../planStream.ts";
import { prepareSort } from "../sortPlan.ts";
import { checkKey, ordering, type OrderKey } from "./ordering.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  work,
  workFor,
  type Batch,
  type PhysicalNode,
  type Row,
  type Stage,
  type Stream,
  type Update,
} from "./types.ts";

export type Sort = {
  operator: "SortExec";
  keys: OrderKey[];
  preservePartitioning: boolean;
  inputOrdered: boolean;
  fetch?: number;
};

const validTime = (t: number) => Number.isFinite(t) && t >= 0 && t < 2 ** 45;
const maxBatches = 10_000;

function validate(
  node: PhysicalNode<Sort>,
  child: Stage,
  size: number,
  available: number[],
) {
  const { partitions, op } = node;
  checkOptions(
    op,
    ["operator", "keys", "preservePartitioning", "inputOrdered", "fetch"],
    "sort",
  );
  if (
    node.children.length !== 1 ||
    node.children[0].partitions !== partitions ||
    partitions !== child.node.partitions ||
    partitions < 1 ||
    partitions > 8 ||
    (!op.preservePartitioning && partitions !== 1)
  )
    throw new Error(
      "Sort needs one child with matching partitions (one unless preserving partitioning)",
    );
  if (
    typeof op.preservePartitioning !== "boolean" ||
    typeof op.inputOrdered !== "boolean"
  )
    throw new Error("Expected boolean preservePartitioning and inputOrdered");
  if (!Number.isSafeInteger(size) || size < 1)
    throw new Error("Invalid sort batch size");
  if (
    op.fetch !== undefined &&
    (!Number.isSafeInteger(op.fetch) || op.fetch <= 0)
  )
    throw new Error("Sort fetch must be a positive safe integer");
  const topK = !op.inputOrdered && op.fetch !== undefined;
  if (topK && partitions > 1 && op.keys.length > 1)
    throw new Error("Multi-partition TopK requires a single shared cutoff key");
  if (
    available.length !== partitions ||
    !Array.from(available).every(validTime) ||
    !child.endAt.every(validTime)
  )
    throw new Error("Invalid sort schedule");
  let inputs = 0,
    outputs = 0,
    count = 0,
    history = 0;
  for (const [p, lane] of child.batches.entries()) {
    inputs += lane.length;
    let seen = 0;
    for (const batch of lane) {
      if (batch.partition !== p)
        throw new Error("Sort input partition mismatch");
      seen += batch.rows.length;
      if (topK) history += Math.min(seen, op.fetch!);
    }
    count += seen;
    outputs += op.inputOrdered
      ? lane.length
      : Math.ceil(Math.min(seen, op.fetch ?? seen) / size);
  }
  if (
    inputs > maxBatches ||
    outputs > maxBatches ||
    count > maxRows ||
    history > 1_000_000
  )
    throw new Error(
      "Sort input, output or TopK history exceeds playback budget",
    );
  checkStream(partitions, child);
}

// One dense Int32 rank per distinct tuple, across all lanes. Rank is an
// adapter for the shared model, never an output column or a tie breaker.
function rankKeys(node: PhysicalNode<Sort>, child: Stage) {
  const { keys } = node.op;
  const compare = ordering(keys, node.schema, child.node.schema);
  const rows = child.batches.flat().flatMap((b) => b.rows);
  for (const row of rows) {
    if (row.cells.length !== node.schema.length)
      throw new Error("Invalid sort row width");
    for (const { slot } of keys) checkKey(row, slot, node.schema[slot]);
  }
  const byId = new Map<string, Row>();
  const ranks = new Map<string, number>();
  let rank = 0;
  rows.sort(compare).forEach((row, i) => {
    if (i && compare(rows[i - 1], row)) rank++;
    ranks.set(row.id, rank);
    byId.set(row.id, row);
  });
  return { ranks, original: ({ id }: { id: string }) => byId.get(id)! };
}

export function executeSort(
  node: PhysicalNode<Sort>,
  child: Stage,
  batchSize: number,
  available: number[],
): Stream {
  validate(node, child, batchSize, available);
  const { partitions, op } = node;
  const { preservePartitioning, inputOrdered, fetch } = op;
  const topK = !inputOrdered && fetch !== undefined;
  const { ranks, original } = rankKeys(node, child);
  const reads = child.batches.map((lane, partition) => {
    let next = available[partition];
    return lane.map((input): Update => {
      const start = Math.max(input.at + transfer, next);
      const at = start + workFor(input.rows.length, batchSize);
      next = inputOrdered ? at + transfer : at;
      const phase = inputOrdered ? "Forward" : topK ? "Select TopK" : "Buffer";
      return { partition, input, start, at, phase };
    });
  });
  const eof = reads.map((lane, p) =>
    Math.max(child.endAt[p] + transfer, lane.at(-1)?.at ?? available[p]),
  );

  // The shared cutoff needs a total batch order. Use event ordinals only
  // inside prepareSort; simultaneous commits publish in lane order. Include
  // real EOFs in that order, even when a lane had no batches at all.
  const ends = eof.map((at, partition) => ({ at, partition }));
  const events = [...reads.flat(), ...ends].sort(
    (a, b) => a.at - b.at || a.partition - b.partition,
  );
  const order = new Map(events.map((event, i) => [event, i]));
  const { run } = prepareSort(
    {
      partitions,
      preservePartitioning,
      inputOrdered,
      fetch,
      column: "rank",
      direction: "asc",
    },
    {
      batches: reads.map((lane) =>
        lane.map((u) => ({
          id: u.input!.id,
          at: order.get(u)!,
          rows: u.input!.rows.map(({ id }) => ({
            id,
            cells: { rank: ranks.get(id)! },
          })),
        })),
      ),
      endAt: ends.map((e) => order.get(e)!),
      outputBatchSize: batchSize,
    },
  );
  const updates: Update[] = [];
  const endAt: number[] = [];
  const batches = run!.outputs.map((outputs, partition) => {
    const lane = reads[partition];
    if (inputOrdered) {
      if (outputs.length !== lane.length)
        throw new Error(
          "Ordered sort fetch requires unsupported upstream cancellation",
        );
      const stopped = run!.endAt[partition] !== order.get(ends[partition]);
      const last = lane.at(-1);
      const drained = last ? last.at + stride : available[partition];
      endAt.push(stopped ? drained : Math.max(eof[partition], drained));
      updates.push(...lane);
      return outputs.map(({ rows }, i) => ({
        id: batchId(node, partition, i),
        partition,
        rows: rows.map(original),
        at: lane[i].at,
      }));
    }

    // Full sorts retain the input prefix, not a growing snapshot per read.
    // For bounded TopK, replay only entries alive at each commit.
    const held = run!.held[partition];
    let cursor = 0,
      retained = 0;
    let candidates: typeof held = [];
    for (const read of lane) {
      if (topK) {
        const tick = order.get(read)!;
        const cutoff = run!.published.get(tick);
        if (cutoff) read.publishedCutoff = original(cutoff);
        while (cursor < held.length && held[cursor].at <= tick)
          candidates.push(held[cursor++]);
        candidates = candidates.filter(
          (c) => c.evictedAt === undefined || c.evictedAt > tick,
        );
        candidates.sort((a, b) => ranks.get(a.row.id)! - ranks.get(b.row.id)!);
        read.buffered = candidates.map((c) => original(c.row));
        retained = candidates.length;
      } else retained += read.input!.rows.length;
      read.retained = retained;
      updates.push(read);
    }
    const start = eof[partition];
    const ready = start + (retained ? work : 0);
    updates.push({ partition, start, at: ready, phase: "Sort", retained });
    const result: Batch[] = outputs.map(({ rows }, i) => ({
      id: batchId(node, partition, i),
      partition,
      rows: rows.map(original),
      at: ready + (i + 1) * transfer,
    }));
    endAt.push(result.length ? result.at(-1)!.at + stride : ready);
    return result;
  });
  return { batches, updates, endAt };
}
