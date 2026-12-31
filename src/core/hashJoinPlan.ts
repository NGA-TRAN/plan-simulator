import {
  buildRemainder,
  JOIN_TYPES,
  probeRows,
  type JoinConfig,
} from "./hashJoin.ts";
import { choice, integer } from "./lessonTrace.ts";
import { BatchAssembler } from "./repartition.ts";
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
type JoinKey = string | number | null;
type Field = { name: string; build: boolean };
export type HashJoinPlan = Pick<
  JoinConfig,
  "partitions" | "mode" | "type" | "nullsEqual"
> & {
  build: JoinInput;
  probe: JoinInput;
  /** Both sides use the same physical type. Defaults to utf8. */
  keyType?: "utf8" | "int32";
  /** Zero-based positions in the join-type-specific output schema. */
  projection?: readonly number[];
};
export type HashJoinStream = {
  build: PlanStream;
  probe: PlanStream;
  /** Optional host index-completion times, one per build partition. */
  buildReadyAt?: readonly number[];
  /** Upstream availability can precede the first legal join poll. */
  probeTiming?: "poll" | "availability";
  /** Omit to retain the illustrative one-return-per-probe-batch profile. */
  outputBatchSize?: number;
};

function outputFields(plan: HashJoinPlan) {
  checkPartitions(plan.partitions);
  choice(plan.mode, ["partitioned", "collect-left"], "join mode");
  choice(plan.type, JOIN_TYPES, "join type");
  if (plan.keyType !== undefined)
    choice(plan.keyType, ["utf8", "int32"], "join key type");
  if (typeof plan.nullsEqual !== "boolean")
    throw new Error("Missing NULL equality policy");
  checkOptions(
    plan,
    [
      "mode",
      "type",
      "partitions",
      "nullsEqual",
      "build",
      "probe",
      "keyType",
      "projection",
    ],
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
  const schema: Field[] = [];
  if (!plan.type.startsWith("right-"))
    for (const name of plan.build.columns) schema.push({ name, build: true });
  if (!plan.type.startsWith("left-"))
    for (const name of plan.probe.columns) schema.push({ name, build: false });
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
  plan: HashJoinPlan,
  fields: Field[],
  left: PlanRow | null,
  right: PlanRow | null,
): PlanRow {
  const cells = Object.fromEntries(
    fields.map(({ name, build }) => [
      name,
      (build ? left : right)?.cells[name] ?? null,
    ]),
  );
  if (plan.type.startsWith("left-")) return { ...left!, cells };
  if (plan.type.startsWith("right-")) return { ...right!, cells };
  return {
    // A tuple, not a delimiter: arbitrary source IDs and absent sides stay distinct.
    id: JSON.stringify([left?.id ?? null, right?.id ?? null]),
    cells,
    lineage: [left, right].flatMap((r) => (r ? (r.lineage ?? [r.id]) : [])),
  };
}

/** DF limits matched index pairs before outer/semi/anti alignment. A duplicate
 * chain can cross chunks, but a probe-side semi row qualifies only once. */
function probeBatch(
  plan: HashJoinPlan,
  fields: Field[],
  batch: PlanBatch,
  limit: number,
  lookup: (row: PlanRow) => PlanRow[],
  chunks: PlanBatch[],
) {
  let rows: PlanRow[] = [];
  let pairs = 0;
  const flush = () => {
    if (rows.length)
      chunks.push({ id: `probe:${batch.id}`, at: batch.at, rows });
    rows = [];
    pairs = 0;
  };
  const matches = batch.rows.map((row) => {
    const group = lookup(row);
    let offset = 0;
    do {
      const end = Math.min(group.length, offset + (limit - pairs));
      if (!offset || plan.type !== "right-semi") {
        const slice = group.slice(offset, end);
        for (const { left, right } of probeRows(plan.type, slice, row))
          rows.push(joinedRow(plan, fields, left, right));
      }
      pairs += end - offset;
      if (pairs === limit) flush();
      offset = end;
    } while (offset < group.length);
    return { probeId: row.id, buildIds: group.map((r) => r.id) };
  });
  flush();
  return { batchId: batch.id, matches };
}

function assembleOutput(
  chunks: PlanBatch[],
  endAt: number,
  p: number,
  size?: number,
) {
  if (size === undefined) return { outputs: chunks, pending: undefined };
  const assembler = new BatchAssembler<PlanRow>(size);
  const outputs: PlanBatch[] = [];
  const emit = (at: number, batches: PlanRow[][]) => {
    for (const rows of batches)
      outputs.push({ id: `P${p}-B${outputs.length + 1}`, at, rows });
  };
  // Retain one sequence and cursors, not a copy of the growing buffer per push.
  const rows = chunks.flatMap((chunk) => chunk.rows);
  let count = 0;
  const produced = chunks.map((chunk) => {
    emit(chunk.at, assembler.push([...chunk.rows]));
    count += chunk.rows.length;
    return { at: chunk.at, count };
  });
  emit(endAt, assembler.finish());
  return { outputs, pending: { rows, produced } };
}

/** Complete bounded edges. Build readiness gates probe pulls and
 * illustrative returns use host timestamps, never a separate clock. */
export function prepareHashJoin(
  supplied: HashJoinPlan,
  stream?: HashJoinStream,
) {
  const plan = structuredClone(supplied);
  const fields = outputFields(plan);
  const columns = fields.map((f) => f.name);
  if (stream === undefined) return { plan, columns };
  if (!stream?.build || !stream.probe)
    throw new Error("Expected both build and probe streams");
  const shared = plan.mode === "collect-left";
  const {
    build,
    probe: upstream,
    buildReadyAt = build.endAt,
    probeTiming = "poll",
    outputBatchSize,
  } = structuredClone(stream);
  checkStream(shared ? 1 : plan.partitions, build);
  checkStream(plan.partitions, upstream);
  choice(probeTiming, ["poll", "availability"], "probe timing");
  if (outputBatchSize !== undefined)
    integer(outputBatchSize, "Output batch size", 1, Number.MAX_SAFE_INTEGER);
  if (
    !Array.isArray(buildReadyAt) ||
    buildReadyAt.length !== build.endAt.length ||
    build.endAt.some(
      (end, p) => !Number.isFinite(buildReadyAt[p]) || buildReadyAt[p] < end,
    )
  )
    throw new Error("Expected one build ready time at or after each build EOF");

  // Check observable co-location only. The host owns the actual distribution.
  const placement = new Map<JoinKey, number>();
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
    if (key !== null) {
      if (plan.keyType === "int32") {
        if (typeof key !== "number")
          throw new Error(`Expected nullable Int32 key ${side.key}`);
        integer(key, `Int32 key ${side.key}`, -2147483648, 2147483647);
      } else if (typeof key !== "string")
        throw new Error(`Expected nullable Utf8 key ${side.key}`);
    }
    if (!shared && (key !== null || plan.nullsEqual)) {
      if (placement.has(key) && placement.get(key) !== p)
        throw new Error("Equal join keys must be in the same partition");
      placement.set(key, p);
    }
    return key;
  }

  const tables = build.batches.map((part, p) => {
    const rows = part.flatMap((b) => b.rows);
    const index = new Map<JoinKey, PlanRow[]>();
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
      ready: buildReadyAt[p],
    };
  });

  const parts = upstream.batches.map((part, p) => {
    const table = tables[shared ? 0 : p];
    const ready = table.ready;
    const chunks: PlanBatch[] = [];
    if (table.skip) {
      // Validate the supplied edge, but don't record any probe consumption.
      for (const batch of part)
        for (const row of batch.rows) checkedKey(row, plan.probe, p);
      return {
        ready,
        endAt: ready,
        skip: true,
        chunks,
        batches: [],
        lookups: [],
      };
    }
    if (
      probeTiming === "poll" &&
      (part[0]?.start ?? part[0]?.at ?? upstream.endAt[p]) < ready
    )
      throw new Error(`Probe P${p} scheduled before build readiness`);
    const endAt = Math.max(ready, upstream.endAt[p]);
    const batches = part.map((batch) => ({
      ...batch,
      ...(batch.start !== undefined && { start: Math.max(ready, batch.start) }),
      at: Math.max(ready, batch.at),
    }));
    const lookup = (row: PlanRow) => {
      const key = checkedKey(row, plan.probe, p);
      const group = table.index.get(key) ?? [];
      for (const left of group) table.matched.add(left.id);
      return group;
    };
    const lookups = batches.map((batch) =>
      probeBatch(
        plan,
        fields,
        batch,
        outputBatchSize ?? Infinity,
        lookup,
        chunks,
      ),
    );
    return { ready, endAt, skip: false, chunks, batches, lookups };
  });

  // Process EOF ties in partition order. Only the last shared probe emits.
  const last = parts.reduce((a, b) => (a.endAt > b.endAt ? a : b));
  tables.forEach((table, p) => {
    const part = shared ? last : parts[p];
    const rows = buildRemainder(plan.type, table.rows, table.matched).map(
      (left) => joinedRow(plan, fields, left, null),
    );
    const size = outputBatchSize ?? rows.length;
    for (let i = 0; i < rows.length; i += size)
      part.chunks.push({
        id: `remainder:${p}`,
        at: part.endAt,
        rows: rows.slice(i, i + size),
      });
  });

  const probe = {
    batches: parts.map((part) => part.batches),
    endAt: parts.map((part) => part.endAt),
  };
  const assembled = parts.map(({ chunks, endAt, ready, skip, lookups }, p) => ({
    endAt,
    ready,
    skip,
    lookups,
    ...assembleOutput(chunks, endAt, p, outputBatchSize),
  }));
  return {
    plan,
    columns,
    run: { build, buildReadyAt, probe, parts: assembled, duration: last.endAt },
  };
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
  const outputs = parts.map((part) => part.outputs.filter((b) => b.at <= time));
  const buffered = parts.map(({ pending }, p) => {
    if (!pending || ended[p]) return [];
    const produced =
      pending.produced.filter((b) => b.at <= time).at(-1)?.count ?? 0;
    const returned = outputs[p].reduce((n, b) => n + b.rows.length, 0);
    return pending.rows.slice(returned, produced);
  });
  return {
    plan,
    columns,
    time,
    working: {
      build: workingAt(build, time),
      probe: workingAt(probe, time),
    },
    snapshot: {
      build: build.batches.map((part) => part.filter((b) => b.at <= time)),
      buildReady: run.buildReadyAt.map((at) => at <= time),
      probeReady: parts.map((part) => part.ready <= time && time < part.endAt),
      probe: probe.batches.map((part) => part.filter((b) => b.at <= time)),
      skippedProbe: parts.map((part, p) => part.skip && ended[p]),
      lookups: parts.map((part, p) =>
        part.lookups.filter((_, i) => probe.batches[p][i].at <= time),
      ),
      outputs,
      buffered,
      ended,
      done: ended.every(Boolean),
    },
  };
}
