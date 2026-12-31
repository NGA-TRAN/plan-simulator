/** Grouped finite teaching profile. See AGGREGATE_EXEC.md for the 55.2.0
 * numerical reference and newer source audit of declared group contiguity.
 * Stage, ordering and partition placement are separate contracts.
 * Times and pressure triggers are illustrative, not native execution traces.
 */
export const AGGREGATE_FUNCTIONS = ["SUM", "AVG", "COUNT", "MAX"] as const;
export type AggregateConfig = {
  mode: "single" | "partial" | "final";
  fn: (typeof AGGREGATE_FUNCTIONS)[number];
  partitions: number;
  rowsPerBatch: number;
  pressure: boolean;
  /** Shared plans only: contiguity of the first grouping column, not the tuple. */
  groupClusteringMode?: "Partial([0])";
};
export type AggregateOrder = "unordered" | "sorted" | "clustered";
type GroupKey = { key: string; clusterKey?: string };
type Identity = GroupKey & { id: string; lineage: string[] };
type AggregateState =
  | { fn: "AVG"; sum: number; count: number }
  | { fn: "SUM"; sum: number }
  | { fn: "COUNT"; count: number }
  | { fn: "MAX"; max: number };
export type AggregateRow = Identity &
  // A host can summarize equal-key, non-null COUNT inputs without expanding them.
  (
    | { kind: "raw"; value: number; multiplicity?: number }
    | ({ kind: "state" } & AggregateState)
    | { kind: "value"; fn: AggregateConfig["fn"]; value: number }
  );
export type AggregateGroup = GroupKey & {
  sum: number;
  count: number;
  max?: number;
  lineage: string[];
};
export type AggregateBatch = {
  id: string;
  partition: number;
  /** Optional host work interval [start, at). */
  start?: number;
  at: number;
  /** Host-selected flush for an unordered Partial. */
  pressureAt?: number;
  rows: AggregateRow[];
};
/** Explicit upstream batch arrivals and EOF, used by connected lessons. */
export type AggregateInputStream = {
  batches: AggregateBatch[][];
  endAt: number[];
};
export type AggregateEvent = {
  sequence: number;
  at: number;
  partition: number;
  kind:
    | "input"
    | "groups"
    | "pressure"
    | "output"
    | "input-end"
    | "end"
    | "cancelled"
    | "error";
  batchId?: string;
  rows?: AggregateRow[];
  groups?: AggregateGroup[];
  reason?: "boundary" | "pressure" | "eof";
  message?: string;
};
export type AggregateRun = {
  config: AggregateConfig;
  order: AggregateOrder;
  inputs: AggregateBatch[][];
  events: AggregateEvent[];
  duration: number;
};
export const DEFAULT_AGGREGATE: AggregateConfig = {
  mode: "single",
  fn: "SUM",
  partitions: 1,
  rowsPerBatch: 4,
  pressure: false,
};
export const AGGREGATE_INTERVAL = 2;
// Teaching time to expose populated groups before pressure emits their states.
// Native aggregation/flush can happen within one poll; this is not native latency.
export const AGGREGATE_PRESSURE_HOLD = 0.8;
export function aggregateModeName(config: AggregateConfig) {
  if (config.mode === "partial") return "Partial";
  return (
    (config.mode === "single" ? "Single" : "Final") +
    (config.partitions > 1 ? "Partitioned" : "")
  );
}
function validate(config: AggregateConfig, supplied = false) {
  if (!["single", "partial", "final"].includes(config.mode))
    throw new Error("Unsupported aggregate mode");
  if (!AGGREGATE_FUNCTIONS.includes(config.fn))
    throw new Error("Unsupported aggregate function");
  const maxPartitions = supplied ? 4 : 3;
  const maxBatch = supplied ? 8192 : 4;
  if (
    !Number.isInteger(config.partitions) ||
    config.partitions < 1 ||
    config.partitions > maxPartitions
  )
    throw new Error(
      `Partitions must be a whole number from 1 to ${maxPartitions}`,
    );
  if (
    !Number.isInteger(config.rowsPerBatch) ||
    config.rowsPerBatch < 1 ||
    config.rowsPerBatch > maxBatch
  )
    throw new Error(
      `Rows per batch must be a whole number from 1 to ${maxBatch}`,
    );
  if (
    typeof config.pressure !== "boolean" ||
    (config.pressure && config.mode !== "partial")
  )
    throw new Error("Pressure exercise is available only in Partial mode");
}
const rawFixture = [
  ["A", 10],
  ["B", 20],
  ["A", 30],
  ["C", 5],
  ["A", 50],
  ["B", 15],
  ["C", 7],
  ["A", 10],
  ["B", 25],
] as const;
export function aggregateFixture(config: AggregateConfig): AggregateRow[][] {
  validate(config);
  const raw = rawFixture.map(([key, value], i) => ({
    kind: "raw" as const,
    key,
    value,
    id: `R${i + 1}`,
    lineage: [`R${i + 1}`],
  }));
  const partitions: AggregateRow[][] = Array.from(
    { length: config.partitions },
    () => [],
  );
  let rows: AggregateRow[] = raw;
  if (config.mode === "final") {
    // Known partial states for the original two partitions (first four / last five).
    // They are scenario inputs, not another simulated operator in this lesson.
    rows = [raw.slice(0, 4), raw.slice(4)].flatMap((part, p) => {
      return ["A", "B", "C"].map((key) => {
        const members = part.filter((r) => r.key === key);
        const sum = members.reduce((n, r) => n + r.value, 0);
        const base = {
          kind: "state" as const,
          key,
          id: `S${p}-${key}`,
          lineage: members.flatMap((r) => r.lineage),
        };
        switch (config.fn) {
          case "COUNT":
            return { ...base, fn: config.fn, count: members.length };
          case "MAX":
            return {
              ...base,
              fn: config.fn,
              max: Math.max(...members.map((r) => r.value)),
            };
          case "AVG":
            return { ...base, fn: config.fn, sum, count: members.length };
          case "SUM":
            return { ...base, fn: config.fn, sum };
        }
      });
    });
  }
  rows.forEach((row, i) => {
    const p =
      config.mode === "partial"
        ? i % config.partitions
        : (row.key.charCodeAt(0) - 65) % config.partitions;
    partitions[p].push(row);
  });
  return partitions;
}

