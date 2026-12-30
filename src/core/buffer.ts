import { integer, LessonMachine } from "./lessonTrace.ts";
import type { LessonState, SmallBatch } from "./lessonTrace.ts";
export type BufferConfig = {
  capacity: number;
  batchBytes: number;
  partitions: number;
  producerDelay: number;
  consumerDelay: number;
  consumerStart: number;
};
export const DEFAULT_BUFFER: BufferConfig = {
  capacity: 192,
  batchBytes: 64,
  partitions: 1,
  producerDelay: 1,
  consumerDelay: 4,
  consumerStart: 6,
};
export type BufferState = LessonState & {
  queues: SmallBatch[][];
  inFlight: (SmallBatch | null)[];
  outputs: SmallBatch[][];
  produced: number[];
  inputEnded: boolean[];
  waiting: boolean[];
};
/** Queue permits limit charged bytes; one fetched batch may be held outside the queue. */
export const bufferPermitCost = (batchBytes: number, capacity: number) =>
  Math.min(batchBytes, capacity);

export function bufferUsage(
  state: {
    queues: { bytes: number }[][];
    inFlight: ({ bytes: number } | null)[];
  },
  config: Pick<BufferConfig, "capacity">,
  partition: number,
) {
  const queue = state.queues[partition];
  if (!queue) throw new Error(`Unknown Buffer partition ${partition}`);
  const queuedBytes = queue.reduce((sum, batch) => sum + batch.bytes, 0);
  const charged = queue.reduce(
    (sum, batch) => sum + bufferPermitCost(batch.bytes, config.capacity),
    0,
  );
  const heldBytes = state.inFlight[partition]?.bytes ?? 0;
  return {
    queuedBytes,
    heldBytes,
    residentBytes: queuedBytes + heldBytes,
    charged,
    free: config.capacity - charged,
    heldCost: bufferPermitCost(heldBytes, config.capacity),
  };
}
export class BufferMachine extends LessonMachine<BufferState> {
  readonly config: BufferConfig;
  private permits: number[];
  private demand: boolean[];
  constructor(config: BufferConfig) {
    integer(config.capacity, "Capacity", 0, 4096);
    integer(config.batchBytes, "Batch bytes", 1, 1024);
    integer(config.partitions, "Partitions", 1, 3);
    integer(config.producerDelay, "Producer delay", 1, 10);
    integer(config.consumerDelay, "Consumer delay", 1, 10);
    integer(config.consumerStart, "Consumer start", 0, 20);
    const parts = Array.from({ length: config.partitions }, () => 0);
    super({
      status: "running",
      queues: parts.map(() => []),
      inFlight: parts.map(() => null),
      outputs: parts.map(() => []),
      produced: parts.slice(),
      inputEnded: parts.map(() => false),
      waiting: parts.map(() => false),
    });
    this.config = { ...config };
    this.permits = parts.slice();
    this.demand = parts.map(() => false);
    parts.forEach((_, p) => {
      this.schedule(config.producerDelay, () => this.produce(p));
      this.schedule(config.consumerStart, () => this.poll(p));
    });
  }
  private produce(p: number) {
    const index = ++this.state.produced[p];
    this.state.inFlight[p] = {
      id: `P${p}-B${index}`,
      rows: 2,
      bytes: this.config.batchBytes,
    };
    this.record("fetched", p, [this.state.inFlight[p]!.id]);
    this.enqueue(p);
  }
  private enqueue(p: number) {
    const batch = this.state.inFlight[p];
    if (!batch) return;
    const cost = bufferPermitCost(batch.bytes, this.config.capacity);
    if (this.permits[p] + cost > this.config.capacity) {
      this.state.waiting[p] = true;
      this.record("waiting-for-room", p, [batch.id]);
      return;
    }
    this.state.waiting[p] = false;
    this.permits[p] += cost;
    this.state.queues[p].push(batch);
    this.state.inFlight[p] = null;
    this.record("queued", p, [batch.id]);
    if (this.state.produced[p] < 6)
      this.schedule(this.time + this.config.producerDelay, () =>
        this.produce(p),
      );
    else {
      this.state.inputEnded[p] = true;
      this.record("input-end", p);
    }
    if (this.demand[p]) this.deliver(p);
  }
  private poll(p: number) {
    this.demand[p] = true;
    this.record("poll", p);
    if (this.state.queues[p].length) this.deliver(p);
    else this.record("pending", p);
  }
  private deliver(p: number) {
    const batch = this.state.queues[p].shift()!;
    this.permits[p] -= bufferPermitCost(batch.bytes, this.config.capacity);
    this.demand[p] = false;
    this.state.outputs[p].push(batch);
    this.record("output", p, [batch.id]);
    this.enqueue(p);
    if (this.state.outputs.every((o) => o.length === 6)) {
      this.complete();
      return;
    }
    if (this.state.outputs[p].length < 6)
      this.schedule(this.time + this.config.consumerDelay, () => this.poll(p));
  }
  protected cleanup() {
    this.state.queues = this.state.queues.map(() => []);
    this.state.inFlight = this.state.inFlight.map(() => null);
    this.state.waiting = this.state.waiting.map(() => false);
    this.permits.fill(0);
    this.demand.fill(false);
  }
}
