import {
  completedPolls,
  type DataFusion,
  type DataFusionOptions,
  type RecordedRow,
} from "./datafusionRecording.ts";
import {
  choice,
  integer,
  type LessonEvent,
  type LessonState,
} from "./lessonTrace.ts";

export const SORT_MERGE_JOIN_TYPES = [
  "Inner",
  "Left",
  "Right",
  "Full",
  "LeftSemi",
  "LeftAnti",
] as const;

export type SortMergeJoinType = (typeof SORT_MERGE_JOIN_TYPES)[number];

export type SortMergeJoinConfig = {
  joinType: SortMergeJoinType;
  nullsEqual: boolean;
  partitions: 2 | 3;
};

export const DEFAULT_SORT_MERGE_JOIN: SortMergeJoinConfig = {
  joinType: "Inner",
  nullsEqual: false,
  partitions: 2,
};

export type SortMergeInputRow = {
  k: number | null;
  /** Null when DataFusion's projection pushdown omits right payload columns in semi/anti joins. */
  v: string | null;
};

export type SortMergeJoinOutputRow = {
  lk: number | null;
  lv: string | null;
  rk: number | null;
  rv: string | null;
};

export type SortMergeInputBatch = {
  at: number;
  partition: number;
  side: "left" | "right";
  number: number;
  rows: SortMergeInputRow[];
  ids: string[];
};

export type SortMergeOutputBatch = {
  at: number;
  partition: number;
  number: number;
  rows: SortMergeJoinOutputRow[];
  ids: string[];
};

export type CursorComparison =
  | "idle"
  | "less"
  | "equal"
  | "greater"
  | "null-mismatch"
  | "left-only"
  | "right-only"
  | "done";

export type SortMergeLaneState = {
  leftReceived: SortMergeInputRow[];
  rightReceived: SortMergeInputRow[];
  leftCursor: number;
  rightCursor: number;
  leftEnded: boolean;
  rightEnded: boolean;
  bufferedKey: number | null;
  bufferedKeySet: boolean;
  bufferedGroup: SortMergeInputRow[];
  comparison: CursorComparison;
  comparisonNote: string;
  returned: number;
  ended: boolean;
};

export type SortMergeJoinState = LessonState & {
  activePartition: number | null;
  decision: string;
  lanes: SortMergeLaneState[];
};

const LEFT_ROWS: SortMergeInputRow[] = [
  { k: null, v: "Ln" },
  { k: 1, v: "L1" },
  { k: 2, v: "L2a" },
  { k: 2, v: "L2b" },
  { k: 4, v: "L4" },
  { k: 5, v: "L5" },
  { k: 7, v: "L7" },
];

const RIGHT_ROWS: SortMergeInputRow[] = [
  { k: null, v: "Rn" },
  { k: 2, v: "R2a" },
  { k: 2, v: "R2b" },
  { k: 3, v: "R3" },
  { k: 4, v: "R4" },
  { k: 6, v: "R6" },
  { k: 7, v: "R7" },
];

export function sortMergeProbeSide(
  joinType: SortMergeJoinType,
): "left" | "right" {
  return joinType === "Right" ? "right" : "left";
}

/** ASC NULLS FIRST comparator matching DataFusion's default SortOptions. */
export function compareAscNullsFirst(a: number | null, b: number | null) {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : 1;
}

