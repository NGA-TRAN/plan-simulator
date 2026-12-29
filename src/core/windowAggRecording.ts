import {
  completedPolls,
  type DataFusion,
  type DataFusionOptions,
  type RecordedRow,
} from "./datafusionRecording.ts";
import { integer, type LessonEvent, type LessonState } from "./lessonTrace.ts";

export type WindowOperatorName = "WindowAggExec" | "BoundedWindowAggExec";

export type WindowModeId =
  | "full-sum-partition"
  | "full-sum-all"
  | "ntile-partition"
  | "bounded-sum-running"
  | "bounded-row-number"
  | "bounded-rank";

export type WindowModeSpec = {
  id: WindowModeId;
  label: string;
  clause: string;
  columnLabel: string;
  operator: WindowOperatorName;
  partitioned: boolean;
  sql: string;
};

export const WINDOW_MODES: readonly WindowModeSpec[] = [
  {
    id: "full-sum-partition",
    label: "SUM(amount) OVER (PARTITION BY dept) · WindowAggExec",
    clause: "SUM(amount) OVER (PARTITION BY dept)",
    columnLabel: "total",
    operator: "WindowAggExec",
    partitioned: true,
    sql: "SELECT id, dept, amount, SUM(amount) OVER (PARTITION BY dept) AS win_val FROM sales",
  },
  {
    id: "full-sum-all",
    label: "SUM(amount) OVER () · WindowAggExec",
    clause: "SUM(amount) OVER ()",
    columnLabel: "total",
    operator: "WindowAggExec",
    partitioned: false,
    sql: "SELECT id, dept, amount, SUM(amount) OVER () AS win_val FROM sales",
  },
  {
    id: "ntile-partition",
    label: "NTILE(2) OVER (PARTITION BY dept ORDER BY id) · WindowAggExec",
    clause: "NTILE(2) OVER (PARTITION BY dept ORDER BY id)",
    columnLabel: "tile",
    operator: "WindowAggExec",
    partitioned: true,
    sql: "SELECT id, dept, amount, NTILE(2) OVER (PARTITION BY dept ORDER BY id) AS win_val FROM sales",
  },
  {
    id: "bounded-sum-running",
    label:
      "SUM(amount) OVER (PARTITION BY dept ORDER BY id ROWS ... CURRENT ROW) · BoundedWindowAggExec",
    clause:
      "SUM(amount) OVER (PARTITION BY dept ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)",
    columnLabel: "run_sum",
    operator: "BoundedWindowAggExec",
    partitioned: true,
    sql: "SELECT id, dept, amount, SUM(amount) OVER (PARTITION BY dept ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS win_val FROM sales",
  },
  {
    id: "bounded-row-number",
    label:
      "ROW_NUMBER() OVER (PARTITION BY dept ORDER BY id) · BoundedWindowAggExec",
    clause: "ROW_NUMBER() OVER (PARTITION BY dept ORDER BY id)",
    columnLabel: "rn",
    operator: "BoundedWindowAggExec",
    partitioned: true,
    sql: "SELECT id, dept, amount, ROW_NUMBER() OVER (PARTITION BY dept ORDER BY id) AS win_val FROM sales",
  },
  {
    id: "bounded-rank",
    label:
      "RANK() OVER (PARTITION BY dept ORDER BY amount) · BoundedWindowAggExec",
    clause: "RANK() OVER (PARTITION BY dept ORDER BY amount)",
    columnLabel: "rnk",
    operator: "BoundedWindowAggExec",
    partitioned: true,
    sql: "SELECT id, dept, amount, RANK() OVER (PARTITION BY dept ORDER BY amount) AS win_val FROM sales",
  },
] as const;

export type WindowAggConfig = {
  mode: WindowModeId;
  partitions: number;
};

export const DEFAULT_WINDOW_AGG: WindowAggConfig = {
  mode: "full-sum-partition",
  partitions: 1,
};

export type WindowInputRow = {
  id: number;
  dept: string;
  amount: number | null;
};

export type WindowOutputRow = WindowInputRow & {
  winValue: string | null;
};

export type WindowInputBatch = {
  at: number;
  number: number;
  rows: WindowInputRow[];
  ids: string[];
};