/** Larger lesson inputs keep three groups visible in every stream.
 * Single/Final own disjoint A–C / D–F / G–I key ranges. Partial inputs share
 * A–C and must be merged later. The original fixture remains the native oracle.
 */
export function aggregateLessonFixture(
  config: AggregateConfig,
): AggregateRow[][] {
  validate(config);
  const base = aggregateFixture({ ...config, partitions: 1 })[0];
  // Seven four-row batches extend the previous five-batch lesson by two.
  // Keep the small native reference fixture above unchanged.
  const lessonRows =
    config.mode === "final"
      ? base
      : Array.from({ length: 28 }, (_, i) => ({
          ...base[i % base.length],
          id: `R${i + 1}`,
          lineage: [`R${i + 1}`],
        }));
  return Array.from({ length: config.partitions }, (_, p) =>
    lessonRows.map((row) => ({
      ...row,
      key:
        config.mode === "partial"
          ? row.key
          : String.fromCharCode(row.key.charCodeAt(0) + p * 3),
      id: p === 0 ? row.id : `P${p}-${row.id}`,
      lineage: row.lineage.map((id) => (p === 0 ? id : `P${p}-${id}`)),
    })),
  );
}

function partialState(
  fn: AggregateConfig["fn"],
  group: AggregateGroup,
): AggregateState {
  switch (fn) {
    case "COUNT":
      return { fn, count: group.count };
    case "MAX":
      return { fn, max: group.max! };
    case "SUM":
      return { fn, sum: group.sum };
    case "AVG":
      return { fn, sum: group.sum, count: group.count };
  }
}

function finalValue(state: AggregateState) {
  switch (state.fn) {
    case "COUNT":
      return state.count;
    case "MAX":
      return state.max;
    case "SUM":
      return state.sum;
    case "AVG":
      return state.sum / state.count;
  }
}

