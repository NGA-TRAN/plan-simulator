/** An ideal, fixed-assignment teaching model; it does not run DataFusion. */
export interface SourceInput {
  fileCount: number;
  thirdTarget: number;
  batchesPerFile: number;
  rowsPerBatch: number;
  filterEnabled: boolean;
  keepPercent: number;
}

export const DEFAULT_INPUT: SourceInput = {
  fileCount: 40,
  thirdTarget: 4,
  batchesPerFile: 2,
  rowsPerBatch: 300,
  filterEnabled: false,
  keepPercent: 30,
};

export type EventKind =
  | "create"
  | "poll"
  | "file-open"
  | "pending"
  | "io-ready"
  | "wake"
  | "read"
  | "filter"
  | "batch"
  | "file-end"
  | "end";

export interface ScanEvent {
  sequence: number;
  at: number;
  runId: string;
  partition: number;
  kind: EventKind;
  fileId: number | null;
  batchIndex: number | null;
  inputBatchIndex: number | null;
  rows: number;
}

export interface SourceRun {
  id: string;
  target: number;
  groups: number[][];
  duration: number;
}

export interface Comparison {
  input: SourceInput;
  runs: SourceRun[];
  events: ScanEvent[];
  duration: number;
  totals: {
    readBatches: number;
    readRows: number;
    outputBatches: number;
    outputRows: number;
  };
}

function integerInRange(
  value: number,
  minimum: number,
  maximum: number,
  label: string,
): void {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(
      `${label} must be a whole number from ${minimum} to ${maximum}.`,
    );
  }
}

/** The scenario deliberately groups whole, equally costly files without splitting. */
function assignFiles(fileCount: number, target: number): number[][] {
  const count = Math.min(fileCount, target);
  let nextFile = 1;
  return Array.from({ length: count }, (_, partition) => {
    const length =
      Math.floor(fileCount / count) + (partition < fileCount % count ? 1 : 0);
    return Array.from({ length }, () => nextFile++);
  });
}

export function retainedRows(
  readRows: number,
  input: Pick<SourceInput, "filterEnabled" | "keepPercent">,
): number {
  return input.filterEnabled
    ? Math.floor((readRows * input.keepPercent) / 100)
    : readRows;
}

export type ScanAssignment = Pick<SourceRun, "id" | "target" | "groups">;

export function createComparison(
  input: SourceInput,
  assignments?: ScanAssignment[],
): Comparison {
  integerInRange(input.fileCount, 1, 500, "Files");
  integerInRange(input.thirdTarget, 3, 16, "Third partition target");
  integerInRange(input.batchesPerFile, 1, 8, "Batches per file");
  integerInRange(input.rowsPerBatch, 1, 8192, "Rows per batch");
  integerInRange(input.keepPercent, 0, 100, "Rows kept (%)");
  if (typeof input.filterEnabled !== "boolean")
    throw new Error("Filter must be enabled or disabled.");
  if (assignments) {
    if (
      !assignments.length ||
      new Set(assignments.map((r) => r.id)).size !== assignments.length
    )
      throw new Error("Scan groups require unique run IDs.");
    for (const run of assignments) {
      integerInRange(run.target, 1, 16, "Partitions");
      const ids = run.groups.flat();
      if (
        !run.id ||
        run.groups.length !== run.target ||
        run.groups.some((g) => !g.length) ||
        ids.length !== input.fileCount ||
        new Set(ids).size !== input.fileCount ||
        ids.some(
          (id) => !Number.isInteger(id) || id < 1 || id > input.fileCount,
        )
      )
        throw new Error(
          "File groups must assign each file exactly once to the declared partitions.",
        );
    }
  }
  const events: ScanEvent[] = [];
  const definitions =
    assignments ??
    [1, 2, input.thirdTarget].map((target) => ({
      id: `p${target}`,
      target,
      groups: assignFiles(input.fileCount, target),
    }));
  const runs = definitions.map(({ id, target, groups: assigned }) => {
    const groups = assigned.map((group) => [...group]);
    const run: SourceRun = {
      id,
      target,
      groups,
      duration:
        Math.max(...groups.map((group) => group.length)) * input.batchesPerFile,
    };
    groups.forEach((files, partition) => {
      const emit = (
        at: number,
        kind: EventKind,
        fileId: number | null = null,
        batchIndex: number | null = null,
        rows = 0,
        inputBatchIndex: number | null = null,
      ) => {
        events.push({
          sequence: events.length,
          at,
          kind,
          runId: run.id,
          partition,
          fileId,
          batchIndex,
          inputBatchIndex,
          rows,
        });
      };
      let at = 0;
      emit(at, "create");
      emit(at, "poll");
      for (const fileId of files) {
        emit(at, "file-open", fileId);
        let buffered = 0;
        let kept = 0;
        let outputBatch = 0;
        for (let chunk = 1; chunk <= input.batchesPerFile; chunk++) {
          // One unit per input chunk, including chunks whose rows are removed.
          // Waiting here is illustrative, not a native I/O timing guarantee.
          emit(at, "pending", fileId, null, 0, chunk);
          at += 1;
          emit(at, "io-ready", fileId, null, 0, chunk);
          emit(at, "wake", fileId, null, 0, chunk);
          emit(at, "poll", fileId, null, 0, chunk);
          emit(at, "read", fileId, null, input.rowsPerBatch, chunk);
          const nextKept = retainedRows(chunk * input.rowsPerBatch, input);
          const newlyKept = nextKept - kept;
          kept = nextKept;
          if (input.filterEnabled)
            emit(at, "filter", fileId, null, newlyKept, chunk);
          buffered += newlyKept;
          if (buffered >= input.rowsPerBatch) {
            emit(at, "batch", fileId, ++outputBatch, input.rowsPerBatch);
            buffered -= input.rowsPerBatch;
            emit(at, "poll", fileId);
          }
          // Pack survivors within this file; never mix file lineage or emit
          // empty batches. The per-file flush is a declared teaching policy.
          if (chunk === input.batchesPerFile && buffered > 0) {
            emit(at, "batch", fileId, ++outputBatch, buffered);
            buffered = 0;
            emit(at, "poll", fileId);
          }
        }
        // A pending request can cross EOF internally, including a file with
        // no survivors, before it returns another batch, Pending, or stream EOF.
        emit(at, "file-end", fileId);
      }
      emit(at, "end");
    });
    return run;
  });
  events.sort((a, b) => a.at - b.at || a.sequence - b.sequence);
  events.forEach((event, index) => {
    event.sequence = index + 1;
  });
  return {
    input: { ...input },
    runs,
    events,
    duration: Math.max(...runs.map((run) => run.duration)),
    totals: {
      readBatches: input.fileCount * input.batchesPerFile,
      readRows: input.fileCount * input.batchesPerFile * input.rowsPerBatch,
      outputBatches:
        input.fileCount *
        Math.ceil(
          retainedRows(input.batchesPerFile * input.rowsPerBatch, input) /
            input.rowsPerBatch,
        ),
      outputRows:
        input.fileCount *
        retainedRows(input.batchesPerFile * input.rowsPerBatch, input),
    },
  };
}

