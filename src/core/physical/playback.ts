import { filterResult, type Truth } from "../filter.ts";
import { integer } from "../lessonTrace.ts";
import { BatchAssembler } from "../repartition.ts";
import { executeAggregate } from "./aggregate.ts";
import { executeExchange } from "./exchange.ts";
import { executeJoin, joinReady } from "./join.ts";
import { gatherConsumer, limitConsumer, type Consumer } from "./limit.ts";
import { executeMerge } from "./merge.ts";
import { projectValue } from "./projection.ts";
import { executeSort } from "./sort.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  work,
  workFor,
  type Batch,
  type Filter,
  type PhysicalNode,
  type PhysicalPlan,
  type Project,
  type Row,
  type Scan,
  type Stage,
  type Stream,
  type Update,
} from "./types.ts";

function scan(
  node: PhysicalNode,
  op: Scan,
  target: number,
  available: number[],
  consumer?: Consumer,
): Stream {
  if (op.fetch !== undefined)
    integer(op.fetch, "Fetch", 0, Number.MAX_SAFE_INTEGER);
  const updates: Update[] = [];
  const endAt = available.map((t) => t + work);
  const batches = op.partitions.map((): Batch[] => []);
  function* read(partition: number): Generator<Batch, void, number> {
    const lane = batches[partition];
    let start = available[partition];
    let remaining = op.fetch ?? Infinity;
    for (const [assignment, { rows }] of op.partitions[partition].entries()) {
      if (!remaining) break;
      // MemoryStream applies fetch per partition before BatchSplitStream
      // splits each assignment independently (including an empty batch).
      const count = Math.min(rows.length, remaining);
      remaining -= count;
      for (let offset = 0; offset < Math.max(count, 1); offset += target) {
        const slice = rows.slice(offset, Math.min(offset + target, count));
        const at = start + workFor(slice.length, target);
        const batch = {
          partition,
          id: batchId(node, partition, lane.length),
          rows: slice,
          at,
        };
        lane.push(batch);
        updates.push({
          partition,
          assignment,
          start,
          at,
          phase: offset ? "Split" : "Read",
        });
        endAt[partition] = at + stride;
        const resume = yield batch;
        start = Math.max(at + transfer, resume);
      }
    }
    endAt[partition] = start + work;
  }
  if (consumer?.gather) {
    // One queued head per concurrent sender. Refill only the consumed
    // head; never drain a cancelled sender to discover its future events.
    const readers = batches.map((_, p) => read(p));
    const heads: Batch[] = [];
    function poll(p: number, resume: number) {
      const result = readers[p].next(resume);
      if (!result.done) heads.push(result.value);
    }
    readers.forEach((_, p) => poll(p, available[p]));
    while (heads.length) {
      heads.sort((a, b) => a.at - b.at || a.partition - b.partition);
      const input = heads.shift()!;
      const resume = consumer.consume(input);
      if (resume === undefined) break;
      poll(input.partition, resume);
    }
  } else {
    for (const p of batches.keys()) {
      const reader = read(p);
      let result = reader.next();
      while (!result.done) {
        const resume = consumer
          ? consumer.consume(result.value)
          : result.value.at;
        if (resume === undefined) break;
        result = reader.next(resume);
      }
    }
  }
  return { updates, batches, endAt };
}

// SQL AND: a false term overrides an earlier unknown. Only TRUE passes.
function evaluate(row: Row, filter: Filter): Truth {
  let result: Truth = "TRUE";
  for (const term of filter.predicates) {
    const value = row.cells[term.slot];
    if (value !== null && typeof value !== "number")
      throw new Error("Expected a nullable Int32 predicate input");
    const decision = filterResult(value, term);
    if (decision === "FALSE") return "FALSE";
    if (decision === "UNKNOWN") result = "UNKNOWN";
  }
  return result;
}

