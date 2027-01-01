import { completedPolls, nodeNamed } from "./datafusionRecording.ts";
import type { DataFusion, RecordedRow } from "./datafusionRecording.ts";
import { choice, integer, LessonMachine, runLesson } from "./lessonTrace.ts";
import type { LessonState } from "./lessonTrace.ts";
import { BatchAssembler } from "./repartition.ts";

export const FILTER_BATCH_TARGET = 3;
export const COMPARISONS = [">=", ">", "=", "<", "IS NULL"] as const;
export type FilterConfig = {
  comparison: (typeof COMPARISONS)[number];
  threshold: number;
  partitions: number;
};
export const DEFAULT_FILTER: FilterConfig = {
  comparison: ">=",
  threshold: 20,
  partitions: 2,
};

export type FilterRow = { id: number; amount: number | null };
export type Truth = "TRUE" | "FALSE" | "UNKNOWN";

// The lesson checks these decisions against recorded outputs. A host-supplied
// stream can also use the same predicate without a recording.
export function filterResult(
  value: number | null,
  config:
    | { comparison: FilterConfig["comparison"] | "<="; threshold: number }
    | { comparison: "IS NULL"; threshold?: never },
): Truth {
  const { comparison, threshold } = config;
  if (comparison === "IS NULL") return value === null ? "TRUE" : "FALSE";
  if (value === null) return "UNKNOWN";
  const keep = {
    ">=": value >= threshold,
    ">": value > threshold,
    "=": value === threshold,
    "<": value < threshold,
    "<=": value <= threshold,
  };
  return keep[comparison] ? "TRUE" : "FALSE";
}

export type FilterLane = {
  read: number;
  decisions: Truth[][];
  matched: number;
  /** Modeled intermediate rows; only output contains recorded returns. */
  buffered: FilterRow[];
  ready: FilterRow[][];
  output: FilterRow[][];
  inputEnded: boolean;
  ended: boolean;
};
type FilterState = LessonState & { lanes: FilterLane[] };

function checkedBatch(rows: RecordedRow[] | undefined, expected: FilterRow[]) {
  if (
    !rows?.length ||
    rows.length !== expected.length ||
    expected.some(
      ({ id, amount }, i) =>
        rows[i].id !== String(id) ||
        rows[i].amount !== (amount === null ? null : String(amount)),
    )
  )
    throw new Error("Unexpected FilterExec batch or row order");
  return rows.map(({ id, amount }) => ({
    id: Number(id),
    amount: amount === null ? null : Number(amount),
  }));
}

// Each stream follows its own completed polls. Align the starts and add
// teaching pauses between batches; the recording has no elapsed times.
class FilterRun extends LessonMachine<FilterState> {
  readonly inputs: FilterRow[][][];
  readonly predicate: string;
  readonly version?: string;

  constructor(engine: DataFusion, config: FilterConfig) {
    const { partitions, comparison, threshold } = config;
    integer(partitions, "partitions", 1, 2);
    integer(threshold, "threshold", 0, 100);
    choice(comparison, COMPARISONS, "comparison");
    const batches = [
      [10, 20, null],
      [15, null, 5],
      [50, 20, 45],
      [null, 25, 10],
    ].map((values, b) =>
      values.map((amount, i) => ({ id: b * 3 + i + 1, amount })),
    );
    const inputs =
      partitions === 1 ? [batches] : [batches.slice(0, 2), batches.slice(2)];
    super({
      status: "running",
      lanes: inputs.map(() => ({
        read: 0,
        decisions: [],
        matched: 0,
        buffered: [],
        ready: [],
        output: [],
        inputEnded: false,
        ended: false,
      })),
    });
    this.inputs = inputs;
    this.predicate =
      comparison === "IS NULL"
        ? "amount IS NULL"
        : `amount ${comparison} ${threshold}`;
    const recording = engine(
      `SELECT id, amount FROM sales WHERE ${this.predicate}`,
      {
        batchSize: FILTER_BATCH_TARGET,
        targetPartitions: partitions,
        tables: {
          sales: {
            columns: [
              { name: "id", type: "int32", nullable: false },
              { name: "amount", type: "int32", nullable: true },
            ],
            partitions: inputs,
          },
        },
      },
    );
    this.version = recording.engineVersion;
    const source = nodeNamed(recording, "DataSourceExec");
    const filter = nodeNamed(recording, "FilterExec");
    if (
      recording.nodes.length !== 2 ||
      recording.nodes.some((n) => n.partitions !== partitions) ||
      !recording.nodes.find((n) => n.node === filter)?.children.includes(source)
    )
      throw new Error(
        "Expected a FilterExec directly above the input partitions",
      );

    const polls = completedPolls(recording);
    inputs.forEach((input, p) => {
      const lane = this.state.lanes[p];
      let at = 1;
      let read = 0;
      let inputEnded = false;
      let ended = false;
      // Validate the inferred assembly against each recorded batch. A full
      // batch may be ready while the next batch already has a partial row set.
      const assembler = new BatchAssembler<FilterRow>(FILTER_BATCH_TARGET);
      const ready: FilterRow[][] = [];
      for (const poll of polls.filter((e) => e.partition === p)) {
        if (poll.result === "error")
          throw new Error(poll.error ?? "Filter failed");
        if (ended || (poll.node === source && inputEnded))
          throw new Error("Unexpected poll after end of stream");
        if (poll.result === "end") {
          if (poll.node === source) {
            inputEnded = true;
            const tail = assembler.finish();
            ready.push(...tail);
            this.schedule(at++, () => {
              lane.inputEnded = true;
              lane.buffered = [];
              lane.ready.push(...tail);
              this.record("input ended", p);
            });
          } else {
            ended = true;
            this.schedule(at, () => {
              lane.ended = true;
              this.record("output ended", p);
              if (this.state.lanes.every((l) => l.ended)) this.complete();
            });
          }
        } else if (poll.node === source) {
          const batch = input[read++];
          if (!batch) throw new Error("Unexpected input batch");
          checkedBatch(poll.rows, batch);
          const decisions = batch.map((row) =>
            filterResult(row.amount, config),
          );
          const matches = batch.filter((_, i) => decisions[i] === "TRUE");
          const batches = assembler.push(matches);
          const buffered = assembler.buffered;
          ready.push(...batches);
          this.schedule(at++, () => {
            lane.read++;
            this.record(
              "input",
              p,
              batch.map((r) => `R${r.id}`),
            );
          });
          this.schedule(at, () => {
            lane.decisions.push(decisions);
            lane.matched += matches.length;
            lane.buffered = buffered;
            lane.ready.push(...batches);
            this.record("evaluate", p, decisions);
          });
          at += 2;
        } else {
          const expected = ready.shift();
          if (!expected)
            throw new Error(
              "Incomplete or inconsistent FilterExec recording: return before batch ready",
            );
          const batch = checkedBatch(poll.rows, expected);
          this.schedule(at, () => {
            lane.ready.shift();
            lane.output.push(batch);
            this.record(
              "output",
              p,
              batch.map((r) => `R${r.id}`),
            );
          });
          at += 2;
        }
      }
      if (!inputEnded || !ended || ready.length || read !== input.length)
        throw new Error("Incomplete FilterExec recording");
    });
  }
}
export const buildFilterRun = (engine: DataFusion, config: FilterConfig) =>
  runLesson(new FilterRun(engine, config));
