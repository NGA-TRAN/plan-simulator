import { choice, integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  workingAt,
  type PlanBatch,
  type PlanRow,
  type PlanStream,
} from "./planStream.ts";
import { SORT_DIRECTIONS, type SortConfig } from "./sort.ts";
import {
  SORT_MERGE_JOIN_TYPES,
  sortMergeProbeSide,
  type SortMergeJoinType,
} from "./sortMergeJoinRecording.ts";

type JoinInput = { key: string; columns: readonly string[] };
type JoinKey = string | number | null;
type Field = { name: string; left: boolean };

export type SortMergeJoinPlan = {
  partitions: number;
  type: SortMergeJoinType;
  nullsEqual: boolean;
  left: JoinInput;
  right: JoinInput;
  /** Both sides use the same physical type. Defaults to int32. */
  keyType?: "int32" | "utf8";
  /** Sort direction shared by both inputs. Defaults to asc. */
  direction?: SortConfig["direction"];
  /** Null placement shared by both inputs. Defaults to true (DataFusion SMJ default: ASC NULLS FIRST). */
  nullsFirst?: boolean;
  /** Zero-based positions in the join-type-specific output schema. */
  projection?: readonly number[];
};

export type SortMergeJoinStream = {
  left: PlanStream;
  right: PlanStream;
  outputBatchSize: number;
};

type TimedRow = { at: number; row: PlanRow; key: JoinKey };
type BufferedWindow = {
  start: number;
  end: number;
  key: JoinKey;
  rows: PlanRow[];
};

function compareKeys(
  a: JoinKey,
  b: JoinKey,
  direction: SortConfig["direction"],
  nullsFirst: boolean,
): number {
  if (a === b) return 0;
  if (a === null) return nullsFirst ? -1 : 1;
  if (b === null) return nullsFirst ? 1 : -1;
  const cmp =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a) < String(b)
        ? -1
        : 1;
  return direction === "asc" ? cmp : -cmp;
}

function outputFields(plan: SortMergeJoinPlan): Field[] {
  checkOptions(
    plan,
    [
      "partitions",
      "type",
      "nullsEqual",
      "left",
      "right",
      "keyType",
      "direction",
      "nullsFirst",
      "projection",
    ],
    "sort-merge join",
  );
  checkPartitions(plan.partitions);
  choice(plan.type, SORT_MERGE_JOIN_TYPES, "sort-merge join type");
  if (typeof plan.nullsEqual !== "boolean")
    throw new Error("Missing NULL equality policy");
  if (plan.keyType !== undefined)
    choice(plan.keyType, ["int32", "utf8"], "join key type");
  if (plan.direction !== undefined)
    choice(plan.direction, SORT_DIRECTIONS, "sort direction");
  if (plan.nullsFirst !== undefined && typeof plan.nullsFirst !== "boolean")
    throw new Error("Expected boolean nullsFirst");

  for (const side of [plan.left, plan.right]) {
    checkOptions(side, ["key", "columns"], "join input");
    const { key, columns } = side;
    if (
      !Array.isArray(columns) ||
      columns.some((c) => !c?.trim()) ||
      new Set(columns).size !== columns.length ||
      !columns.includes(key)
    )
      throw new Error("Expected distinct join input columns including the key");
  }

  const semiOrAnti = plan.type === "LeftSemi" || plan.type === "LeftAnti";
  const schema: Field[] = plan.left.columns.map((name) => ({
    name,
    left: true,
  }));
  if (!semiOrAnti) {
    for (const name of plan.right.columns) schema.push({ name, left: false });
  }

  if (plan.projection !== undefined && !Array.isArray(plan.projection))
    throw new Error("Expected join projection indices");
  const fields =
    plan.projection === undefined
      ? schema
      : Array.from(plan.projection, (i) => {
          integer(i, "Join projection index", 0, schema.length - 1);
          return schema[i];
        });
  if (new Set(fields.map((f) => f.name)).size !== fields.length)
    throw new Error(
      "Ambiguous join output columns; supply distinct field names",
    );
  return fields;
}

function joinedRow(
  plan: SortMergeJoinPlan,
  fields: Field[],
  left: PlanRow | null,
  right: PlanRow | null,
): PlanRow {
  const cells = Object.fromEntries(
    fields.map(({ name, left: fromLeft }) => [
      name,
      (fromLeft ? left : right)?.cells[name] ?? null,
    ]),
  );
  if (plan.type === "LeftSemi" || plan.type === "LeftAnti") {
    return { ...left!, cells };
  }
  return {
    id: JSON.stringify([left?.id ?? null, right?.id ?? null]),
    cells,
    lineage: [left, right].flatMap((r) => (r ? (r.lineage ?? [r.id]) : [])),
  };
}

