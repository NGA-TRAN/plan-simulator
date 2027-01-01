import {
  completedPolls,
  nodeNamed,
  type DataFusion,
  type DataFusionOptions,
  type RecordedRow,
} from "./datafusionRecording.ts";
import {
  choice,
  integer,
  LessonMachine,
  runLesson,
  type LessonState,
} from "./lessonTrace.ts";

export const WINDOW_FRAMES = ["2-preceding", "running", "1-following"] as const;
export type WindowFrameKind = (typeof WINDOW_FRAMES)[number];

export const FRAME_SPECS: Record<
  WindowFrameKind,
  {
    clause: string;
    label: string;
    shortLabel: string;
    preceding: number | null;
    following: number;
  }
> = {
  "2-preceding": {
    clause: "ROWS BETWEEN 2 PRECEDING AND CURRENT ROW",
    label: "2 preceding to current",
    shortLabel: "ROWS BETWEEN 2 PRECEDING AND CURRENT ROW",
    preceding: 2,
    following: 0,
  },
  running: {
    clause: "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW",
    label: "Running sum (unbounded preceding)",
    shortLabel: "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW",
    preceding: null,
    following: 0,
  },
  "1-following": {
    clause: "ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING",
    label: "1 preceding to 1 following",
    shortLabel: "ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING",
    preceding: 1,
    following: 1,
  },
};

export type BoundedWindowConfig = {
  frame: WindowFrameKind;
  partitions: 1 | 2;
};

export const DEFAULT_BOUNDED_WINDOW: BoundedWindowConfig = {
  frame: "2-preceding",
  partitions: 1,
};

export type WindowInputRow = {
  id: string;
  grp: string;
  ts: number;
  val: number | null;
};

export type WindowOutputRow = WindowInputRow & {
  winSum: number | null;
  frameIds: string[];
};

export type RetainedState =
  | { kind: "empty" }
  | { kind: "sliding"; grp: string; rows: WindowInputRow[] }
  | { kind: "running"; grp: string; sum: number | null; count: number }
  | {
      kind: "lookahead";
      grp: string;
      waiting: WindowInputRow[];
      context: WindowInputRow[];
    };

export type BoundedWindowLane = {
  readBatches: number;
  readRows: number;
  emittedBatches: number;
  emittedRows: number;
  input: WindowInputRow[][];
  output: WindowOutputRow[][];
  latestInput: WindowInputRow[];
  latestOutput: WindowOutputRow[];
  retained: RetainedState;
  closedGroups: string[];
  inputEnded: boolean;
  ended: boolean;
};

export type BoundedWindowState = LessonState & {
  lanes: BoundedWindowLane[];
};

const SOURCE_BATCHES = [
  [
    { grp: "A", ts: 1, val: 10 },
    { grp: "A", ts: 2, val: 20 },
    { grp: "A", ts: 3, val: 30 },
  ],
  [
    { grp: "A", ts: 4, val: 40 },
    { grp: "A", ts: 5, val: 50 },
    { grp: "B", ts: 1, val: 5 },
  ],
  [
    { grp: "B", ts: 2, val: null },
    { grp: "B", ts: 3, val: 25 },
    { grp: "B", ts: 4, val: 15 },
  ],
] as const;

export function boundedWindowQuery(config: BoundedWindowConfig) {
  choice(config.frame, WINDOW_FRAMES, "frame");
  integer(config.partitions, "Partitions", 1, 2);
  const spec = FRAME_SPECS[config.frame];
  const sql = `SELECT grp, ts, val, SUM(val) OVER (PARTITION BY grp ORDER BY ts ${spec.clause}) AS win_sum FROM readings`;
  const partitions =
    config.partitions === 1
      ? [SOURCE_BATCHES.map((b) => b.map((r) => ({ ...r })))]
      : [
          SOURCE_BATCHES.slice(0, 2).map((b) => b.map((r) => ({ ...r }))),
          SOURCE_BATCHES.slice(2).map((b) => b.map((r) => ({ ...r }))),
        ];
  const options: DataFusionOptions = {
    targetPartitions: config.partitions,
    batchSize: 3,
    tables: {
      readings: {
        columns: [
          { name: "grp", type: "utf8", nullable: false },
          { name: "ts", type: "int32", nullable: false },
          { name: "val", type: "int32", nullable: true },
        ],
        partitions,
      },
    },
  };
  return { sql, options, spec };
}