export type WindowOutputBatch = {
  at: number;
  number: number;
  rows: WindowOutputRow[];
  ids: string[];
};

export type WindowLaneState = {
  readBatches: number;
  readRows: number;
  buffered: WindowOutputRow[];
  latestEmitted: WindowOutputRow[];
  returned: number;
  inputEnded: boolean;
  computed: boolean;
  ended: boolean;
  partitionGroups: string[];
};

export type WindowAggState = LessonState & {
  lanes: WindowLaneState[];
};

const SOURCE_BATCHES: WindowInputRow[][] = [
  [
    { id: 1, dept: "A", amount: 20 },
    { id: 2, dept: "B", amount: 30 },
    { id: 3, dept: "A", amount: 20 },
  ],
  [
    { id: 4, dept: "A", amount: 10 },
    { id: 5, dept: "B", amount: null },
    { id: 6, dept: "A", amount: 40 },
  ],
];

export function modeSpec(mode: WindowModeId): WindowModeSpec {
  const spec = WINDOW_MODES.find((m) => m.id === mode);
  if (!spec) throw new Error(`Unsupported window mode: ${String(mode)}`);
  return spec;
}

export function windowAggQuery({ mode, partitions }: WindowAggConfig) {
  const spec = modeSpec(mode);
  integer(partitions, "Partitions", 1, 2);
  if (!spec.partitioned && partitions !== 1)
    throw new Error(
      "SUM(amount) OVER () requires SinglePartition (partitions must be 1)",
    );
  const options: DataFusionOptions = {
    targetPartitions: partitions,
    batchSize: 3,
    tables: {
      sales: {
        columns: [
          { name: "id", type: "int32", nullable: false },
          { name: "dept", type: "utf8", nullable: false },
          { name: "amount", type: "int32", nullable: true },
        ],
        partitions: [SOURCE_BATCHES],
      },
    },
  };
  return { sql: spec.sql, options, spec, supplied: SOURCE_BATCHES.flat() };
}

function parseInputRow(row: RecordedRow): WindowInputRow {
  const id = Number(row.id);
  if (!Number.isInteger(id) || typeof row.dept !== "string")
    throw new Error("Unexpected window input row schema");
  const amount = row.amount === null ? null : Number(row.amount);
  if (amount !== null && !Number.isInteger(amount))
    throw new Error("Unexpected window input amount value");
  return { id, dept: row.dept, amount };
}

function parseOutputRow(row: RecordedRow): WindowOutputRow {
  const base = parseInputRow(row);
  const extraKeys = Object.keys(row).filter(
    (k) => k !== "id" && k !== "dept" && k !== "amount",
  );
  if (extraKeys.length !== 1)
    throw new Error("Unexpected window output column count");
  return { ...base, winValue: row[extraKeys[0]] };
}

/** Independently compute expected window values for a partition's ordered rows. */
export function expectedWindowValues(
  mode: WindowModeId,
  rows: readonly WindowInputRow[],
): (string | null)[] {
  if (!rows.length) return [];
  const spec = modeSpec(mode);
  const groups: { start: number; end: number }[] = [];
  if (!spec.partitioned) {
    groups.push({ start: 0, end: rows.length });
  } else {
    let start = 0;
    for (let i = 1; i <= rows.length; i++) {
      if (i === rows.length || rows[i].dept !== rows[start].dept) {
        groups.push({ start, end: i });
        start = i;
      }
    }
  }

  const out: (string | null)[] = new Array(rows.length).fill(null);
  for (const { start, end } of groups) {
    const slice = rows.slice(start, end);
    const len = slice.length;
    if (mode === "full-sum-partition" || mode === "full-sum-all") {
      let hasValue = false;
      let sum = 0;
      for (const r of slice) {
        if (r.amount !== null) {
          sum += r.amount;
          hasValue = true;
        }
      }
      const val = hasValue ? String(sum) : null;
      for (let i = start; i < end; i++) out[i] = val;
    } else if (mode === "ntile-partition") {
      const buckets = 2;
      const baseSize = Math.floor(len / buckets);
      const remainder = len % buckets;
      let cursor = 0;
      for (let b = 1; b <= buckets; b++) {
        const count = baseSize + (b <= remainder ? 1 : 0);
        for (let k = 0; k < count && cursor < len; k++, cursor++) {
          out[start + cursor] = String(b);
        }
      }
    } else if (mode === "bounded-sum-running") {
      let hasValue = false;
      let sum = 0;
      for (let i = 0; i < len; i++) {
        const amt = slice[i].amount;
        if (amt !== null) {
          sum += amt;
          hasValue = true;
        }
        out[start + i] = hasValue ? String(sum) : null;
      }
    } else if (mode === "bounded-row-number") {
      for (let i = 0; i < len; i++) out[start + i] = String(i + 1);
    } else if (mode === "bounded-rank") {
      let rank = 1;
      for (let i = 0; i < len; i++) {
        if (i > 0 && slice[i].amount !== slice[i - 1].amount) rank = i + 1;
        out[start + i] = String(rank);
      }
    }
  }
  return out;
}