export function sortMergeJoinQuery(config: SortMergeJoinConfig) {
  integer(config.partitions, "Partitions", 2, 3);
  choice(config.joinType, SORT_MERGE_JOIN_TYPES, "join type");
  if (typeof config.nullsEqual !== "boolean")
    throw new Error("nullsEqual must be a boolean");

  const predicate = config.nullsEqual
    ? "l.lk IS NOT DISTINCT FROM r.rk"
    : "l.lk = r.rk";
  const sql =
    config.joinType === "LeftSemi"
      ? `SELECT l.lk, l.lv FROM l WHERE EXISTS (SELECT 1 FROM r WHERE ${predicate})`
      : config.joinType === "LeftAnti"
        ? `SELECT l.lk, l.lv FROM l WHERE NOT EXISTS (SELECT 1 FROM r WHERE ${predicate})`
        : `SELECT l.lk, l.lv, r.rk, r.rv FROM l ${
            config.joinType === "Full"
              ? "FULL OUTER"
              : config.joinType.toUpperCase()
          } JOIN r ON ${predicate}`;

  const options: DataFusionOptions = {
    targetPartitions: config.partitions,
    batchSize: 3,
    tables: {
      l: {
        columns: [
          { name: "lk", type: "int32", nullable: true },
          { name: "lv", type: "utf8", nullable: false },
        ],
        batches: [LEFT_ROWS.map(({ k, v }) => ({ lk: k, lv: v }))],
      },
      r: {
        columns: [
          { name: "rk", type: "int32", nullable: true },
          { name: "rv", type: "utf8", nullable: false },
        ],
        batches: [RIGHT_ROWS.map(({ k, v }) => ({ rk: k, rv: v }))],
      },
    },
    config: {
      "datafusion.optimizer.prefer_hash_join": "false",
    },
  };
  return { sql, options };
}

function parseNullableInt(value: string | null | undefined, label: string) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^-?\d+$/.test(value))
    throw new Error(`Unexpected ${label} value: ${String(value)}`);
  return Number(value);
}

function parseInputBatch(
  rows: RecordedRow[] | undefined,
  keyCol: "lk" | "rk",
  valCol: "lv" | "rv",
  allowPrunedValue: boolean,
): SortMergeInputRow[] {
  if (!rows || !rows.length)
    throw new Error(`Unexpected empty ${keyCol} input batch`);
  return rows.map((row) => {
    const keys = Object.keys(row);
    if (allowPrunedValue && keys.length === 1 && keyCol in row) {
      return {
        k: parseNullableInt(row[keyCol], keyCol),
        v: null,
      };
    }
    if (
      keys.length !== 2 ||
      !(keyCol in row) ||
      typeof row[valCol] !== "string"
    )
      throw new Error(`Unexpected ${keyCol} input row shape`);
    return {
      k: parseNullableInt(row[keyCol], keyCol),
      v: row[valCol],
    };
  });
}

function parseOutputBatch(
  rows: RecordedRow[] | undefined,
  semiOrAnti: boolean,
): SortMergeJoinOutputRow[] {
  if (!rows || !rows.length) throw new Error("Unexpected empty output batch");
  return rows.map((row) => {
    if (semiOrAnti) {
      if (
        Object.keys(row).length !== 2 ||
        !("lk" in row) ||
        typeof row.lv !== "string"
      )
        throw new Error("Unexpected semi/anti output row shape");
      return {
        lk: parseNullableInt(row.lk, "lk"),
        lv: row.lv,
        rk: null,
        rv: null,
      };
    }
    if (
      Object.keys(row).length !== 4 ||
      !("lk" in row) ||
      !("lv" in row) ||
      !("rk" in row) ||
      !("rv" in row)
    )
      throw new Error("Unexpected join output row shape");
    return {
      lk: parseNullableInt(row.lk, "lk"),
      lv: row.lv,
      rk: parseNullableInt(row.rk, "rk"),
      rv: row.rv,
    };
  });
}

function keysMatch(
  a: number | null,
  b: number | null,
  nullsEqual: boolean,
): boolean {
  if (a === null || b === null) return nullsEqual && a === b;
  return a === b;
}

function expectedPartitionRows(
  left: SortMergeInputRow[],
  right: SortMergeInputRow[],
  joinType: SortMergeJoinType,
  nullsEqual: boolean,
): SortMergeJoinOutputRow[] {
  const out: SortMergeJoinOutputRow[] = [];
  if (joinType === "LeftSemi") {
    for (const l of left) {
      if (right.some((r) => keysMatch(l.k, r.k, nullsEqual)))
        out.push({ lk: l.k, lv: l.v, rk: null, rv: null });
    }
    return out;
  }
  if (joinType === "LeftAnti") {
    for (const l of left) {
      if (!right.some((r) => keysMatch(l.k, r.k, nullsEqual)))
        out.push({ lk: l.k, lv: l.v, rk: null, rv: null });
    }
    return out;
  }
  const matchedRight = new Set<number>();
  for (const l of left) {
    let matched = false;
    right.forEach((r, ri) => {
      if (keysMatch(l.k, r.k, nullsEqual)) {
        matched = true;
        matchedRight.add(ri);
        out.push({ lk: l.k, lv: l.v, rk: r.k, rv: r.v });
      }
    });
    if (!matched && (joinType === "Left" || joinType === "Full"))
      out.push({ lk: l.k, lv: l.v, rk: null, rv: null });
  }
  if (joinType === "Right" || joinType === "Full") {
    right.forEach((r, ri) => {
      if (!matchedRight.has(ri))
        out.push({ lk: null, lv: null, rk: r.k, rv: r.v });
    });
  }
  return out;
}

