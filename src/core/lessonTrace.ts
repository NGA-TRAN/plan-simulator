/** Small deterministic event clock shared by the new standalone lessons.
 * Scheduling policies and row semantics belong to each operator. No UI imports.
 */
export type LessonStatus = "running" | "complete" | "failed" | "cancelled";
export type LessonState = { status: LessonStatus; error?: string };
export type LessonEvent<S> = {
  at: number;
  sequence: number;
  kind: string;
  partition: number;
  ids: string[];
  state: S;
};
export class LessonMachine<S extends LessonState> {
  readonly initial: S;
  readonly events: LessonEvent<S>[] = [];
  state: S;
  time = 0;
  private tasks: { at: number; order: number; work: () => void }[] = [];
  private order = 0;
  constructor(state: S) {
    this.state = state;
    this.initial = structuredClone(state);
  }
  protected schedule(at: number, work: () => void) {
    if (!Number.isFinite(at) || at < this.time)
      throw new Error("Invalid event time");
    this.tasks.push({ at, order: this.order++, work });
    this.tasks.sort((a, b) => a.at - b.at || a.order - b.order);
  }
  protected record(kind: string, partition = 0, ids: string[] = []) {
    this.events.push({
      at: this.time,
      sequence: this.events.length + 1,
      kind,
      partition,
      ids,
      state: structuredClone(this.state),
    });
  }
  protected complete() {
    this.state.status = "complete";
    this.tasks = [];
    this.record("complete");
  }
  protected cleanup() {}
  cancel() {
    this.stop("cancelled");
  }
  fail(message: string) {
    this.stop("failed", message);
  }
  private stop(status: "cancelled" | "failed", error?: string) {
    if (this.state.status !== "running") return;
    this.tasks = [];
    this.state.status = status;
    this.state.error = error;
    this.cleanup();
    this.record(status);
  }
  advanceTo(time: number) {
    if (Number.isNaN(time)) throw new Error("Invalid seek time");
    while (
      this.state.status === "running" &&
      this.tasks.length &&
      this.tasks[0].at <= time
    ) {
      const task = this.tasks.shift()!;
      this.time = task.at;
      try {
        task.work();
      } catch (cause) {
        this.fail(cause instanceof Error ? cause.message : "Operator failed");
      }
    }
  }
}
/** Number of events at or before time in a chronological trace. */
export function countThrough(events: readonly { at: number }[], time: number) {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (events[middle].at <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function lessonSnapshot<S extends LessonState>(
  run: Pick<LessonMachine<S>, "events" | "initial">,
  time: number,
): S {
  for (let i = run.events.length - 1; i >= 0; i--) {
    if (run.events[i].at <= time) return run.events[i].state;
  }
  return run.initial;
}
export function runLesson<M extends LessonMachine<LessonState>>(machine: M): M {
  machine.advanceTo(Infinity);
  return machine;
}
export function integer(value: number, name: string, min: number, max: number) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
}
export function choice<T extends string>(
  value: T,
  allowed: readonly string[],
  name: string,
) {
  if (!allowed.includes(value))
    throw new Error(`Unsupported ${name}: ${value}`);
}
export type SmallBatch = { id: string; rows: number; bytes: number };
