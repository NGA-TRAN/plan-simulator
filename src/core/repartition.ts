/** Finite, in-memory teaching profile; DataFusion 55.2.0 and 56.0.0.
 * See docs/operators/REPARTITION_EXEC.md for source pins and assumptions.
 * Standalone timing, tie order and hash buckets are illustrative.
 */
export type RepartitionMode = "round-robin" | "hash";
export type Row = {
  id: string;
  key: string;
  batchId: string;
  lineage?: readonly string[];
};
export type InputBatch = {
  id: string;
  input: number;
  index: number;
  readyAt: number;
  rows: Row[];
};
export type RepartitionInput = {
  inputs: number;
  outputs: number;
  batchesPerInput: number;
  rowsPerBatch: number;
  distribution: "even" | "mostly-a";
};
export const DEFAULT_REPARTITION: RepartitionInput = {
  inputs: 1,
  outputs: 3,
  batchesPerInput: 6,
  rowsPerBatch: 6,
  distribution: "even",
};
export const OUTPUT_BATCH_TARGET = 6;
export const INPUT_INTERVAL = 2;

function positive(value: number, label: string, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new Error(`${label} must be a whole number from 1 to ${max}.`);
}
function validate(input: RepartitionInput) {
  positive(input.inputs, "Input partitions", 8);
  positive(input.outputs, "Output partitions", 8);
  positive(input.batchesPerInput, "Batches per input", 12);
  positive(input.rowsPerBatch, "Rows per batch", 12);
  if (!["even", "mostly-a"].includes(input.distribution))
    throw new Error("Unsupported key distribution");
}

export function createRepartitionInputs(
  input: RepartitionInput,
): InputBatch[][] {
  validate(input);
  // Deliberate, inspectable key fixtures; hot pattern has 6 A, 1 B, 1 C.
  const hot = "AAABAAAC";
  return Array.from({ length: input.inputs }, (_, i) =>
    Array.from({ length: input.batchesPerInput }, (_, b) => {
      const id = `I${i}·B${b + 1}`;
      return {
        id,
        input: i,
        index: b,
        readyAt: (b + 1) * INPUT_INTERVAL,
        rows: Array.from({ length: input.rowsPerBatch }, (_, r) => {
          const global = (b * input.inputs + i) * input.rowsPerBatch + r;
          return {
            id: `${id}·R${r + 1}`,
            batchId: id,
            key:
              input.distribution === "even"
                ? "ABC"[(b * input.rowsPerBatch + r + i) % 3]
                : hot[global % hot.length],
          };
        }),
      };
    }),
  );
}

export class BatchRouter {
  private mode: RepartitionMode;
  private outputs: number;
  private cursors: number[];
  private destinations?: ReadonlyMap<string, number>;
  constructor(
    mode: RepartitionMode,
    inputs: number,
    outputs: number,
    destinations?: ReadonlyMap<string, number>,
  ) {
    positive(inputs, "Inputs");
    positive(outputs, "Outputs");
    if (mode !== "hash" && mode !== "round-robin")
      throw new Error(`Unsupported repartition mode: ${mode}`);
    if (destinations) {
      if (mode !== "hash")
        throw new Error("Round-robin does not use hash destinations");
      for (const [key, output] of destinations) {
        if (!Number.isInteger(output) || output < 0 || output >= outputs)
          throw new Error(`Invalid hash destination for key ${key}`);
      }
      this.destinations = new Map(destinations);
    }
    this.mode = mode;
    this.outputs = outputs;
    this.cursors = Array.from({ length: inputs }, (_, i) =>
      Math.floor((i * outputs) / inputs),
    );
  }
  route(batch: InputBatch): { output: number; rows: Row[] }[] {
    if (
      !Number.isInteger(batch.input) ||
      this.cursors[batch.input] === undefined
    )
      throw new Error(`Unknown input ${batch.input}`);
    // Native input task skips empty batches before advancing the partitioner.
    if (!batch.rows.length) return [];
    if (this.mode === "round-robin") {
      const output = this.cursors[batch.input];
      this.cursors[batch.input] = (output + 1) % this.outputs;
      return [{ output, rows: batch.rows.slice() }];
    }
    const groups = Array.from({ length: this.outputs }, () => [] as Row[]);
    for (const row of batch.rows) {
      if (this.destinations) {
        const output = this.destinations.get(row.key);
        if (output === undefined)
          throw new Error(`Missing hash destination for key ${row.key}`);
        groups[output].push(row);
      } else {
        // Teaching buckets for A–I, NOT DataFusion's type-specific hash IDs.
        if (!/^[A-I]$/.test(row.key))
          throw new Error(`Unsupported teaching key: ${row.key}`);
        groups[(row.key.charCodeAt(0) - 65) % this.outputs].push(row);
      }
    }
    return groups.flatMap((rows, output) =>
      rows.length ? [{ output, rows }] : [],
    );
  }
}