const outSig = (r: SortMergeJoinOutputRow) =>
  `${r.lk ?? "NULL"}:${r.lv ?? "∅"}|${r.rk ?? "NULL"}:${r.rv ?? "∅"}`;

const inSig = (r: SortMergeInputRow, includeVal: boolean) =>
  includeVal ? `${r.k ?? "NULL"}:${r.v ?? "∅"}` : `${r.k ?? "NULL"}`;

const fmtKey = (k: number | null) => (k === null ? "NULL" : String(k));
const fmtInput = (r: SortMergeInputRow) =>
  r.v ? `${fmtKey(r.k)}:${r.v}` : fmtKey(r.k);

function describeCompare(
  lane: SortMergeLaneState,
  batch: SortMergeJoinOutputRow[],
  probeSide: "left" | "right",
  nullsEqual: boolean,
  p: number,
) {
  const bufferedSide = probeSide === "left" ? "right" : "left";
  const bufferedSource =
    bufferedSide === "right" ? lane.rightReceived : lane.leftReceived;

  // Prefer the first matched pair in this output batch to highlight the key match and duplicate buffer.
  const matched = batch.find((r) => r.lv !== null && r.rv !== null);
  if (matched) {
    const key = matched.lk;
    const group = bufferedSource.filter((r) => keysMatch(key, r.k, nullsEqual));
    const lIdx = lane.leftReceived.findIndex((r) => r.v === matched.lv);
    const rIdx = lane.rightReceived.findIndex((r) => r.v === matched.rv);
    if (lIdx >= 0) lane.leftCursor = lIdx;
    if (rIdx >= 0) lane.rightCursor = rIdx;
    lane.bufferedKey = key;
    lane.bufferedKeySet = true;
    lane.bufferedGroup = group;
    lane.comparison = "equal";
    const groupText = group.map((r) => r.v ?? fmtKey(r.k)).join(", ");
    lane.comparisonNote =
      group.length > 1
        ? `k=${fmtKey(key)} matches · buffer ${bufferedSide} group [${groupText}]`
        : `k=${fmtKey(key)} matches (${matched.lv} × ${matched.rv})`;
    return `P${p}: ${lane.comparisonNote}, then emit ${batch.length} ${batch.length === 1 ? "row" : "rows"}.`;
  }

  // Semi / Anti / outer-only output batch.
  const first = batch[0];
  if (first.lv !== null) {
    const lIdx = lane.leftReceived.findIndex((r) => r.v === first.lv);
    if (lIdx >= 0) lane.leftCursor = lIdx;
    const rRow = lane.rightReceived[lane.rightCursor];
    const group = bufferedSource.filter(
      (r) => first.lk !== null && keysMatch(first.lk, r.k, nullsEqual),
    );
    lane.bufferedKey = group.length ? first.lk : null;
    lane.bufferedKeySet = group.length > 0;
    lane.bufferedGroup = group;
    if (first.lk === null && !nullsEqual && rRow?.k === null) {
      lane.comparison = "null-mismatch";
      lane.comparisonNote = `NULL ≠ NULL under = · ${first.lv} is unmatched`;
    } else if (group.length > 0) {
      lane.comparison = "equal";
      lane.comparisonNote = `k=${fmtKey(first.lk)} found on right · keep ${first.lv}`;
    } else {
      lane.comparison = "left-only";
      lane.comparisonNote = `k=${fmtKey(first.lk)} has no right match · emit ${first.lv}`;
    }
    return `P${p}: ${lane.comparisonNote}.`;
  }

  // Right-only unmatched batch (Right or Full outer join).
  const rIdx = lane.rightReceived.findIndex((r) => r.v === first.rv);
  if (rIdx >= 0) lane.rightCursor = rIdx;
  const lRow = lane.leftReceived[lane.leftCursor];
  lane.bufferedKey = null;
  lane.bufferedKeySet = false;
  lane.bufferedGroup = [];
  if (first.rk === null && !nullsEqual && lRow?.k === null) {
    lane.comparison = "null-mismatch";
    lane.comparisonNote = `NULL ≠ NULL under = · ${first.rv} is unmatched`;
  } else {
    lane.comparison = "right-only";
    lane.comparisonNote = `k=${fmtKey(first.rk)} has no left match · emit ${first.rv}`;
  }
  return `P${p}: ${lane.comparisonNote}.`;
}