export class AggregateMachine {
  readonly config: AggregateConfig;
  readonly order: AggregateOrder;
  readonly inputs: AggregateBatch[][];
  readonly events: AggregateEvent[] = [];
  status: "idle" | "running" | "complete" | "cancelled" | "failed" = "idle";
  private tables: Map<string, AggregateGroup>[];
  private scheduled: {
    at: number;
    partition: number;
    batch?: AggregateBatch;
    pressure?: boolean;
  }[];
  private cursor = 0;
  private now = 0;
  private remaining: number;
  private outputIds: number[];
  constructor(
    config: AggregateConfig,
    order: AggregateOrder,
    input: AggregateRow[][] | AggregateInputStream,
  ) {
    const stream = Array.isArray(input) ? undefined : input;
    validate(config, !!stream);
    const partitions = Array.isArray(input)
      ? input
      : input.batches.map((batches) => batches.flatMap((batch) => batch.rows));
    if (!["sorted", "unordered", "clustered"].includes(order))
      throw new Error("Unsupported input order");
    const partialCluster = config.groupClusteringMode !== undefined;
    if (
      partialCluster &&
      (!stream ||
        order !== "clustered" ||
        config.groupClusteringMode !== "Partial([0])")
    )
      throw new Error("Unsupported group clustering mode");
    if (partitions.length !== config.partitions)
      throw new Error("Input partition count mismatch");
    this.config = { ...config };
    this.order = order;
    const owners = new Map<string, number>();
    const clusters = new Map<string, string>();
    const ids = new Set<string>();
    partitions.forEach((rows, p) => {
      let previous = "";
      const closed = new Set<string>();
      for (const row of rows) {
        if (!row.id || ids.has(row.id))
          throw new Error("Duplicate or missing input row ID");
        ids.add(row.id);
        if (stream ? !row.key.trim() : !/^[A-I]$/.test(row.key))
          throw new Error("Unsupported grouping key");
        if (order === "sorted" && row.key < previous)
          throw new Error("Input violates sorted key order");
        let runKey = row.key;
        if (partialCluster) {
          if (typeof row.clusterKey !== "string" || !row.clusterKey.trim())
            throw new Error("Expected first-column cluster key");
          runKey = row.clusterKey;
          if (clusters.has(row.key) && clusters.get(row.key) !== runKey)
            throw new Error("Inconsistent cluster key for the same group");
          clusters.set(row.key, runKey);
        }
        if (order === "clustered" && runKey !== previous) {
          if (closed.has(runKey))
            throw new Error("Input violates contiguous clustered groups");
          if (previous) closed.add(previous);
        }
        previous = runKey;
        if (
          config.mode !== "partial" &&
          owners.has(row.key) &&
          owners.get(row.key) !== p
        )
          throw new Error(
            "Complete group keys must be colocated in one partition",
          );
        owners.set(row.key, p);
        if (config.mode === "final") {
          if (row.kind !== "state" || row.fn !== config.fn)
            throw new Error("Final requires matching partial state schema");
          if (
            ((row.fn === "SUM" || row.fn === "AVG") &&
              !Number.isFinite(row.sum)) ||
            (row.fn === "MAX" && !Number.isFinite(row.max)) ||
            ((row.fn === "AVG" || row.fn === "COUNT") &&
              (!Number.isSafeInteger(row.count) || row.count < 1))
          )
            throw new Error(
              "Invalid partial state: expected finite values and positive integral counts",
            );
        } else if (row.kind !== "raw" || !Number.isFinite(row.value)) {
          throw new Error("Single/Partial require finite non-null raw values");
        } else if (
          row.multiplicity !== undefined &&
          (config.fn !== "COUNT" ||
            !Number.isSafeInteger(row.multiplicity) ||
            row.multiplicity < 1)
        ) {
          throw new Error(
            "Only COUNT accepts positive integral row multiplicity",
          );
        }
        if (!Array.isArray(row.lineage) || !row.lineage.length)
          throw new Error("Missing row lineage");
      }
    });
    this.inputs = stream
      ? structuredClone(stream.batches)
      : partitions.map((rows, partition) => {
          const batches: AggregateBatch[] = [];
          for (let i = 0; i < rows.length; i += config.rowsPerBatch) {
            const index = batches.length + 1;
            batches.push({
              id: `I${partition}·B${index}`,
              partition,
              at: index * AGGREGATE_INTERVAL,
              rows: structuredClone(rows.slice(i, i + config.rowsPerBatch)),
            });
          }
          return batches;
        });
    this.tables = partitions.map(() => new Map());
    this.remaining = partitions.length;
    this.outputIds = partitions.map(() => 0);
    if (stream) {
      if (stream.endAt.length !== partitions.length)
        throw new Error("Input end schedule count mismatch");
      const batchIds = new Set<string>();
      this.inputs.forEach((batches, partition) => {
        let previous = 0;
        for (const batch of batches) {
          const start = batch.start ?? batch.at;
          if (
            batch.partition !== partition ||
            !Number.isFinite(batch.at) ||
            !Number.isFinite(start) ||
            start < previous ||
            start > batch.at ||
            !batch.id ||
            batchIds.has(batch.id)
          )
            throw new Error("Invalid aggregate input batch schedule");
          batchIds.add(batch.id);
          if (
            batch.pressureAt !== undefined &&
            (config.mode !== "partial" ||
              order !== "unordered" ||
              config.pressure ||
              !batch.rows.length ||
              !Number.isFinite(batch.pressureAt) ||
              batch.pressureAt < batch.at)
          )
            throw new Error("Invalid explicit Partial pressure schedule");
          previous = batch.pressureAt ?? batch.at;
        }
        if (
          !Number.isFinite(stream.endAt[partition]) ||
          stream.endAt[partition] < previous
        )
          throw new Error("Input end must follow all scheduled batches");
      });
    }
    this.scheduled = this.inputs
      .flatMap((batches, partition) => [
        ...batches.map((batch) => ({ at: batch.at, partition, batch })),
        {
          at:
            stream?.endAt[partition] ??
            (batches.at(-1)?.at ?? 0) + AGGREGATE_INTERVAL,
          partition,
        },
      ])
      .sort((a, b) => a.at - b.at || a.partition - b.partition);
  }
  private emit(event: Omit<AggregateEvent, "sequence" | "at">) {
    this.events.push(
      structuredClone({
        ...event,
        at: this.now,
        sequence: this.events.length + 1,
      }),
    );
  }
  private recordGroups(partition: number) {
    this.emit({
      kind: "groups",
      partition,
      groups: [...this.tables[partition].values()],
    });
  }
  private flush(
    partition: number,
    keys: string[],
    reason: AggregateEvent["reason"],
  ) {
    if (!keys.length) return;
    const rows = keys.map((key) => {
      const group = this.tables[partition].get(key)!;
      this.tables[partition].delete(key);
      const identity = {
        id: `O${partition}·R${++this.outputIds[partition]}`,
        key,
        ...(group.clusterKey !== undefined && { clusterKey: group.clusterKey }),
        lineage: group.lineage,
      };
      const state = partialState(this.config.fn, group);
      if (this.config.mode !== "partial")
        return {
          ...identity,
          kind: "value" as const,
          fn: this.config.fn,
          value: finalValue(state),
        };
      return { ...identity, kind: "state" as const, ...state };
    });
    for (let i = 0; i < rows.length; i += this.config.rowsPerBatch)
      this.emit({
        kind: "output",
        partition,
        batchId: `O${partition}·E${this.events.length + 1}`,
        rows: rows.slice(i, i + this.config.rowsPerBatch),
        reason,
      });
    this.recordGroups(partition);
  }
  start() {
    if (this.status === "idle") this.status = "running";
  }
  private schedulePressureFlush(partition: number, pressureAt?: number) {
    this.emit({ kind: "pressure", partition });
    const next = this.scheduled
      .slice(this.cursor)
      .find((e) => e.partition === partition)!;
    // Finish before the next arrival/EOF, including explicitly scheduled streams.
    const at =
      pressureAt ??
      this.now + Math.min(AGGREGATE_PRESSURE_HOLD, (next.at - this.now) / 2);
    let index = this.cursor;
    while (
      index < this.scheduled.length &&
      (this.scheduled[index].at < at ||
        (this.scheduled[index].at === at &&
          this.scheduled[index].partition < partition))
    )
      index++;
    this.scheduled.splice(index, 0, { at, partition, pressure: true });
  }
  advanceTo(time: number) {
    if (this.status !== "running") return;
    while (
      this.cursor < this.scheduled.length &&
      this.scheduled[this.cursor].at <= time
    ) {
      const { at, partition, batch, pressure } = this.scheduled[this.cursor++];
      this.now = at;
      if (pressure) {
        this.flush(partition, [...this.tables[partition].keys()], "pressure");
        continue;
      }
      if (!batch) {
        this.emit({ kind: "input-end", partition });
        this.flush(partition, [...this.tables[partition].keys()], "eof");
        this.emit({ kind: "end", partition });
        if (--this.remaining === 0) this.status = "complete";
        continue;
      }
      this.emit({
        kind: "input",
        partition,
        batchId: batch.id,
        rows: batch.rows,
      });
      const table = this.tables[partition];
      for (const row of batch.rows) {
        const group: AggregateGroup = table.get(row.key) ?? {
          key: row.key,
          ...(this.config.groupClusteringMode && {
            clusterKey: row.clusterKey,
          }),
          sum: 0,
          count: 0,
          lineage: [],
        };
        if (row.kind === "raw") {
          if (this.config.fn === "MAX")
            group.max = Math.max(group.max ?? row.value, row.value);
          else if (this.config.fn !== "COUNT") group.sum += row.value;
          group.count += row.multiplicity ?? 1;
        } else if (row.kind === "state") {
          if (row.fn === "MAX")
            group.max = Math.max(group.max ?? row.max, row.max);
          if (row.fn === "SUM" || row.fn === "AVG") group.sum += row.sum;
          group.count +=
            row.fn === "AVG" || row.fn === "COUNT"
              ? row.count
              : row.lineage.length;
        }
        group.lineage.push(...row.lineage);
        if (!Number.isFinite(group.sum) || !Number.isSafeInteger(group.count)) {
          this.fail("Accumulator overflow in finite teaching profile");
          return;
        }
        table.set(row.key, group);
      }
      this.recordGroups(partition);
      if (this.order !== "unordered" && batch.rows.length) {
        const last = batch.rows.at(-1)!;
        // A partially clustered run can contain many interleaved full keys.
        // Only groups before the last run in this batch are complete.
        const completed = [...table.values()].filter((group) =>
          this.config.groupClusteringMode
            ? group.clusterKey !== last.clusterKey
            : group.key !== last.key,
        );
        this.flush(
          partition,
          completed.map((group) => group.key),
          "boundary",
        );
      }
      if (
        batch.pressureAt !== undefined ||
        (this.config.pressure && this.order === "unordered" && table.size >= 2)
      )
        this.schedulePressureFlush(partition, batch.pressureAt);
    }
  }
  private stop(kind: "cancelled" | "error", message?: string) {
    if (this.status !== "idle" && this.status !== "running") return;
    this.status = kind === "error" ? "failed" : "cancelled";
    this.scheduled = [];
    this.tables.forEach((table, partition) => {
      table.clear();
      this.recordGroups(partition);
      this.emit({ kind, partition, message });
    });
  }
  cancel() {
    this.stop("cancelled");
  }
  fail(message: string) {
    this.stop("error", message);
  }
}