/** Scalar row behavior of LimitedBatchCoalescer + Arrow 59.2, no fetch. */
export class BatchAssembler<T = Row> {
  readonly target: number;
  private buffer: T[] = [];
  constructor(target: number) {
    positive(target, "Output batch target");
    this.target = target;
  }
  get buffered(): T[] {
    return this.buffer.slice();
  }
  push(rows: T[]): T[][] {
    if (!rows.length) return [];
    const threshold = Math.floor(this.target / 2);
    if (
      rows.length > threshold &&
      (!this.buffer.length || this.buffer.length > threshold)
    ) {
      return [...this.finish(), rows.slice()];
    }
    this.buffer.push(...rows);
    const result: T[][] = [];
    while (this.buffer.length >= this.target)
      result.push(this.buffer.splice(0, this.target));
    return result;
  }
  finish(): T[][] {
    const rows = this.buffer;
    this.buffer = [];
    return rows.length ? [rows] : [];
  }
}

/** Scalar sorted merge for the connected lesson, not a global collect/sort.
 * Only arrived rows are available. Every live input needs a head before the
 * next minimum can be selected. Full batches and an EOF tail are emitted;
 * unlike the ordinary coalescer there is no half-target bypass.
 * Source: physical-plan/src/sorts/merge.rs at the aggregate audit pin.
 */
class OrderedBatchMerger {
  readonly queues: Row[][];
  readonly ended: boolean[];
  readonly target: number;
  buffered: Row[] = [];
  constructor(inputs: number, target: number) {
    this.target = target;
    this.queues = Array.from({ length: inputs }, () => []);
    this.ended = Array(inputs).fill(false);
  }
  get waitingFor() {
    return this.queues.flatMap((queue, input) =>
      !queue.length && !this.ended[input] ? [input] : [],
    );
  }
  drain(): Row[][] {
    const batches: Row[][] = [];
    while (!this.waitingFor.length) {
      let winner = -1;
      this.queues.forEach((queue, input) => {
        if (
          queue.length &&
          (winner < 0 || queue[0].key < this.queues[winner][0].key)
        )
          winner = input;
      });
      if (winner < 0) break;
      this.buffered.push(this.queues[winner].shift()!);
      if (this.buffered.length === this.target)
        batches.push(this.buffered.splice(0));
    }
    if (
      this.ended.every(Boolean) &&
      !this.queues.some((q) => q.length) &&
      this.buffered.length
    )
      batches.push(this.buffered.splice(0));
    return batches;
  }
  clear() {
    this.queues.forEach((q) => q.splice(0));
    this.buffered = [];
  }
}

/** Shared normal-mode gate: open if any live receiver's queue is empty.
 * This is not a fixed capacity per output. The lesson has eager consumers.
 */
export class DistributionChannels<T> {
  private queues: (T[] | null)[];
  private finished = false;
  constructor(count: number) {
    positive(count, "Outputs");
    this.queues = Array.from({ length: count }, () => []);
  }
  private queue(output: number) {
    const queue = this.queues[output];
    if (!queue) throw new Error(`Output ${output} is closed or unavailable`);
    return queue;
  }
  send(output: number, value: T): boolean {
    const queue = this.queue(output);
    if (this.finished) throw new Error("Cannot send after all inputs ended");
    if (!this.queues.some((q) => q !== null && q.length === 0)) return false;
    queue.push(value);
    return true;
  }
  poll(
    output: number,
  ): { kind: "ready"; value: T } | { kind: "pending" | "end" } {
    const queue = this.queue(output);
    if (queue.length) return { kind: "ready", value: queue.shift()! };
    return { kind: this.finished ? "end" : "pending" };
  }
  close(output: number) {
    this.queue(output);
    this.queues[output] = null;
  }
  finish() {
    this.finished = true;
  }
}

export type RepartitionEventKind =
  | "poll"
  | "pending"
  | "input"
  | "route"
  | "buffer"
  | "merge-queue"
  | "merge-wait"
  | "enqueue"
  | "wake"
  | "output"
  | "input-end"
  | "output-end"
  | "cancelled"
  | "error";
export type RepartitionEvent = {
  sequence: number;
  at: number;
  kind: RepartitionEventKind;
  input?: number;
  output?: number;
  batchId?: string;
  rows?: Row[];
  message?: string;
  waitingFor?: number[];
};
type Scheduled = { at: number; input: number; batch?: InputBatch };
export type RepartitionRun = {
  mode: RepartitionMode;
  events: RepartitionEvent[];
  duration: number;
  outputCount: number;
  preserveOrder?: boolean;
};