export function buildWindowAggRun(engine: DataFusion, config: WindowAggConfig) {
  const { sql, options, spec } = windowAggQuery(config);
  const recording = engine(sql, options);

  if (recording.engineVersion !== "56.0.0")
    throw new Error(
      `Expected DataFusion 56.0.0 recording, got ${recording.engineVersion ?? "unknown"}`,
    );

  const otherOperator: WindowOperatorName =
    spec.operator === "WindowAggExec"
      ? "BoundedWindowAggExec"
      : "WindowAggExec";
  const matchingWindows = recording.nodes.filter(
    (n) => n.name === spec.operator,
  );
  const otherWindows = recording.nodes.filter((n) => n.name === otherOperator);
  if (matchingWindows.length !== 1 || otherWindows.length !== 0)
    throw new Error(
      `Expected exactly one ${spec.operator} in the recorded plan:\n${recording.plan}`,
    );

  const windowNode = matchingWindows[0];
  if (
    windowNode.partitions !== config.partitions ||
    windowNode.children.length !== 1
  )
    throw new Error(
      `Unexpected ${spec.operator} partition count or child shape:\n${recording.plan}`,
    );
  const childNodeId = windowNode.children[0];
  if (!recording.nodes.some((n) => n.node === childNodeId))
    throw new Error("Missing child node for window operator");

  const polls = completedPolls(recording);
  for (const poll of polls) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
  }

  const laneCount = windowNode.partitions;
  const inputs: WindowInputBatch[][] = Array.from(
    { length: laneCount },
    () => [],
  );
  const outputs: WindowOutputBatch[][] = Array.from(
    { length: laneCount },
    () => [],
  );
  const initialLanes: WindowLaneState[] = Array.from(
    { length: laneCount },
    () => ({
      readBatches: 0,
      readRows: 0,
      buffered: [],
      latestEmitted: [],
      returned: 0,
      inputEnded: false,
      computed: false,
      ended: false,
      partitionGroups: [],
    }),
  );
  const initial: WindowAggState = {
    status: "running",
    lanes: structuredClone(initialLanes),
  };

  const steps: Omit<LessonEvent<WindowLaneState>, "sequence">[] = [];

  for (let p = 0; p < laneCount; p++) {
    const lanePolls = polls.filter(
      (e) =>
        e.partition === p &&
        (e.node === childNodeId || e.node === windowNode.node),
    );
    const lane = structuredClone(initialLanes[p]);
    let ticks = p * 2;
    const record = (duration: number, kind: string, ids: string[] = []) => {
      ticks += duration;
      steps.push({
        at: ticks / 10,
        kind,
        partition: p,
        ids,
        state: structuredClone(lane),
      });
      return ticks / 10;
    };

    const allInputRows: WindowInputRow[] = [];
    const allOutputRows: WindowOutputRow[] = [];
    let emittedCursor = 0;

    for (const poll of lanePolls) {
      if (lane.ended)
        throw new Error(`Unexpected poll after output end in P${p}`);

      if (poll.node === childNodeId) {
        if (lane.inputEnded)
          throw new Error(`Unexpected input poll after input end in P${p}`);
        if (poll.result === "end") {
          lane.inputEnded = true;
          record(6, "input end");

          if (spec.operator === "WindowAggExec" && allInputRows.length > 0) {
            const expected = expectedWindowValues(spec.id, allInputRows);
            lane.buffered = allInputRows.map((row, i) => ({
              ...row,
              winValue: expected[i],
            }));
            lane.computed = true;
            record(
              10,
              "compute",
              allInputRows.map((r) => String(r.id)),
            );
          }
          continue;
        }

        const rows = (poll.rows ?? []).map(parseInputRow);
        if (!rows.length) throw new Error(`Empty input batch in P${p}`);
        allInputRows.push(...rows);
        lane.readBatches++;
        lane.readRows += rows.length;
        for (const r of rows) {
          lane.buffered.push({ ...r, winValue: null });
          const groupKey = spec.partitioned ? r.dept : "ALL";
          if (!lane.partitionGroups.includes(groupKey))
            lane.partitionGroups.push(groupKey);
        }
        const ids = rows.map((r) => String(r.id));
        const at = record(12, "input", ids);
        inputs[p].push({ at, number: lane.readBatches, rows, ids });
      } else if (poll.node === windowNode.node) {
        if (poll.result === "end") {
          if (!lane.inputEnded)
            throw new Error(`Premature output end before input end in P${p}`);
          if (allOutputRows.length !== allInputRows.length)
            throw new Error(
              `Incomplete window output in P${p}: expected ${allInputRows.length} rows, got ${allOutputRows.length}`,
            );
          lane.ended = true;
          record(4, "output end");
          continue;
        }

        if (spec.operator === "WindowAggExec") {
          if (!lane.inputEnded)
            throw new Error(
              `WindowAggExec emitted output before input end in P${p}`,
            );
          if (outputs[p].length > 0)
            throw new Error(
              `WindowAggExec emitted multiple output batches in P${p}`,
            );
        }

        const outRows = (poll.rows ?? []).map(parseOutputRow);
        if (!outRows.length) throw new Error(`Empty output batch in P${p}`);
        if (emittedCursor + outRows.length > allInputRows.length)
          throw new Error(`Window output exceeded buffered input in P${p}`);

        for (let i = 0; i < outRows.length; i++) {
          const inp = allInputRows[emittedCursor + i];
          const out = outRows[i];
          if (
            out.id !== inp.id ||
            out.dept !== inp.dept ||
            out.amount !== inp.amount
          )
            throw new Error(
              `Unexpected window output row order or values in P${p}`,
            );
        }
        emittedCursor += outRows.length;
        allOutputRows.push(...outRows);

        if (spec.operator === "BoundedWindowAggExec") {
          lane.buffered = lane.buffered.slice(outRows.length);
          lane.latestEmitted = outRows;
          lane.computed = true;
        } else {
          lane.buffered = outRows;
          lane.latestEmitted = outRows;
        }
        lane.returned += outRows.length;
        const ids = outRows.map((r) => String(r.id));
        const at = record(10, "output", ids);
        outputs[p].push({
          at,
          number: outputs[p].length + 1,
          rows: outRows,
          ids,
        });
      }
    }

    if (!lane.inputEnded || !lane.ended)
      throw new Error(`Incomplete window recording in P${p}`);

    // Independently check every computed window value against SQL semantics.
    const expected = expectedWindowValues(spec.id, allInputRows);
    for (let i = 0; i < allOutputRows.length; i++) {
      if (allOutputRows[i].winValue !== expected[i])
        throw new Error(
          `Unexpected window output value in P${p} row ${i}: expected ${expected[i]}, got ${allOutputRows[i].winValue}`,
        );
    }
  }

  const lanes = structuredClone(initialLanes);
  const events: LessonEvent<WindowAggState>[] = steps
    .sort((a, b) => a.at - b.at || a.partition - b.partition)
    .map((step, i) => {
      lanes[step.partition] = step.state;
      return {
        ...step,
        sequence: i + 1,
        state: {
          lanes: structuredClone(lanes),
          status: lanes.every((l) => l.ended) ? "complete" : "running",
        },
      };
    });

  return {
    config,
    spec,
    operator: spec.operator,
    version: recording.engineVersion,
    sql,
    plan: recording.plan,
    initial,
    lanes: initialLanes,
    inputs,
    outputs,
    events,
    time: events.at(-1)?.at ?? 0,
  };
}

export type WindowAggRun = ReturnType<typeof buildWindowAggRun>;
