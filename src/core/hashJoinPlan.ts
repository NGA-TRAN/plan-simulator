import {
  buildRemainder,
  JOIN_TYPES,
  probeRows,
  type JoinConfig,
} from "./hashJoin.ts";
import { choice } from "./lessonTrace.ts";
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

type JoinInput = { key: string; columns: readonly string[] };
export type HashJoinPlan = Pick<
  JoinConfig,
  "partitions" | "mode" | "type" | "nullsEqual"
> & {
  build: JoinInput;
  probe: JoinInput;
};
export type HashJoinStream = { build: PlanStream; probe: PlanStream };

function outputColumns(plan: HashJoinPlan) {
  checkPartitions(plan.partitions);
  choice(plan.mode, ["partitioned", "collect-left"], "join mode");
  choice(plan.type, JOIN_TYPES, "join type");
  if (typeof plan.nullsEqual !== "boolean")
    throw new Error("Missing NULL equality policy");
  checkOptions(
    plan,
    ["mode", "type", "partitions", "nullsEqual", "build", "probe"],
    "join",
  );
  for (const side of [plan.build, plan.probe]) {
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
  if (plan.type.startsWith("left-")) return plan.build.columns;
  if (plan.type.startsWith("right-")) return plan.probe.columns;
  const columns = [...plan.build.columns, ...plan.probe.columns];
  if (new Set(columns).size !== columns.length)
    throw new Error(
      "Ambiguous join output columns; supply distinct field names",
    );
  return columns;
}

function joinedRow(
  plan: HashJoinPlan,
  left: PlanRow | null,
  right: PlanRow | null,
): PlanRow {
  if (plan.type.startsWith("left-")) return left!;
  if (plan.type.startsWith("right-")) return right!;
  const pad = (columns: readonly string[]) =>
    Object.fromEntries(columns.map((c) => [c, null]));
  return {
    // A tuple, not a delimiter: arbitrary source IDs and absent sides stay distinct.
    id: JSON.stringify([left?.id ?? null, right?.id ?? null]),
    cells: {
      ...(left?.cells ?? pad(plan.build.columns)),
      ...(right?.cells ?? pad(plan.probe.columns)),
    },
    lineage: [left, right].flatMap((r) => (r ? (r.lineage ?? [r.id]) : [])),
  };
}

/** Complete bounded edges. EOF commits each build index; probe pulls and
 * illustrative returns use host timestamps, never a separate clock. */
export function prepareHashJoin(
  supplied: HashJoinPlan,
  stream?: HashJoinStream,
) {
  const plan = structuredClone(supplied);
  const columns = outputColumns(plan);
  if (stream === undefined) return { plan, columns };
  if (!stream?.build || !stream.probe)
    throw new Error("Expected both build and probe streams");
  const shared = plan.mode === "collect-left";
  const { build, probe } = structuredClone(stream);
  checkStream(shared ? 1 : plan.partitions, build);
  checkStream(plan.partitions, probe);

  // Check observable co-location only. The host owns the actual distribution.
  const placement = new Map<string | null, number>();
  function checkedKey(row: PlanRow, side: JoinInput, p: number) {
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
    if (key !== null && typeof key !== "string")
      throw new Error(`Expected nullable Utf8 key ${side.key}`);
    if (!shared && (key !== null || plan.nullsEqual)) {
      if (placement.has(key) && placement.get(key) !== p)
        throw new Error("Equal join keys must be in the same partition");
      placement.set(key, p);
    }
    return key;
  }

  const tables = build.batches.map((part, p) => {
    const rows = part.flatMap((b) => b.rows);
    const index = new Map<string | null, PlanRow[]>();
    for (const row of rows) {
      const key = checkedKey(row, plan.build, p);
      if (key === null && !plan.nullsEqual) continue;
      const group = index.get(key) ?? [];
      group.push(row);
      index.set(key, group);
    }
    // HashJoinStream::state_after_build_ready can finish without polling.
    const skip =
      (!rows.length && ["left", "left-anti"].includes(plan.type)) ||
      (!index.size && ["inner", "left-semi", "right-semi"].includes(plan.type));
    return {
      rows,
      index,
      skip,
      matched: new Set<string>(),
      ready: build.endAt[p],
    };
  });

  const parts = probe.batches.map((part, p) => {
    const table = tables[shared ? 0 : p];
    const outputs: PlanBatch[] = [];
    if (table.skip) {
      // Validate the supplied edge, but don't record any probe consumption.
      for (const batch of part)
        for (const row of batch.rows) checkedKey(row, plan.probe, p);
      return { endAt: table.ready, skip: true, outputs, lookups: [] };
    }
    const endAt = probe.endAt[p];
    if ((part[0]?.start ?? part[0]?.at ?? endAt) < table.ready)
      throw new Error(`Probe P${p} scheduled before build EOF`);
    const lookups = part.map((batch) => {
      const rows: PlanRow[] = [];
      const matches = batch.rows.map((row) => {
        const key = checkedKey(row, plan.probe, p);
        const group = table.index.get(key) ?? [];
        for (const left of group) table.matched.add(left.id);
        for (const { left, right } of probeRows(plan.type, group, row))
          rows.push(joinedRow(plan, left, right));
        return { probeId: row.id, buildIds: group.map((r) => r.id) };
      });
      if (rows.length)
        outputs.push({ id: `probe:${batch.id}`, at: batch.at, rows });
      return { batchId: batch.id, matches };
    });
    return { endAt, skip: table.skip, outputs, lookups };
  });

  // Process EOF ties in partition order. Only the last shared probe emits.
  const last = parts.reduce((a, b) => (a.endAt > b.endAt ? a : b));
  tables.forEach((table, p) => {
    const part = shared ? last : parts[p];
    const rows = buildRemainder(plan.type, table.rows, table.matched).map(
      (left) => joinedRow(plan, left, null),
    );
    if (rows.length)
      part.outputs.push({ id: `remainder:${p}`, at: part.endAt, rows });
  });
  return { plan, columns, run: { build, probe, parts, duration: last.endAt } };
}

export type PreparedHashJoin = ReturnType<typeof prepareHashJoin>;
export function hashJoinFrame(
  { plan, columns, run }: PreparedHashJoin,
  time: number,
) {
  checkTime(time);
  if (!run)
    return { plan, columns, time, working: undefined, snapshot: undefined };
  const { build, probe, parts } = run;
  const ended = parts.map((part) => part.endAt <= time);
  return {
    plan,
    columns,
    time,
    working: {
      build: workingAt(build, time),
      probe: workingAt(probe, time).filter(
        ({ partition }) => !parts[partition].skip,
      ),
    },
    snapshot: {
      build: build.batches.map((part) => part.filter((b) => b.at <= time)),
      buildReady: build.endAt.map((at) => at <= time),
      skippedProbe: parts.map((part, p) => part.skip && ended[p]),
      lookups: parts.map((part, p) =>
        part.lookups.filter((_, i) => probe.batches[p][i].at <= time),
      ),
      outputs: parts.map((part) => part.outputs.filter((b) => b.at <= time)),
      ended,
      done: ended.every(Boolean),
    },
  };
}