/** Deterministic eager-consumer schedule. No threads, timers, React or DOM. */
export class RepartitionMachine {
  readonly events: RepartitionEvent[] = [];
  status: "idle" | "running" | "complete" | "cancelled" | "failed" = "idle";
  private router: BatchRouter;
  private assemblers: BatchAssembler[];
  private mergers: OrderedBatchMerger[] | null;
  private channels: DistributionChannels<{ id: string; rows: Row[] }>;
  private scheduled: Scheduled[];
  private current = 0;
  private remaining: number;
  private now = 0;
  private batchCounts: number[];
  constructor(
    inputs: InputBatch[][],
    mode: RepartitionMode,
    outputs: number,
    target: number,
    inputEnds?: number[],
    preserveOrder = false,
    destinations?: ReadonlyMap<string, number>,
  ) {
    if (preserveOrder && mode !== "hash")
      throw new Error("Ordered teaching exchange supports hash only");
    this.router = new BatchRouter(mode, inputs.length, outputs, destinations);
    this.assemblers = Array.from(
      { length: outputs },
      () => new BatchAssembler(target),
    );
    this.channels = new DistributionChannels(outputs);
    this.mergers = preserveOrder
      ? Array.from(
          { length: outputs },
          () => new OrderedBatchMerger(inputs.length, target),
        )
      : null;
    this.remaining = inputs.length;
    this.batchCounts = Array(outputs).fill(0);
    if (inputEnds && inputEnds.length !== inputs.length)
      throw new Error("Input end schedule count mismatch");
    const seen = new Set<string>();
    this.scheduled = inputs
      .flatMap((batches, input) => {
        let previous = 0;
        let previousKey = "";
        for (const batch of batches) {
          if (
            batch.input !== input ||
            !Number.isFinite(batch.readyAt) ||
            batch.readyAt < previous
          )
            throw new Error(`Invalid release schedule for input ${input}`);
          previous = batch.readyAt;
          for (const row of batch.rows) {
            if (preserveOrder && row.key < previousKey)
              throw new Error(`Input ${input} violates sorted key order`);
            previousKey = row.key;
            if (seen.has(row.id))
              throw new Error(`Duplicate row ID: ${row.id}`);
            seen.add(row.id);
          }
        }
        const end = inputEnds ? inputEnds[input] : previous + 0.1;
        if (!Number.isFinite(end))
          throw new Error(`Missing or invalid input end for input ${input}`);
        if (end < previous)
          throw new Error(
            `Input end precedes scheduled batches for input ${input}`,
          );
        return [
          ...batches.map((batch) => ({ at: batch.readyAt, input, batch })),
          { at: end, input },
        ];
      })
      .sort((a, b) => a.at - b.at || a.input - b.input);
  }
  private emit(event: Omit<RepartitionEvent, "sequence" | "at">) {
    this.events.push({
      ...event,
      at: this.now,
      sequence: this.events.length + 1,
    });
  }
  start() {
    if (this.status !== "idle") return;
    this.status = "running";
    this.assemblers.forEach((_, output) => this.poll(output));
    this.mergers?.forEach((_, output) => this.merge(output));
  }
  private poll(output: number) {
    this.emit({ kind: "poll", output });
    const result = this.channels.poll(output);
    if (result.kind === "ready") {
      this.emit({
        kind: "output",
        output,
        batchId: result.value.id,
        rows: result.value.rows,
      });
      this.poll(output);
    } else
      this.emit({
        kind: result.kind === "end" ? "output-end" : "pending",
        output,
      });
  }
  private publish(output: number, batches: Row[][]) {
    for (const rows of batches) {
      const id = `O${output}·B${++this.batchCounts[output]}`;
      if (!this.channels.send(output, { id, rows }))
        throw new Error("Eager-consumer schedule unexpectedly blocked");
      this.emit({ kind: "enqueue", output, batchId: id, rows });
      this.emit({ kind: "wake", output });
      this.poll(output);
    }
  }
  private merge(output: number) {
    const merger = this.mergers![output];
    const batches = merger.drain();
    merger.queues.forEach((rows, input) =>
      this.emit({ kind: "merge-queue", output, input, rows: rows.slice() }),
    );
    this.emit({ kind: "merge-wait", output, waitingFor: merger.waitingFor });
    this.emit({ kind: "buffer", output, rows: merger.buffered.slice() });
    this.publish(output, batches);
  }
  advanceTo(time: number) {
    if (this.status !== "running") return;
    while (
      this.current < this.scheduled.length &&
      this.scheduled[this.current].at <= time
    ) {
      const item = this.scheduled[this.current++];
      this.now = item.at;
      try {
        if (item.batch) {
          this.emit({
            kind: "input",
            input: item.input,
            batchId: item.batch.id,
            rows: item.batch.rows,
          });
          for (const piece of this.router.route(item.batch)) {
            this.emit({
              kind: "route",
              input: item.input,
              output: piece.output,
              batchId: item.batch.id,
              rows: piece.rows,
            });
            if (this.mergers) {
              this.mergers[piece.output].queues[item.input].push(...piece.rows);
              this.merge(piece.output);
            } else {
              const assembler = this.assemblers[piece.output];
              const completed = assembler.push(piece.rows);
              this.emit({
                kind: "buffer",
                output: piece.output,
                rows: assembler.buffered,
              });
              this.publish(piece.output, completed);
            }
          }
        } else {
          this.emit({ kind: "input-end", input: item.input });
          this.remaining--;
          this.mergers?.forEach((merger, output) => {
            merger.ended[item.input] = true;
            this.merge(output);
          });
          if (this.remaining === 0) {
            if (!this.mergers)
              this.assemblers.forEach((assembler, output) => {
                const tail = assembler.finish();
                this.emit({ kind: "buffer", output, rows: [] });
                this.publish(output, tail);
              });
            this.channels.finish();
            this.assemblers.forEach((_, output) => {
              this.emit({ kind: "wake", output });
              this.poll(output);
            });
            this.status = "complete";
          }
        }
      } catch (cause) {
        this.fail(cause instanceof Error ? cause.message : "Input failed");
      }
    }
  }
  private stop(kind: "cancelled" | "error", message?: string) {
    if (
      this.status === "complete" ||
      this.status === "failed" ||
      this.status === "cancelled"
    )
      return;
    this.status = kind === "error" ? "failed" : "cancelled";
    this.scheduled = [];
    this.current = 0;
    this.mergers?.forEach((merger) => merger.clear());
    this.assemblers.forEach((assembler, output) => {
      assembler.finish();
      this.channels.close(output);
      this.emit({ kind, output, message });
    });
  }
  cancel() {
    this.stop("cancelled");
  }
  fail(message: string) {
    this.stop("error", message);
  }
}