function unary(
  node: PhysicalNode,
  op: Filter | Project,
  child: Stage,
  target: number,
): Stream {
  if (op.operator === "FilterExec" && !op.predicates.length)
    throw new Error("Expected a nonempty filter predicate");
  const computes =
    op.operator === "ProjectionExec" &&
    op.slots.some((s) => typeof s !== "number");
  const updates: Update[] = [];
  const endAt: number[] = [];
  let history = 0;
  const batches = child.batches.map((part, partition) => {
    const assembler = new BatchAssembler<Row>(target);
    const lane: Batch[] = [];
    let next = 0,
      matched = 0;
    function emit(rows: Row[], ready: number) {
      const at = Math.max(next, ready);
      lane.push({
        id: batchId(node, partition, lane.length),
        partition,
        at,
        rows,
      });
      next = at + transfer;
    }
    for (const input of part) {
      const start = input.at + transfer;
      if (op.operator === "ProjectionExec") {
        // Only computed expressions do per-row work in DataFusion.
        const at =
          start + (computes ? workFor(input.rows.length, target) : work / 2);
        emit(
          input.rows.map(({ id, cells }) => ({
            id,
            cells: op.slots.map((expr) => projectValue(expr, cells)),
          })),
          at,
        );
        updates.push({ partition, input, start, at, phase: "Project" });
      } else {
        const mask = input.rows.map((r) => evaluate(r, op));
        const { projection } = op;
        const passing = input.rows.filter((_, i) => mask[i] === "TRUE");
        const at = start + workFor(input.rows.length, target, passing.length);
        matched += passing.length;
        const output = projection
          ? passing.map(({ id, cells }) => ({
              id,
              cells: projection.map((i) => cells[i]),
            }))
          : passing;
        assembler.push(output).forEach((rows) => emit(rows, at));
        const buffered = assembler.buffered;
        history += buffered.length;
        if (history > 1_000_000)
          throw new Error("Filter buffer history exceeds playback limit");
        updates.push({
          partition,
          input,
          start,
          at,
          phase: "Filter",
          matched,
          mask,
          buffered,
        });
      }
    }
    const eof = child.endAt[partition] + transfer;
    if (op.operator === "FilterExec")
      for (const rows of assembler.finish()) {
        const at = Math.max(eof, next);
        emit(rows, at);
        updates.push({
          partition,
          start: at,
          at,
          phase: "Flush tail",
          matched,
          buffered: [],
        });
      }
    endAt.push(Math.max(eof, next + work));
    return lane;
  });
  return { updates, batches, endAt };
}

export function supportsPressure({ op }: PhysicalNode) {
  return (
    op.operator === "AggregateExec" &&
    op.mode === "Partial" &&
    op.keys.length > 0 &&
    op.clustering === "None"
  );
}

/** Finite, deterministic teaching schedule. Readiness gates the direct
 * probe stream. An exchange may already have started its independent
 * senders, but cannot deliver a batch before the receiver is available. */
