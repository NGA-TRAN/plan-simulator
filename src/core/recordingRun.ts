import type {
  DataFusionRecording,
  RecordedEvent,
  RecordedRow,
} from "./datafusionRecording.ts";
import type { LessonEvent, LessonState } from "./lessonTrace.ts";
import { recordingTimes } from "./recordingTimeline.ts";

export type PlanNode = DataFusionRecording["nodes"][number];

export type PlanNodeState = {
  started: boolean;
  finished: boolean;
  batchesIn: number;
  rowsIn: number;
  batchesOut: number;
  rowsOut: number;
  startedPartitions: number;
  finishedPartitions: number;
  endedPartitions: boolean[];
  partitionRowsOut: number[];
  childRows: RecordedRow[][];
  childFinished: boolean[];
  lastOutRows: RecordedRow[];
  emittedRows: RecordedRow[];
};

export type PlanState = LessonState & {
  nodes: PlanNodeState[];
};

export type PlanBatchFlight = {
  id: string;
  from: number;
  to: number | null;
  partition: number;
  at: number;
  rows: RecordedRow[];
};

export type ProbeWait = {
  partition: number;
  buildPartition: number;
  rows: number;
  ready: number;
  pull: number;
};

export type PlanRun = {
  teaching?: { probe: number; queues: ProbeWait[] };
  plan: string;
  nodes: PlanNode[];
  root: number;
  parentOf: (number | null)[];
  initial: PlanState;
  events: LessonEvent<PlanState>[];
  flights: PlanBatchFlight[];
  resultRows: RecordedRow[];
  time: number;
};

/** Teaching spacing: each emitted batch takes 1 unit, each partition end 0.4. */
const planSpacing = (event: RecordedEvent) => {
  if (event.event !== "poll") return 0;
  if (event.result === "batch") return 1;
  if (event.result === "end") return 0.4;
  return 0;
};

/**
 * Turns any recorded DataFusion physical plan into a multi-operator timeline
 * of per-node state and child → parent batch flights.
 */
export function planRunFromRecording(
  recording: DataFusionRecording,
  spacing: (event: RecordedEvent) => number = planSpacing,
): PlanRun {
  const times = recordingTimes(recording.events, spacing);
  return planRunFromTimeline(
    recording,
    recording.events.map((event, i) => ({ event, at: times[i] })),
  );
}

export type PlanStep = {
  at: number;
  event: RecordedEvent | { event: "queue" | "pull"; partition: number };
};

/** Shared snapshot reducer. Only the scheduler supplies order and times. */
export function planRunFromTimeline(
  recording: Pick<DataFusionRecording, "nodes" | "plan">,
  timeline: PlanStep[],
): PlanRun {
  if (!recording.nodes.length)
    throw new Error("The recording contains no plan nodes");
  const root = recording.nodes.at(-1)!.node;
  const parentOf: (number | null)[] = recording.nodes.map(() => null);
  const childIndexOf: number[] = recording.nodes.map(() => 0);
  for (const node of recording.nodes) {
    node.children.forEach((child, idx) => {
      parentOf[child] = node.node;
      childIndexOf[child] = idx;
    });
  }

  const initial: PlanState = {
    status: "running",
    nodes: recording.nodes.map((node) => ({
      started: false,
      finished: false,
      batchesIn: 0,
      rowsIn: 0,
      batchesOut: 0,
      rowsOut: 0,
      startedPartitions: 0,
      finishedPartitions: 0,
      endedPartitions: Array.from({ length: node.partitions }, () => false),
      partitionRowsOut: Array.from(
        { length: Math.max(1, node.partitions) },
        () => 0,
      ),
      childRows: node.children.map(() => []),
      childFinished: node.children.map(() => false),
      lastOutRows: [],
      emittedRows: [],
    })),
  };
  const state = structuredClone(initial);
  const events: LessonEvent<PlanState>[] = [];
  const flights: PlanBatchFlight[] = [];
  const resultRows: RecordedRow[] = [];

  const record = (
    at: number,
    kind: string,
    partition: number,
    ids: string[] = [],
  ) =>
    events.push({
      at,
      sequence: events.length + 1,
      kind,
      partition,
      ids,
      state: structuredClone(state),
    });

  timeline.forEach(({ event, at }) => {
    if (event.event === "queue" || event.event === "pull") {
      record(
        at,
        event.event === "queue"
          ? "Probe batch queued"
          : "Join pulls probe batch",
        event.partition,
      );
      return;
    }
    if (event.event === "execute") {
      const nodeState = state.nodes[event.node];
      nodeState.started = true;
      nodeState.startedPartitions++;
      return;
    }
    if (event.event !== "poll" || event.result === "pending") return;
    if (event.result === "error")
      throw new Error(`DataFusion failed: ${event.error}`);

    const node = recording.nodes[event.node];
    const nodeState = state.nodes[event.node];
    const parent = parentOf[event.node];

    if (event.result === "batch") {
      const rows = event.rows ?? [];
      nodeState.batchesOut++;
      nodeState.rowsOut += rows.length;
      nodeState.partitionRowsOut[event.partition] =
        (nodeState.partitionRowsOut[event.partition] ?? 0) + rows.length;
      nodeState.lastOutRows = rows;
      nodeState.emittedRows.push(...rows);
      if (parent !== null) {
        const parentState = state.nodes[parent];
        parentState.batchesIn++;
        parentState.rowsIn += rows.length;
        parentState.childRows[childIndexOf[event.node]].push(...rows);
      } else {
        resultRows.push(...rows);
      }
      const id = `N${event.node}-P${event.partition}-B${nodeState.batchesOut}`;
      flights.push({
        id,
        from: event.node,
        to: parent,
        partition: event.partition,
        at,
        rows,
      });
      record(
        at,
        `${node.name} p${event.partition} → ${rows.length} ${rows.length === 1 ? "row" : "rows"}`,
        event.partition,
        [id],
      );
    } else if (event.result === "end") {
      nodeState.endedPartitions[event.partition] = true;
      nodeState.finishedPartitions++;
      if (nodeState.endedPartitions.every(Boolean)) {
        nodeState.finished = true;
        if (parent !== null) {
          state.nodes[parent].childFinished[childIndexOf[event.node]] = true;
        }
      }
      record(at, `${node.name} p${event.partition} end`, event.partition);
    }
  });

  const lastAt = events.at(-1)?.at ?? 0;
  state.status = "complete";
  record(Math.round((lastAt + 0.1) * 10) / 10, "complete", 0);

  return {
    plan: recording.plan,
    nodes: recording.nodes,
    root,
    parentOf,
    initial,
    events,
    flights,
    resultRows,
    time: events.at(-1)!.at,
  };
}