function advanceCursorsAfterOutput(
  lane: SortMergeLaneState,
  batch: SortMergeJoinOutputRow[],
) {
  const last = batch[batch.length - 1];
  if (last.lv !== null) {
    const idx = lane.leftReceived.findIndex((r) => r.v === last.lv);
    if (idx >= 0) lane.leftCursor = Math.max(lane.leftCursor, idx);
  }
  if (last.rv !== null) {
    const idx = lane.rightReceived.findIndex((r) => r.v === last.rv);
    if (idx >= 0) lane.rightCursor = Math.max(lane.rightCursor, idx);
  }
}

export function buildSortMergeJoinRun(
  engine: DataFusion,
  config: SortMergeJoinConfig,
) {
  const { sql, options } = sortMergeJoinQuery(config);
  const recording = engine(sql, options);
  if (recording.engineVersion !== "56.0.0")
    throw new Error(
      `Expected DataFusion 56.0.0 recording, got ${recording.engineVersion ?? "unknown"}`,
    );

  const smjMatches = recording.nodes.filter(
    (node) => node.name === "SortMergeJoinExec",
  );
  if (smjMatches.length !== 1)
    throw new Error(
      `Expected one SortMergeJoinExec in the recorded plan, found ${smjMatches.length}:\n${recording.plan}`,
    );
  const smj = smjMatches[0];
  if (smj.node !== recording.nodes[recording.nodes.length - 1].node)
    throw new Error(
      `Expected SortMergeJoinExec as the plan root:\n${recording.plan}`,
    );
  if (smj.partitions !== config.partitions || smj.children.length !== 2)
    throw new Error(
      `Unexpected SortMergeJoinExec topology:\n${recording.plan}`,
    );

  const expectedType = `join_type=${config.joinType}`;
  const hasNullsEqual = smj.display.includes("NullsEqual: true");
  if (
    !smj.display.includes(expectedType) ||
    !smj.display.includes("on=[(lk@0, rk@0)]") ||
    hasNullsEqual !== config.nullsEqual
  )
    throw new Error(
      `SortMergeJoinExec display does not match requested settings (${expectedType}, nullsEqual=${config.nullsEqual}):\n${smj.display}`,
    );

  const [leftSortId, rightSortId] = smj.children;
  const leftSort = recording.nodes.find((n) => n.node === leftSortId);
  const rightSort = recording.nodes.find((n) => n.node === rightSortId);
  if (
    leftSort?.name !== "SortExec" ||
    rightSort?.name !== "SortExec" ||
    leftSort.partitions !== config.partitions ||
    rightSort.partitions !== config.partitions ||
    leftSort.sort?.exprs[0]?.name !== "lk" ||
    leftSort.sort?.exprs[0]?.descending !== false ||
    rightSort.sort?.exprs[0]?.name !== "rk" ||
    rightSort.sort?.exprs[0]?.descending !== false
  )
    throw new Error(
      `Expected ascending SortExec inputs for SortMergeJoinExec:\n${recording.plan}`,
    );

  const probeSide = sortMergeProbeSide(config.joinType);
  const semiOrAnti =
    config.joinType === "LeftSemi" || config.joinType === "LeftAnti";

  const makeLane = (): SortMergeLaneState => ({
    leftReceived: [],
    rightReceived: [],
    leftCursor: 0,
    rightCursor: 0,
    leftEnded: false,
    rightEnded: false,
    bufferedKey: null,
    bufferedKeySet: false,
    bufferedGroup: [],
    comparison: "idle",
    comparisonNote: "Waiting for sorted inputs",
    returned: 0,
    ended: false,
  });

  const state: SortMergeJoinState = {
    status: "running",
    activePartition: null,
    decision:
      "Both sides are hash-partitioned and sorted in ASC NULLS FIRST order before SortMergeJoinExec reads them.",
    lanes: Array.from({ length: config.partitions }, makeLane),
  };
  const initial = structuredClone(state);
  const inputs = Array.from({ length: config.partitions }, () => ({
    left: [] as SortMergeInputBatch[],
    right: [] as SortMergeInputBatch[],
  }));
  const outputs = Array.from(
    { length: config.partitions },
    (): SortMergeOutputBatch[] => [],
  );
  const events: LessonEvent<SortMergeJoinState>[] = [];

  let ticks = 0;
  const record = (kind: string, partition: number, ids: string[] = []) => {
    events.push({
      kind,
      partition,
      at: ticks / 10,
      sequence: events.length + 1,
      ids,
      state: structuredClone(state),
    });
  };

  for (const poll of completedPolls(recording)) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    if (
      poll.node !== leftSortId &&
      poll.node !== rightSortId &&
      poll.node !== smj.node
    )
      continue;
    const p = poll.partition;
    const lane = state.lanes[p];
    if (!lane || lane.ended)
      throw new Error(`Invalid SortMergeJoinExec poll on P${p}`);
    state.activePartition = p;

    if (poll.node === leftSortId || poll.node === rightSortId) {
      const side = poll.node === leftSortId ? "left" : "right";
      const ended = side === "left" ? lane.leftEnded : lane.rightEnded;
      if (ended) throw new Error(`Unexpected ${side} read after EOF on P${p}`);

      if (poll.result === "end") {
        ticks += 4;
        if (side === "left") lane.leftEnded = true;
        else lane.rightEnded = true;
        state.decision = `P${p}: ${side} sorted stream ended.`;
        record(`${side} end`, p);
        continue;
      }

      ticks += 10;
      const rows =
        side === "left"
          ? parseInputBatch(poll.rows, "lk", "lv", false)
          : parseInputBatch(poll.rows, "rk", "rv", semiOrAnti);
      const received = side === "left" ? lane.leftReceived : lane.rightReceived;
      for (const row of rows) {
        const prev = received[received.length - 1];
        if (prev && compareAscNullsFirst(prev.k, row.k) > 0)
          throw new Error(
            `Out-of-order ${side} input on P${p}: ${fmtKey(prev.k)} before ${fmtKey(row.k)}`,
          );
        received.push(row);
      }
      const batch: SortMergeInputBatch = {
        at: ticks / 10,
        partition: p,
        side,
        number: inputs[p][side].length + 1,
        rows,
        ids: rows.map((r, i) => r.v ?? `${side}-${p}-${i}-${fmtKey(r.k)}`),
      };
      inputs[p][side].push(batch);
      if (lane.leftReceived.length && lane.rightReceived.length) {
        const lHead = lane.leftReceived[lane.leftCursor];
        const rHead = lane.rightReceived[lane.rightCursor];
        if (lHead && rHead) {
          if (lHead.k === null && rHead.k === null && !config.nullsEqual) {
            lane.comparison = "null-mismatch";
            lane.comparisonNote = `NULL ≠ NULL under =`;
          } else {
            const cmp = compareAscNullsFirst(lHead.k, rHead.k);
            lane.comparison = cmp < 0 ? "less" : cmp > 0 ? "greater" : "equal";
            lane.comparisonNote = `Compare lk=${fmtKey(lHead.k)} ${cmp < 0 ? "<" : cmp > 0 ? ">" : "="} rk=${fmtKey(rHead.k)}`;
          }
        }
      }
      state.decision = `P${p}: read sorted ${side} batch B${batch.number} (${rows.map(fmtInput).join(", ")}).`;
      record(`${side} input`, p, batch.ids);
      continue;
    }

    // SortMergeJoinExec output poll.
    if (poll.result === "end") {
      ticks += 4;
      lane.ended = true;
      lane.leftCursor = lane.leftReceived.length;
      lane.rightCursor = lane.rightReceived.length;
      lane.bufferedKey = null;
      lane.bufferedKeySet = false;
      lane.bufferedGroup = [];
      lane.comparison = "done";
      lane.comparisonNote = `Complete · ${lane.returned} ${lane.returned === 1 ? "row" : "rows"} emitted`;
      const allEnded = state.lanes.every((l) => l.ended);
      if (allEnded) state.status = "complete";
      state.decision = allEnded
        ? "Every partition finished scanning its sorted streams and released its key buffer."
        : `P${p}: finished joining sorted streams (${lane.returned} ${lane.returned === 1 ? "row" : "rows"} returned).`;
      record("output end", p);
      continue;
    }

    const rows = parseOutputBatch(poll.rows, semiOrAnti);
    ticks += 6;
    state.decision = describeCompare(
      lane,
      rows,
      probeSide,
      config.nullsEqual,
      p,
    );
    record(
      "compare",
      p,
      rows.map((r) => `${r.lv ?? "∅"}-${r.rv ?? "∅"}`),
    );

    ticks += 10;
    lane.returned += rows.length;
    advanceCursorsAfterOutput(lane, rows);
    const outBatch: SortMergeOutputBatch = {
      at: ticks / 10,
      partition: p,
      number: outputs[p].length + 1,
      rows,
      ids: rows.map((r) => `${r.lv ?? "∅"}-${r.rv ?? "∅"}`),
    };
    outputs[p].push(outBatch);
    state.decision = `P${p}: emitted output batch B${outBatch.number} (${rows.length} ${rows.length === 1 ? "row" : "rows"}).`;
    record("output", p, outBatch.ids);
  }

  if (state.status !== "complete" || state.lanes.some((l) => !l.ended))
    throw new Error(
      "Incomplete SortMergeJoinExec recording: missing output end",
    );

  // Validate multiset conservation of supplied inputs across all partitions.
  const actualLeft = inputs
    .flatMap((p) => p.left.flatMap((b) => b.rows))
    .map((r) => inSig(r, true))
    .sort();
  const expectedLeft = LEFT_ROWS.map((r) => inSig(r, true)).sort();
  if (
    actualLeft.length !== expectedLeft.length ||
    actualLeft.some((s, i) => s !== expectedLeft[i])
  )
    throw new Error("Recorded left SortExec inputs mismatch supplied table");

  const actualRight = inputs
    .flatMap((p) => p.right.flatMap((b) => b.rows))
    .map((r) => inSig(r, !semiOrAnti))
    .sort();
  const expectedRight = RIGHT_ROWS.map((r) => inSig(r, !semiOrAnti)).sort();
  if (
    actualRight.length !== expectedRight.length ||
    actualRight.some((s, i) => s !== expectedRight[i])
  )
    throw new Error("Recorded right SortExec inputs mismatch supplied table");

  // Validate each partition's output rows against the relational oracle.
  for (let p = 0; p < config.partitions; p++) {
    const leftRows = inputs[p].left.flatMap((b) => b.rows);
    const rightRows = inputs[p].right.flatMap((b) => b.rows);
    const expected = expectedPartitionRows(
      leftRows,
      rightRows,
      config.joinType,
      config.nullsEqual,
    )
      .map(outSig)
      .sort();
    const actual = outputs[p]
      .flatMap((b) => b.rows)
      .map(outSig)
      .sort();
    if (
      actual.length !== expected.length ||
      actual.some((s, i) => s !== expected[i])
    )
      throw new Error(
        `SortMergeJoinExec output mismatch on P${p}: expected [${expected.join(", ")}], got [${actual.join(", ")}]`,
      );
  }

  return {
    config,
    version: recording.engineVersion,
    sql,
    plan: recording.plan,
    probeSide,
    semiOrAnti,
    initial,
    events,
    inputs,
    outputs,
    time: ticks / 10,
  };
}

export type SortMergeJoinRun = ReturnType<typeof buildSortMergeJoinRun>;