function checkRowKey(
  row: PlanRow,
  side: JoinInput,
  keyType: "int32" | "utf8",
  nullsEqual: boolean,
  p: number,
  placement: Map<JoinKey, number>,
): JoinKey {
  if (Object.keys(row.cells).length !== side.columns.length)
    throw new Error(`Unexpected join columns in ${row.id}`);
  for (const name of side.columns) {
    const value = row.cells[name];
    if (
      !Object.hasOwn(row.cells, name) ||
      (value !== null && typeof value !== "string" && !Number.isFinite(value))
    )
      throw new Error(`Invalid join column ${name}`);
  }
  const key = row.cells[side.key];
  if (key !== null) {
    if (keyType === "int32") {
      if (typeof key !== "number")
        throw new Error(`Expected nullable Int32 key ${side.key}`);
      integer(key, `Int32 key ${side.key}`, -2147483648, 2147483647);
    } else if (typeof key !== "string") {
      throw new Error(`Expected nullable Utf8 key ${side.key}`);
    }
  }
  if (key !== null || nullsEqual) {
    if (placement.has(key) && placement.get(key) !== p)
      throw new Error("Equal join keys must be in the same partition");
    placement.set(key, p);
  }
  return key;
}

function mergePartition(
  plan: SortMergeJoinPlan,
  fields: Field[],
  p: number,
  leftRows: TimedRow[],
  rightRows: TimedRow[],
  leftEndAt: number,
  rightEndAt: number,
  outputBatchSize: number,
  direction: SortConfig["direction"],
  nullsFirst: boolean,
) {
  const emitUnmatchedLeft =
    plan.type === "Left" || plan.type === "Full" || plan.type === "LeftAnti";
  const emitUnmatchedRight = plan.type === "Right" || plan.type === "Full";
  const probeSide = sortMergeProbeSide(plan.type);

  const outputs: PlanBatch[] = [];
  const emitted: { at: number; row: PlanRow }[] = [];
  const buffers: BufferedWindow[] = [];
  let building: PlanRow[] = [];
  let at = 0;

  const flush = () => {
    if (!building.length) return;
    outputs.push({
      id: `P${p}-B${outputs.length + 1}`,
      at,
      rows: building,
    });
    building = [];
  };

  const pushRow = (left: PlanRow | null, right: PlanRow | null) => {
    const row = joinedRow(plan, fields, left, right);
    emitted.push({ at, row });
    building.push(row);
    if (building.length === outputBatchSize) flush();
  };

  let li = 0;
  let ri = 0;

  while (li < leftRows.length && ri < rightRows.length) {
    const l = leftRows[li];
    const r = rightRows[ri];
    at = Math.max(at, l.at, r.at);
    const cmp = compareKeys(l.key, r.key, direction, nullsFirst);

    if (cmp < 0) {
      if (emitUnmatchedLeft) pushRow(l.row, null);
      li++;
      continue;
    }
    if (cmp > 0) {
      if (emitUnmatchedRight) pushRow(null, r.row);
      ri++;
      continue;
    }

    // Equal keys: handle NULL != NULL when nullsEqual is false.
    if (l.key === null && !plan.nullsEqual) {
      if (emitUnmatchedLeft) pushRow(l.row, null);
      li++;
      continue;
    }

    // Collect contiguous key group on both sides.
    const key = l.key;
    let lEnd = li + 1;
    while (lEnd < leftRows.length && leftRows[lEnd].key === key) lEnd++;
    let rEnd = ri + 1;
    while (rEnd < rightRows.length && rightRows[rEnd].key === key) rEnd++;

    const leftGroup = leftRows.slice(li, lEnd);
    const rightGroup = rightRows.slice(ri, rEnd);
    const bufferedRows =
      probeSide === "right"
        ? leftGroup.map((entry) => entry.row)
        : rightGroup.map((entry) => entry.row);
    const groupStart = at;

    if (plan.type === "LeftSemi") {
      for (const lr of leftGroup) {
        at = Math.max(at, lr.at, rightGroup[0].at);
        pushRow(lr.row, null);
      }
    } else if (plan.type === "LeftAnti") {
      at = Math.max(at, leftGroup[leftGroup.length - 1].at, rightGroup[0].at);
    } else if (probeSide === "right") {
      for (const rr of rightGroup) {
        for (const lr of leftGroup) {
          at = Math.max(at, rr.at, lr.at);
          pushRow(lr.row, rr.row);
        }
      }
    } else {
      for (const lr of leftGroup) {
        for (const rr of rightGroup) {
          at = Math.max(at, lr.at, rr.at);
          pushRow(lr.row, rr.row);
        }
      }
    }

    buffers.push({ start: groupStart, end: at, key, rows: bufferedRows });
    li = lEnd;
    ri = rEnd;
  }

  // Drain any remaining rows on the open side.
  if (li < leftRows.length) {
    at = Math.max(at, rightEndAt);
    if (emitUnmatchedLeft) {
      for (; li < leftRows.length; li++) {
        at = Math.max(at, leftRows[li].at);
        pushRow(leftRows[li].row, null);
      }
      at = Math.max(at, leftEndAt);
    }
  } else if (ri < rightRows.length) {
    at = Math.max(at, leftEndAt);
    if (emitUnmatchedRight) {
      for (; ri < rightRows.length; ri++) {
        at = Math.max(at, rightRows[ri].at);
        pushRow(null, rightRows[ri].row);
      }
      at = Math.max(at, rightEndAt);
    }
  } else {
    if (emitUnmatchedLeft && emitUnmatchedRight) {
      at = Math.max(at, leftEndAt, rightEndAt);
    } else if (emitUnmatchedLeft) {
      at = Math.max(at, leftEndAt);
    } else if (emitUnmatchedRight) {
      at = Math.max(at, rightEndAt);
    } else {
      at = Math.max(at, Math.min(leftEndAt, rightEndAt));
    }
  }

  flush();
  return { endAt: at, outputs, emitted, buffers };
}

