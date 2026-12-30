import { integer, LessonMachine, runLesson } from "./lessonTrace.ts";
import { DEFAULT_INPUT, retainedRows } from "./source.ts";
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
  targetPartitions: 4,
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
    targetPartitions: 3,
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
} satisfies Record<string, Scenario & { targetPartitions: number }>;

export type ScanSettings = {
  example: keyof typeof memoryScanExamples;
  information: "data" | "plan";
  filter: boolean;
  keepPercent?: number;
};

export const DEFAULT_MEMORY_SCAN: Required<ScanSettings> = {
  example: "four",
  information: "data",
  filter: false,
  keepPercent: DEFAULT_INPUT.keepPercent,
};

type FilterBatch = { at: number; from: string[] } & (
  { rows: number; fillPercent?: never } | { rows?: never; fillPercent: number }
);

export type RideFilter = {
  // Capacity, held and kept use the same unit. Percent is a teaching model
  // of equally sized, full scan returns, never a substitute row count.
  unit: "rows" | "percent";
  capacity: number;
  keepPercent: number;
  keptPerBatch: number;
  predicate: string;
  partitions: {
    inFlight?: { id: string; consumeAt: number };
    lastRead?: { id: string; kept: number };
    held: number;
    pending: string[];
    batches: FilterBatch[];
  }[];
  returned: number;
  rows?: number;
};

function rideFilter(plan: Scenario, keepPercent: number): RideFilter {
  integer(keepPercent, "Rows kept (%)", 0, 100);
  const size = plan.batchSize;
  const keptPerBatch =
    size === undefined
      ? keepPercent
      : retainedRows(size, { filterEnabled: true, keepPercent });
  return {
    unit: size === undefined ? "percent" : "rows",
    capacity: size ?? 100,
    keepPercent,
    keptPerBatch,
    // With no input data the example predicate stays fixed. The user
    // changes only the assumed fraction of even IDs, never the plan.
    predicate:
      size === undefined || keepPercent === 50
        ? "CAST(ride_id@0 AS Int64) % 2 = 0"
        : `CAST(ride_id@0 AS Int64) % ${size} < ${keptPerBatch}`,
    returned: 0,
    rows: size === undefined ? undefined : 0,
    partitions: Array.from({ length: plan.partitions }, () => ({
      held: 0,
      pending: [],
      batches: [],
    })),
  };
}

// Separate teaching events within one scan step, not measured transfer latency.
// Consumption must precede the next scan return (or EOF) one step later.
const filterHandoff = 0.7;

type Lane = { read: number; returned: number; ended: boolean };
type State = {
  status: "running" | "complete";
  lanes: Lane[];
  readRows?: number;
  returned: number;
  rows?: number;
  filter?: RideFilter;
};

// One modeled poll per active stream per step. An empty stream still has
// to be polled to learn that it ended. No optimizer or worker assignment.
class MemoryScan extends LessonMachine<State> {
  readonly scan: PreparedMemoryScan;
  readonly scheduleByLane: ScanLaneSchedule[];

  constructor(
    plan: Scenario,
    {
      preview = false,
      filter,
    }: { preview?: boolean; filter?: RideFilter } = {},
  ) {
    const scan = prepareMemoryScan(plan);
    super({
      status: "running",
      lanes: scan.batches.map(() => ({ read: 0, returned: 0, ended: false })),
      readRows: 0,
      returned: 0,
      rows: 0,
      filter,
    });
    this.scan = scan;
    const start = preview ? 2 : 1;
    this.scheduleByLane = scan.batches.map((lane, p) => {
      if (preview)
        this.schedule(1, () =>
          this.record(
            "Scan partition ready",
            p,
            lane.map((b) => b.id),
          ),
        );
      const readAt: number[] = [];
      const outputs: {
        at: number;
        input: number;
        id: string;
        rows?: number;
      }[] = [];
      lane.forEach((batch, input) => {
        readAt.push(outputs.length + start);
        // Only the checked 1024 → 512 split is supported here.
        if (plan.batchSize === 512 && batch.rows === 1024) {
          for (const part of [1, 2])
            outputs.push({
              input,
              at: outputs.length + start,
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
            at: outputs.length + start,
            id: batch.id,
            rows: batch.rows,
          });
        }
      });
      outputs.forEach((batch) =>
        this.schedule(batch.at, () => {
          const state = this.state.lanes[p];
          if (readAt[batch.input] === batch.at) {
            state.read++;
            const rows = lane[batch.input].rows;
            if (rows !== undefined && this.state.readRows !== undefined)
              this.state.readRows += rows;
            else this.state.readRows = undefined;
          }
          state.returned++;
          this.state.returned++;
          if (this.state.rows !== undefined && batch.rows !== undefined)
            this.state.rows += batch.rows;
          else this.state.rows = undefined;
          if (this.state.filter) {
            const consumeAt = batch.at + filterHandoff;
            this.state.filter.partitions[p].inFlight = {
              id: batch.id,
              consumeAt,
            };
            this.schedule(consumeAt, () => this.filterRides(p, batch.id));
          }
          this.record("Scan → batch", p, [batch.id]);
        }),
      );
      const endAt = outputs.length + start;
      this.schedule(endAt, () => {
        this.state.lanes[p].ended = true;
        if (this.state.filter?.partitions[p].held) this.flush(p);
        if (this.state.lanes.every((l) => l.ended))
          this.state.status = "complete";
        this.record("End of stream", p);
      });
      return { readAt, returns: outputs, endAt };
    });
  }

  private filterRides(p: number, id: string) {
    const {
      partitions,
      keptPerBatch: kept,
      capacity: size,
    } = this.state.filter!;
    const part = partitions[p];
    part.inFlight = undefined;
    part.lastRead = { id, kept };
    if (!kept) {
      this.record("FilterExec → no matches", p, [id]);
      return;
    }
    // DF56 bypasses coalescing above half the target. The fixed match
    // count means a run cannot mix bypassed batches with buffered ones.
    const total = part.held + kept;
    part.held = Math.min(size, total);
    part.pending.push(id);
    if (kept > size / 2 || total >= size) {
      this.flush(p, total - part.held);
    } else this.record("FilterExec → hold matches", p, [id]);
  }

  private flush(p: number, remainder = 0) {
    const filter = this.state.filter!;
    const part = filter.partitions[p];
    const from = part.pending;
    if (filter.rows === undefined) {
      part.batches.push({ at: this.time, fillPercent: part.held, from });
    } else {
      part.batches.push({ at: this.time, rows: part.held, from });
      filter.rows += part.held;
    }
    filter.returned++;
    part.held = remainder;
    part.pending = remainder ? [from.at(-1)!] : [];
    this.record("FilterExec → batch", p, from);
  }
}

export const memoryScan = (plan: Scenario) => runLesson(new MemoryScan(plan));
export type MemoryScanRun = ReturnType<typeof memoryScan>;

/** Teaching presets only. Full Plans supplies its own schedule to scanFrame. */
export function scanLesson({
  example,
  information,
  filter,
  keepPercent = DEFAULT_MEMORY_SCAN.keepPercent,
}: ScanSettings) {
  const fixture = memoryScanExamples[example];
  const plan: Scenario =
    information === "plan"
      ? {
          partitions: fixture.partitions,
          partitionSizes: fixture.partitionSizes,
        }
      : fixture;
  return runLesson(
    new MemoryScan(plan, {
      preview: information === "data",
      filter: filter ? rideFilter(plan, keepPercent) : undefined,
    }),
  );
}