export interface BatchView {
  fileId: number;
  batchIndex: number;
  rows: number;
  at: number;
}

export interface LaneSnapshot {
  partition: number;
  status: "idle" | "polling" | "reading" | "ready" | "done";
  fileId: number | null;
  fileStartedAt: number;
  batchStartedAt: number;
  readBatchesInFile: number;
  readBatches: number;
  readRows: number;
  retainedRows: number;
  removedRows: number;
  bufferedRows: number;
  completedFiles: number;
  outputBatches: number;
  outputRows: number;
  lastBatch: BatchView | null;
}

export interface RunSnapshot {
  id: string;
  lanes: LaneSnapshot[];
  completedFiles: number;
  outputBatches: number;
  outputRows: number;
  readBatches: number;
  readRows: number;
  retainedRows: number;
  removedRows: number;
  done: boolean;
}

/** Number of events at or before a virtual time; rendering never changes the trace. */
export function eventCountAt(comparison: Comparison, time: number): number {
  let low = 0;
  let high = comparison.events.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (comparison.events[middle].at <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function snapshotAt(
  comparison: Comparison,
  time: number,
): RunSnapshot[] {
  return snapshotAfter(comparison, eventCountAt(comparison, time));
}

/** Projection of a trace prefix also supports stepping through same-time events. */
export function snapshotAfter(
  comparison: Comparison,
  count: number,
): RunSnapshot[] {
  const snapshots = comparison.runs.map((run) => ({
    id: run.id,
    completedFiles: 0,
    outputBatches: 0,
    outputRows: 0,
    readBatches: 0,
    readRows: 0,
    retainedRows: 0,
    removedRows: 0,
    done: false,
    lanes: run.groups.map((_, partition): LaneSnapshot => ({
      partition,
      status: "idle",
      fileId: null,
      fileStartedAt: 0,
      batchStartedAt: 0,
      readBatchesInFile: 0,
      readBatches: 0,
      readRows: 0,
      retainedRows: 0,
      removedRows: 0,
      bufferedRows: 0,
      completedFiles: 0,
      outputBatches: 0,
      outputRows: 0,
      lastBatch: null,
    })),
  }));
  const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  for (
    let index = 0;
    index < Math.min(Math.max(0, count), comparison.events.length);
    index++
  ) {
    const event = comparison.events[index];
    const state = byId.get(event.runId);
    if (!state) throw new Error(`Unknown run ${event.runId}`);
    const lane = state.lanes[event.partition];
    switch (event.kind) {
      case "create":
        break;
      case "poll":
        lane.status = "polling";
        break;
      case "file-open":
        lane.fileId = event.fileId;
        lane.fileStartedAt = event.at;
        lane.readBatchesInFile = 0;
        break;
      case "pending":
        lane.status = "reading";
        lane.batchStartedAt = event.at;
        break;
      case "io-ready":
      case "wake":
        lane.status = "ready";
        break;
      case "read":
        lane.readBatchesInFile++;
        lane.readBatches++;
        lane.readRows += event.rows;
        state.readBatches++;
        state.readRows += event.rows;
        if (!comparison.input.filterEnabled) {
          lane.retainedRows += event.rows;
          lane.bufferedRows += event.rows;
          state.retainedRows += event.rows;
        }
        break;
      case "filter": {
        const removed = comparison.input.rowsPerBatch - event.rows;
        lane.retainedRows += event.rows;
        lane.removedRows += removed;
        lane.bufferedRows += event.rows;
        state.retainedRows += event.rows;
        state.removedRows += removed;
        break;
      }
      case "batch":
        if (event.fileId === null || event.batchIndex === null)
          throw new Error("Batch event has no lineage");
        lane.status = "ready";
        lane.outputBatches++;
        lane.outputRows += event.rows;
        lane.bufferedRows -= event.rows;
        lane.lastBatch = {
          fileId: event.fileId,
          batchIndex: event.batchIndex,
          rows: event.rows,
          at: event.at,
        };
        state.outputBatches++;
        state.outputRows += event.rows;
        break;
      case "file-end":
        lane.completedFiles++;
        state.completedFiles++;
        lane.fileId = null;
        break;
      case "end":
        lane.status = "done";
        break;
    }
  }
  for (const state of snapshots)
    state.done = state.lanes.every((lane) => lane.status === "done");
  return snapshots;
}