export function createAggregateComparison(
  config: AggregateConfig,
  fixture = aggregateFixture(config),
) {
  const runs: AggregateRun[] = (
    ["unordered", "sorted", "clustered"] as const
  ).map((order) => {
    const inputs = fixture.map((rows) =>
      order === "unordered"
        ? rows
        : rows.slice().sort((a, b) => {
            if (order === "sorted") return a.key.localeCompare(b.key);
            // C/A/B (and F/D/E, I/G/H): contiguous, deliberately not ascending.
            const rank = (key: string) => (key.charCodeAt(0) - 65 + 1) % 3;
            return rank(a.key) - rank(b.key) || a.key.localeCompare(b.key);
          }),
    );
    const machine = new AggregateMachine(config, order, inputs);
    machine.start();
    machine.advanceTo(Infinity);
    if (machine.status !== "complete")
      throw new Error("Aggregate scenario failed");
    return {
      config: { ...config },
      order,
      inputs: machine.inputs,
      events: machine.events,
      duration: machine.events.at(-1)?.at ?? 0,
    };
  });
  return {
    config: { ...config },
    runs,
    duration: Math.max(...runs.map((r) => r.duration)),
    totalRows: fixture.flat().length,
  };
}

export function aggregateSnapshot(run: AggregateRun, time: number) {
  const groups: AggregateGroup[][] = Array.from(
    { length: run.config.partitions },
    () => [],
  );
  const outputs: AggregateRow[][] = groups.map(() => []);
  const ended = groups.map(() => false);
  const pendingPressure = groups.map(() => false);
  let consumed = 0;
  let rowsAtFirstOutput: number | undefined;
  let peakGroups = 0;
  for (const e of run.events) {
    if (e.at > time) break;
    if (e.kind === "input") {
      for (const row of e.rows!)
        consumed += row.kind === "raw" ? (row.multiplicity ?? 1) : 1;
    }
    if (e.kind === "groups") groups[e.partition] = e.groups!;
    if (e.kind === "pressure") pendingPressure[e.partition] = true;
    if (
      (e.kind === "output" && e.reason === "pressure") ||
      e.kind === "end" ||
      e.kind === "cancelled" ||
      e.kind === "error"
    )
      pendingPressure[e.partition] = false;
    if (e.kind === "output") {
      rowsAtFirstOutput ??= consumed;
      outputs[e.partition].push(...e.rows!);
    }
    if (e.kind === "end") ended[e.partition] = true;
    peakGroups = Math.max(
      peakGroups,
      groups.reduce((n, g) => n + g.length, 0),
    );
  }
  return {
    groups,
    outputs,
    consumed,
    rowsAtFirstOutput,
    peakGroups,
    pendingPressure,
    ended,
    done: ended.every(Boolean),
  };
}