function parseInputBatch(rows: RecordedRow[] | undefined): WindowInputRow[] {
  if (!rows?.length)
    throw new Error("Expected non-empty BoundedWindowAggExec input batch");
  return rows.map((row) => {
    if (
      typeof row.grp !== "string" ||
      typeof row.ts !== "string" ||
      !("val" in row)
    )
      throw new Error("Unexpected BoundedWindowAggExec input row schema");
    const ts = Number(row.ts);
    const val = row.val === null ? null : Number(row.val);
    if (!Number.isInteger(ts) || (val !== null && !Number.isInteger(val)))
      throw new Error("Unexpected BoundedWindowAggExec input row values");
    return { id: `${row.grp}${ts}`, grp: row.grp, ts, val };
  });
}

function computeFrame(
  groupRows: WindowInputRow[],
  indexInGroup: number,
  frame: WindowFrameKind,
): { winSum: number | null; frameIds: string[] } {
  const spec = FRAME_SPECS[frame];
  const start =
    spec.preceding === null ? 0 : Math.max(0, indexInGroup - spec.preceding);
  const end = Math.min(groupRows.length, indexInGroup + spec.following + 1);
  const slice = groupRows.slice(start, end);
  let sum = 0;
  let hasValue = false;
  for (const row of slice) {
    if (row.val !== null) {
      sum += row.val;
      hasValue = true;
    }
  }
  return {
    winSum: hasValue ? sum : null,
    frameIds: slice.map((r) => r.id),
  };
}

function sumValues(rows: WindowInputRow[]): number | null {
  let sum = 0;
  let hasValue = false;
  for (const row of rows) {
    if (row.val !== null) {
      sum += row.val;
      hasValue = true;
    }
  }
  return hasValue ? sum : null;
}

class BoundedWindowRun extends LessonMachine<BoundedWindowState> {
  readonly config: BoundedWindowConfig;
  readonly version: string;
  readonly sql: string;
  readonly frameClause: string;
  readonly frameLabel: string;
  readonly inputs: WindowInputRow[][][];