/** Host-scheduled SortMergeJoinExec over complete, bounded, co-partitioned sorted edges. */
export function prepareSortMergeJoin(
  supplied: SortMergeJoinPlan,
  stream?: SortMergeJoinStream,
) {
  const plan = structuredClone(supplied);
  const fields = outputFields(plan);
  const columns = fields.map((f) => f.name);
  if (stream === undefined) return { plan, columns };

  if (!stream?.left || !stream.right)
    throw new Error("Expected both left and right streams");
  const { left, right, outputBatchSize } = structuredClone(stream);
  checkStream(plan.partitions, left);
  checkStream(plan.partitions, right);
  integer(outputBatchSize, "Output batch size", 1, Number.MAX_SAFE_INTEGER);

  const keyType = plan.keyType ?? "int32";
  const direction = plan.direction ?? "asc";
  const nullsFirst = plan.nullsFirst ?? true;
  const placement = new Map<JoinKey, number>();

  const validateEdge = (
    edge: PlanStream,
    side: JoinInput,
    sideName: "left" | "right",
  ): TimedRow[][] =>
    edge.batches.map((part, p) => {
      const rows = part.flatMap(({ at, rows: batchRows }) =>
        batchRows.map((row) => ({
          at,
          row,
          key: checkRowKey(row, side, keyType, plan.nullsEqual, p, placement),
        })),
      );
      for (let i = 1; i < rows.length; i++) {
        if (
          compareKeys(rows[i - 1].key, rows[i].key, direction, nullsFirst) > 0
        )
          throw new Error(`Expected ordered ${sideName} input in P${p}`);
      }
      return rows;
    });

  const leftLanes = validateEdge(left, plan.left, "left");
  const rightLanes = validateEdge(right, plan.right, "right");

  const parts = Array.from({ length: plan.partitions }, (_, p) =>
    mergePartition(
      plan,
      fields,
      p,
      leftLanes[p],
      rightLanes[p],
      left.endAt[p],
      right.endAt[p],
      outputBatchSize,
      direction,
      nullsFirst,
    ),
  );

  const duration = Math.max(0, ...parts.map((part) => part.endAt));
  return { plan, columns, run: { left, right, parts, duration } };
}

export type PreparedSortMergeJoin = ReturnType<typeof prepareSortMergeJoin>;

export function sortMergeJoinFrame(
  { plan, columns, run }: PreparedSortMergeJoin,
  time: number,
) {
  checkTime(time);
  if (!run)
    return { plan, columns, time, working: undefined, snapshot: undefined };
  const { left, right, parts } = run;
  const ended = parts.map((part) => part.endAt <= time);
  const outputs = parts.map((part) =>
    part.outputs.filter((batch) => batch.at <= time),
  );
  const building = parts.map((part, p) => {
    if (ended[p]) return [];
    const returned = outputs[p].reduce((n, b) => n + b.rows.length, 0);
    const produced = part.emitted.filter((entry) => entry.at <= time);
    return produced.slice(returned).map((entry) => entry.row);
  });
  const buffered = parts.map((part, p) => {
    if (ended[p]) return [];
    const active = part.buffers.find(
      (window) => window.start <= time && time < window.end,
    );
    return active ? active.rows : [];
  });
  return {
    plan,
    columns,
    time,
    working: {
      left: workingAt(left, time).filter((entry) => !ended[entry.partition]),
      right: workingAt(right, time).filter((entry) => !ended[entry.partition]),
    },
    snapshot: {
      left: left.batches.map((part) => part.filter((b) => b.at <= time)),
      right: right.batches.map((part) => part.filter((b) => b.at <= time)),
      leftEnded: left.endAt.map((at) => at <= time),
      rightEnded: right.endAt.map((at) => at <= time),
      buffered,
      building,
      outputs,
      ended,
      done: ended.every(Boolean),
    },
  };
}
