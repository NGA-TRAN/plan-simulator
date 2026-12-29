import { LessonMachine, runLesson } from "./lessonTrace.ts";
import {
  prepareMemoryScan,
  type MemoryScanPlan,
  type PreparedMemoryScan,
  type ScanLaneSchedule,
} from "./memoryScanFrame.ts";

type Scenario = MemoryScanPlan & { batchSize?: 1024 | 512 };

// These IDs are fixture evidence, not an inference from partition_sizes.
function rides(groups: number[][]) {
  return groups.map((ids) =>
    ids.map((n) => ({
      id: `B${n}`,
      rows: 1024,
      lineage: { partition: n <= 8 ? 0 : 1, batchId: `B${n}` },
    })),
  );
}

const four = {
  partitions: 4,
  partitionSizes: [4, 4, 4, 4],
};
const batches = rides([
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
]);

export const memoryScanExamples = {
  four: { ...four, batches, batchSize: 1024 },
  three: {
    partitions: 3,
    partitionSizes: [6, 5, 5],
    batches: rides([
      [1, 2, 3, 4, 5, 6],
      [7, 8, 9, 10, 11],
      [12, 13, 14, 15, 16],
    ]),
    batchSize: 1024,
  },
  split: { ...four, batches, batchSize: 512 },
  planOnly: four,
} satisfies Record<string, Scenario>;

type Lane = { read: number; returned: number; ended: boolean };
type State = {
  status: "running" | "complete";
  lanes: Lane[];
  returned: number;
  rows?: number;
};

// One modeled poll per active stream per step. An empty stream still has
// to be polled to learn that it ended. No optimizer or worker assignment.
class MemoryScan extends LessonMachine<State> {
  readonly scan: PreparedMemoryScan;
  readonly scheduleByLane: ScanLaneSchedule[];

  constructor(plan: Scenario) {
    const scan = prepareMemoryScan(plan);
    super({
      status: "running",
      lanes: scan.batches.map(() => ({ read: 0, returned: 0, ended: false })),
      returned: 0,
      rows: 0,
    });
    this.scan = scan;
    this.scheduleByLane = scan.batches.map((lane, p) => {
      const readAt: number[] = [];
      const outputs: {
        at: number;
        input: number;
        id: string;
        rows?: number;
      }[] = [];
      lane.forEach((batch, input) => {
        readAt.push(outputs.length + 1);
        // Only the checked 1024 → 512 split is supported here.
        if (plan.batchSize === 512 && batch.rows === 1024) {
          for (const part of [1, 2])
            outputs.push({
              input,
              at: outputs.length + 1,
              id: `${batch.id}.${part}`,
              rows: 512,
            });
        } else {
          if (
            plan.batchSize &&
            batch.rows !== undefined &&
            batch.rows > plan.batchSize
          )
            throw new Error("Unsupported batch split");
          outputs.push({
            input,
            at: outputs.length + 1,
            id: batch.id,
            rows: batch.rows,
          });
        }
      });
      outputs.forEach((batch) =>
        this.schedule(batch.at, () => {
          const state = this.state.lanes[p];
          if (readAt[batch.input] === batch.at) state.read++;
          state.returned++;
          this.state.returned++;
          if (this.state.rows !== undefined && batch.rows !== undefined)
            this.state.rows += batch.rows;
          else this.state.rows = undefined;
          this.record("Poll → batch", p, [batch.id]);
        }),
      );
      this.schedule(outputs.length + 1, () => {
        this.state.lanes[p].ended = true;
        if (this.state.lanes.every((l) => l.ended))
          this.state.status = "complete";
        this.record("Poll → end", p);
      });
      return { readAt, returns: outputs, endAt: outputs.length + 1 };
    });
  }
}

export const memoryScan = (plan: Scenario) => runLesson(new MemoryScan(plan));
export type MemoryScanRun = ReturnType<typeof memoryScan>;