  constructor(engine: DataFusion, config: BoundedWindowConfig) {
    const { sql, options, spec } = boundedWindowQuery(config);
    const recording = engine(sql, options);
    if (recording.engineVersion !== "56.0.0") {
      throw new Error(
        `Expected DataFusion 56.0.0 recording, got ${recording.engineVersion ?? "unknown"}`,
      );
    }
    const windowId = nodeNamed(recording, "BoundedWindowAggExec");
    const windowNode = recording.nodes.find((n) => n.node === windowId)!;
    if (
      windowNode.partitions !== config.partitions ||
      windowNode.children.length !== 1 ||
      !windowNode.display.includes(spec.clause) ||
      !windowNode.display.includes("mode=[Sorted]")
    ) {
      throw new Error(
        `Expected BoundedWindowAggExec (${spec.clause}, mode=[Sorted], partitions=${config.partitions}):\n${recording.plan}`,
      );
    }
    const childId = windowNode.children[0];
    const childNode = recording.nodes.find((n) => n.node === childId);
    if (
      !childNode ||
      childNode.name !== "SortExec" ||
      childNode.partitions !== config.partitions
    ) {
      throw new Error(
        `Expected SortExec child feeding BoundedWindowAggExec:\n${recording.plan}`,
      );
    }

    super({
      status: "running",
      lanes: Array.from({ length: config.partitions }, () => ({
        readBatches: 0,
        readRows: 0,
        emittedBatches: 0,
        emittedRows: 0,
        input: [],
        output: [],
        latestInput: [],
        latestOutput: [],
        retained: { kind: "empty" },
        closedGroups: [],
        inputEnded: false,
        ended: false,
      })),
    });

    this.config = config;
    this.version = recording.engineVersion;
    this.sql = sql;
    this.frameClause = spec.clause;
    this.frameLabel = spec.label;
    this.inputs = Array.from({ length: config.partitions }, () => []);

    const relevantPolls = completedPolls(recording).filter(
      (poll) => poll.node === childId || poll.node === windowId,
    );
    const seenInputIds: string[] = [];

    for (let p = 0; p < config.partitions; p++) {
      const lane = this.state.lanes[p];
      const partitionPolls = relevantPolls.filter(
        (poll) => poll.partition === p,
      );
      let ticks = 10;
      let inputEnded = false;
      let ended = false;
      const receivedAll: WindowInputRow[] = [];
      let emittedCount = 0;
      let winColName: string | null = null;

      for (const poll of partitionPolls) {
        if (poll.result === "error") {
          throw new Error(
            `DataFusion BoundedWindowAggExec failed: ${poll.error ?? "unknown error"}`,
          );
        }
        if (ended || (poll.node === childId && inputEnded)) {
          throw new Error(`Unexpected window poll after stream end in P${p}`);
        }

        if (poll.node === childId) {
          if (poll.result === "end") {
            inputEnded = true;
            const at = ticks / 10;
            ticks += 4;
            this.schedule(at, () => {
              lane.inputEnded = true;
              const lastGrp = lane.input.flat().at(-1)?.grp;
              if (
                lane.emittedRows === lane.readRows &&
                lastGrp &&
                !lane.closedGroups.includes(lastGrp)
              ) {
                lane.closedGroups.push(lastGrp);
                lane.retained = { kind: "empty" };
              }
              this.record("input end", p);
            });
          } else {
            const batch = parseInputBatch(poll.rows);
            for (const row of batch) {
              const prev = receivedAll.at(-1);
              if (
                prev &&
                (row.grp < prev.grp ||
                  (row.grp === prev.grp && row.ts < prev.ts))
              ) {
                throw new Error(
                  `BoundedWindowAggExec input in P${p} is not sorted by (grp, ts)`,
                );
              }
              receivedAll.push(row);
              seenInputIds.push(row.id);
            }
            this.inputs[p].push(batch);
            const at = ticks / 10;
            ticks += 10;
            this.schedule(at, () => {
              const prevRows = lane.input.flat();
              const prevGrp = prevRows.at(-1)?.grp;
              lane.input.push(batch);
              lane.readBatches += 1;
              lane.readRows += batch.length;
              lane.latestInput = batch;
              const allSoFar = lane.input.flat();
              const distinctGrps: string[] = [];
              for (const r of allSoFar) {
                if (!distinctGrps.includes(r.grp)) distinctGrps.push(r.grp);
              }
              if (prevGrp && distinctGrps.at(-1) !== prevGrp) {
                for (const g of distinctGrps.slice(0, -1)) {
                  if (!lane.closedGroups.includes(g)) lane.closedGroups.push(g);
                }
              }
              this.record(
                "input",
                p,
                batch.map((r) => r.id),
              );
            });
          }
        } else if (poll.result === "end") {
          if (!inputEnded || emittedCount !== receivedAll.length) {
            throw new Error(
              `Premature BoundedWindowAggExec output end in P${p}`,
            );
          }
          ended = true;
          const at = ticks / 10;
          this.schedule(at, () => {
            lane.ended = true;
            lane.retained = { kind: "empty" };
            this.record("output end", p);
            if (this.state.lanes.every((l) => l.ended)) this.complete();
          });
        } else {
          const outRows = poll.rows;
          if (!outRows?.length) {
            throw new Error(`Empty BoundedWindowAggExec output batch in P${p}`);
          }
          if (winColName === null) {
            const extraKeys = Object.keys(outRows[0]).filter(
              (k) => k !== "grp" && k !== "ts" && k !== "val",
            );
            if (extraKeys.length !== 1) {
              throw new Error(
                "Expected exactly one appended window column in BoundedWindowAggExec output",
              );
            }
            winColName = extraKeys[0];
          }
          const validatedBatch: WindowOutputRow[] = [];
          for (const raw of outRows) {
            const expectedRow = receivedAll[emittedCount];
            if (!expectedRow) {
              throw new Error(
                `BoundedWindowAggExec emitted more rows than received in P${p}`,
              );
            }
            if (
              raw.grp !== expectedRow.grp ||
              raw.ts !== String(expectedRow.ts) ||
              raw.val !==
                (expectedRow.val === null ? null : String(expectedRow.val))
            ) {
              throw new Error(
                `BoundedWindowAggExec output row order mismatch in P${p}`,
              );
            }
            const groupRows = receivedAll.filter(
              (r) => r.grp === expectedRow.grp,
            );
            const idxInGroup = groupRows.findIndex(
              (r) => r.id === expectedRow.id,
            );
            const { winSum, frameIds } = computeFrame(
              groupRows,
              idxInGroup,
              config.frame,
            );
            const actualWin = raw[winColName];
            const expectedWinStr = winSum === null ? null : String(winSum);
            if (actualWin !== expectedWinStr) {
              throw new Error(
                `Unexpected window sum for ${expectedRow.id}: expected ${expectedWinStr}, got ${actualWin}`,
              );
            }
            validatedBatch.push({ ...expectedRow, winSum, frameIds });
            emittedCount += 1;
          }

          const at = ticks / 10;
          ticks += 20;
          this.schedule(at, () => {
            lane.output.push(validatedBatch);
            lane.emittedBatches += 1;
            lane.emittedRows += validatedBatch.length;
            lane.latestOutput = validatedBatch;

            const allReceived = lane.input.flat();
            const activeGrp = allReceived.at(-1)?.grp;
            if (lane.inputEnded && lane.emittedRows === lane.readRows) {
              if (activeGrp && !lane.closedGroups.includes(activeGrp)) {
                lane.closedGroups.push(activeGrp);
              }
              lane.retained = { kind: "empty" };
            } else if (config.frame === "2-preceding" && activeGrp) {
              const activeRows = allReceived.filter((r) => r.grp === activeGrp);
              lane.retained = {
                kind: "sliding",
                grp: activeGrp,
                rows: activeRows.slice(-2),
              };
            } else if (config.frame === "running" && activeGrp) {
              const activeRows = allReceived.filter((r) => r.grp === activeGrp);
              lane.retained = {
                kind: "running",
                grp: activeGrp,
                sum: sumValues(activeRows),
                count: activeRows.length,
              };
            } else if (config.frame === "1-following") {
              const waiting = allReceived.slice(lane.emittedRows);
              if (!waiting.length) {
                lane.retained = { kind: "empty" };
              } else {
                const waitGrp = waiting[0].grp;
                const grpRows = allReceived.filter((r) => r.grp === waitGrp);
                const firstWaitIdx = grpRows.findIndex(
                  (r) => r.id === waiting[0].id,
                );
                const context =
                  firstWaitIdx > 0 ? [grpRows[firstWaitIdx - 1]] : [];
                lane.retained = {
                  kind: "lookahead",
                  grp: waitGrp,
                  waiting,
                  context,
                };
              }
            }
            this.record(
              "output",
              p,
              validatedBatch.map((r) => r.id),
            );
          });
        }
      }

      if (!inputEnded || !ended || emittedCount !== receivedAll.length) {
        throw new Error(`Incomplete BoundedWindowAggExec recording in P${p}`);
      }
    }

    const expectedIds = SOURCE_BATCHES.flat()
      .map((r) => `${r.grp}${r.ts}`)
      .sort();
    if (
      seenInputIds.length !== expectedIds.length ||
      [...seenInputIds].sort().some((id, i) => id !== expectedIds[i])
    ) {
      throw new Error(
        "BoundedWindowAggExec recording did not conserve all supplied rows",
      );
    }
  }
}

export const buildBoundedWindowRun = (
  engine: DataFusion,
  config: BoundedWindowConfig,
) => runLesson(new BoundedWindowRun(engine, config));

export type BoundedWindowRunResult = ReturnType<typeof buildBoundedWindowRun>;