export function preparePhysicalPlan(
  plan: PhysicalPlan,
  pressure: readonly string[] = [],
) {
  const { batchSize } = plan;
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0)
    throw new Error("Invalid batch size");
  const stages: Stage[] = [];
  const pending = new Set(pressure);
  const times = new Set([0]);
  let cells = 0,
    events = 0;
  function visit(
    node: PhysicalNode,
    available = Array<number>(node.partitions).fill(0),
    consumer?: Consumer,
  ): Stage {
    const index = stages.length;
    const { op } = node;
    if (
      consumer &&
      op.operator !== "DataSourceExec" &&
      (consumer.gather || op.operator !== "CoalescePartitionsExec")
    )
      throw new Error(`Unsupported cancellation through ${op.operator}`);
    const pressured = pending.delete(node.id);
    if (pressured && !supportsPressure(node))
      throw new Error(
        "Only unordered, grouped Partial aggregates can simulate pressure",
      );
    const children: Stage[] = [];
    const stage: Stage = {
      node,
      children,
      batches: [],
      updates: [],
      endAt: [],
      pressure: pressured,
    };
    stages.push(stage);
    let stream: Stream;
    switch (op.operator) {
      case "DataSourceExec":
        stream = scan(node, op, batchSize, available, consumer);
        break;
      case "HashJoinExec": {
        const join = { ...node, op };
        const build = visit(node.children[0]);
        const gate = joinReady(join, build).map((t, p) =>
          Math.max(t, available[p]),
        );
        const probe = visit(node.children[1], gate);
        children.push(build, probe);
        stream = executeJoin(join, build, probe, batchSize);
        break;
      }
      case "RepartitionExec": {
        const child = visit(node.children[0]);
        children.push(child);
        stream = executeExchange({ ...node, op }, child, batchSize, available);
        break;
      }
      case "SortExec": {
        const child = visit(node.children[0], available);
        children.push(child);
        stream = executeSort({ ...node, op }, child, batchSize, available);
        break;
      }
      case "SortPreservingMergeExec": {
        const child = visit(
          node.children[0],
          Array(node.children[0].partitions).fill(available[0]),
        );
        children.push(child);
        stream = executeMerge({ ...node, op }, child, batchSize, available);
        break;
      }
      case "CoalescePartitionsExec": {
        const gather = gatherConsumer({ ...node, op }, consumer);
        const bounded = consumer || op.fetch !== undefined;
        const child = visit(
          node.children[0],
          Array(node.children[0].partitions).fill(available[0]),
          bounded ? gather : undefined,
        );
        children.push(child);
        if (!bounded)
          for (const batch of child.batches.flat().sort((a, b) => a.at - b.at))
            gather.consume(batch);
        stream = gather.finish(child);
        break;
      }
      case "LocalLimitExec":
      case "GlobalLimitExec": {
        const limit = limitConsumer({ ...node, op });
        const child = visit(
          node.children[0],
          available,
          op.fetch === null ? undefined : limit,
        );
        children.push(child);
        if (op.fetch === null)
          for (const batch of child.batches[0]) limit.consume(batch);
        stream = limit.finish(child);
        break;
      }
      default: {
        const child = visit(node.children[0], available);
        children.push(child);
        stream =
          op.operator === "AggregateExec"
            ? executeAggregate({ ...node, op }, child, batchSize, pressured)
            : unary(node, op, child, batchSize);
      }
    }
    Object.assign(stage, stream);
    stage.updates.sort((a, b) => a.at - b.at || a.partition - b.partition);
    events += stage.updates.length;
    let count = 0;
    for (const u of stage.updates) times.add(u.start).add(u.at);
    stage.batches.forEach((lane, p) => {
      events += lane.length;
      for (const b of lane) {
        count += b.rows.length;
        cells += b.rows.length * node.schema.length;
        times.add(b.at).add(b.at + transfer);
      }
      times.add(stage.endAt[p]);
    });
    if (count > maxRows || cells > 4_000_000 || events > 100_000)
      throw new Error(
        `Playback budget exceeded at ${op.operator} (node ${index + 1})`,
      );
    return stage;
  }
  const root = visit(plan.root);
  if (pending.size) throw new Error("Unknown Partial aggregate");
  const stops = [...times].sort((a, b) => a - b);
  return { root, batchSize, stages, stops, duration: stops.at(-1)! };
}
export type PhysicalRun = ReturnType<typeof preparePhysicalPlan>;
export function physicalFrame(run: PhysicalRun, time: number) {
  if (!Number.isFinite(time) || time < 0 || time > run.duration)
    throw new Error("Invalid physical playhead");
  const results = run.root.batches.map((part) =>
    part.filter((b) => b.at + transfer <= time),
  );
  const ended = run.root.endAt.map((t) => time >= t);
  return { time, results, ended, done: time >= run.duration };
}