export type RepartitionComparison = {
  input: RepartitionInput;
  inputs: InputBatch[][];
  runs: RepartitionRun[];
  duration: number;
  totalRows: number;
  totalBatches: number;
};
export function createRepartitionComparison(
  input: RepartitionInput,
): RepartitionComparison {
  const inputs = createRepartitionInputs(input);
  const runs = (["round-robin", "hash"] as const).map((mode) => {
    const machine = new RepartitionMachine(
      inputs,
      mode,
      input.outputs,
      OUTPUT_BATCH_TARGET,
    );
    machine.start();
    machine.advanceTo(Infinity);
    if (machine.status !== "complete")
      throw new Error(
        machine.events.find((e) => e.kind === "error")?.message ??
          "Repartition failed",
      );
    return {
      mode,
      events: machine.events,
      duration: machine.events.at(-1)?.at ?? 0,
      outputCount: input.outputs,
    };
  });
  return {
    input: { ...input },
    inputs,
    runs,
    duration: Math.max(...runs.map((r) => r.duration)),
    totalRows: inputs.flat().reduce((n, b) => n + b.rows.length, 0),
    totalBatches: inputs.flat().length,
  };
}

export function repartitionSnapshot(
  run: RepartitionRun,
  time: number,
  sequence = Infinity,
) {
  const outputs = Array.from({ length: run.outputCount }, () => ({
    rows: [] as Row[],
    batches: 0,
    buffered: [] as Row[],
    done: false,
    mergeInputs: [] as Row[][],
    waitingFor: [] as number[],
  }));
  let consumed = 0;
  for (const event of run.events) {
    if (event.at > time || event.sequence > sequence) break;
    if (event.kind === "input") consumed++;
    if (event.output === undefined) continue;
    const output = outputs[event.output];
    if (event.kind === "output") {
      output.rows.push(...event.rows!);
      output.batches++;
    }
    if (event.kind === "buffer") output.buffered = event.rows!;
    if (event.kind === "merge-queue")
      output.mergeInputs[event.input!] = event.rows!;
    if (event.kind === "merge-wait") output.waitingFor = event.waitingFor!;
    if (event.kind === "cancelled" || event.kind === "error") {
      output.buffered = [];
      output.mergeInputs = [];
      output.waitingFor = [];
    }
    if (event.kind === "output-end") output.done = true;
  }
  return { consumed, outputs, done: outputs.every((o) => o.done) };
}
