import { choice, integer, LessonMachine } from "./lessonTrace.ts";
import type { LessonState } from "./lessonTrace.ts";
import { BatchAssembler } from "./repartition.ts";
export type JoinType =
  | "inner"
  | "left"
  | "right"
  | "full"
  | "left-semi"
  | "left-anti"
  | "right-semi"
  | "right-anti";
export type JoinConfig = {
  mode: "partitioned" | "collect-left";
  type: JoinType;
  partitions: number;
  duplicates: boolean;
  nulls: boolean;
  nullsEqual: boolean;
  buildDelay: number;
  probeDelay: number;
  outputBatchSize: number;
  extraProbeRows?: boolean;
  dynamicFilter?: "off" | "in-list" | "hash-lookup";
  filterConsumer?: boolean;
};
export const JOIN_TYPES: JoinType[] = [
  "inner",
  "left",
  "right",
  "full",
  "left-semi",
  "left-anti",
  "right-semi",
  "right-anti",
];
export const DEFAULT_JOIN: JoinConfig = {
  mode: "partitioned",
  type: "inner",
  partitions: 2,
  duplicates: true,
  nulls: false,
  nullsEqual: false,
  buildDelay: 1,
  probeDelay: 2,
  outputBatchSize: 4,
};
export type JoinRow = { id: string; key: string | null; value: number };
export type JoinBucket = { key: string | null; ids: string[] };
export type JoinLookup = {
  row: JoinRow;
  buildIds: string[];
  at: number;
  outputCount: number;
};
export type JoinedRow = {
  id: string;
  left: JoinRow | null;
  right: JoinRow | null;
};
export type JoinState = LessonState & {
  tables: JoinRow[][];
  buildReady: boolean[];
  probed: JoinRow[][];
  buffered: JoinedRow[][];
  outputs: JoinedRow[][];
  probeEnded: boolean[];
  matchedLeft: string[];
  phase: string[];
  indexes: JoinBucket[][];
  lookups: (JoinLookup | null)[];
  dynamicFilter: {
    status: "off" | "unsupported" | "unconsumed" | "collecting" | "ready";
    keys: (string | null)[];
    examined: JoinRow[][];
    removed: JoinRow[][];
  };
};
/** ON-clause probe filtering must retain rows required by right/full/right-anti. */
export function joinAllowsDynamicFilter(type: JoinType) {
  return !["right", "full", "right-anti"].includes(type);
}
export function joinFixture(config: JoinConfig) {
  const rows = (prefix: string, keys: (string | null)[]) =>
    keys.map((key, i) => ({
      id: `${prefix}${i + 1}`,
      key,
      value: (i + 1) * (prefix === "L" ? 10 : 100),
    }));
  // Interleave misses in the pushdown example. The source stays the
  // same when the predicate is disabled or cannot be consumed.
  const duplicate = config.duplicates ? ["A"] : [];
  const probeKeys = config.extraProbeRows
    ? ["A", "E", ...duplicate, "B", "D", "F", ...duplicate, "H"]
    : ["A", ...duplicate, ...duplicate, "B", "D"];
  return {
    left: rows("L", [
      "A",
      ...duplicate,
      "B",
      "C",
      ...(config.nulls ? [null] : []),
    ]),
    right: rows("R", [...probeKeys, ...(config.nulls ? [null] : [])]),
  };
}
export function keyPartition(key: string | null, partitions: number) {
  return key === null ? 0 : (key.charCodeAt(0) - 65) % partitions;
}

/** Relational selection is independent of how the caller supplies matches. */
export function probeRows<R>(type: JoinType, matches: readonly R[], right: R) {
  if (type === "right-semi" || type === "right-anti") {
    const include =
      type === "right-semi" ? matches.length > 0 : matches.length === 0;
    return include ? [{ left: null, right }] : [];
  }
  if (type === "left-semi" || type === "left-anti") return [];
  if (!matches.length && (type === "right" || type === "full"))
    return [{ left: null, right }];
  return matches.map((left) => ({ left, right }));
}

export function buildRemainder<R extends { id: string }>(
  type: JoinType,
  rows: readonly R[],
  matched: ReadonlySet<string>,
) {
  return rows.filter((left) =>
    type === "left-semi"
      ? matched.has(left.id)
      : ["left", "full", "left-anti"].includes(type) && !matched.has(left.id),
  );
}

export class HashJoinMachine extends LessonMachine<JoinState> {
  readonly config: JoinConfig;
  readonly left: JoinRow[][];
  readonly right: JoinRow[][];
  private readonly buffers: BatchAssembler<JoinedRow>[];
  private matched = new Set<string>();
  constructor(config: JoinConfig) {
    choice(config.mode, ["partitioned", "collect-left"], "join mode");
    choice(config.type, JOIN_TYPES, "join type");
    integer(config.partitions, "Partitions", 1, 3);
    integer(config.buildDelay, "Build delay", 1, 4);
    integer(config.probeDelay, "Probe delay", 1, 4);
    integer(
      config.outputBatchSize,
      "Output batch size",
      1,
      Number.MAX_SAFE_INTEGER,
    );
    choice(
      config.dynamicFilter ?? "off",
      ["off", "in-list", "hash-lookup"],
      "dynamic filter",
    );
    const { left, right } = joinFixture(config);
    const tables = Array.from(
      { length: config.mode === "collect-left" ? 1 : config.partitions },
      () => [] as JoinRow[],
    );
    const parts = Array.from({ length: config.partitions }, () => 0);
    super({
      status: "running",
      tables,
      buildReady: tables.map(() => false),
      probed: parts.map(() => []),
      buffered: parts.map(() => []),
      outputs: parts.map(() => []),
      probeEnded: parts.map(() => false),
      matchedLeft: [],
      phase: parts.map(() => "collecting"),
      indexes: tables.map(() => []),
      lookups: parts.map(() => null),
      dynamicFilter: {
        status:
          !config.dynamicFilter || config.dynamicFilter === "off"
            ? "off"
            : !joinAllowsDynamicFilter(config.type)
              ? "unsupported"
              : config.filterConsumer === false
                ? "unconsumed"
                : "collecting",
        keys: [],
        examined: parts.map(() => []),
        removed: parts.map(() => []),
      },
    });
    this.config = { ...config };
    this.buffers = parts.map(
      () => new BatchAssembler<JoinedRow>(config.outputBatchSize),
    );
    this.left = tables.map(() => []);
    this.right = parts.map(() => []);
    left.forEach((r) =>
      this.left[
        config.mode === "collect-left"
          ? 0
          : keyPartition(r.key, config.partitions)
      ].push(r),
    );
    right.forEach((r, i) =>
      this.right[
        config.mode === "collect-left"
          ? i % config.partitions
          : keyPartition(r.key, config.partitions)
      ].push(r),
    );
    this.left.forEach((rows, p) => {
      rows.forEach((row, i) =>
        this.schedule((i + 1) * config.buildDelay, () => {
          this.state.tables[p].push(row);
          this.record("build", p, [row.id]);
        }),
      );
      this.schedule((rows.length + 1) * config.buildDelay, () => {
        this.forTable(p, (i) => {
          this.state.phase[i] = "indexing";
        });
        this.record("build-input-end", p);
        // Native collect_left_input retains the complete input before constructing
        // its map. Half-unit key steps make that second pass visible, not timed.
        rows.forEach((row, i) =>
          this.schedule(this.time + (i + 1) * 0.5, () => {
            if (row.key !== null || config.nullsEqual) {
              let bucket = this.state.indexes[p].find((b) => b.key === row.key);
              if (!bucket) {
                bucket = { key: row.key, ids: [] };
                this.state.indexes[p].push(bucket);
              }
              bucket.ids.push(row.id);
            }
            this.record("hash-build", p, [row.id]);
          }),
        );
        this.schedule(this.time + rows.length * 0.5, () => this.buildReady(p));
      });
    });
  }
  private forTable(p: number, work: (partition: number) => void) {
    if (this.config.mode === "collect-left")
      this.right.forEach((_, i) => work(i));
    else work(p);
  }
  private buildReady(p: number) {
    this.state.buildReady[p] = true;
    this.forTable(p, (i) => {
      this.state.phase[i] =
        this.state.dynamicFilter.status === "collecting"
          ? "waiting-filter"
          : "probing";
    });
    this.record("build-ready", p);
    if (this.state.dynamicFilter.status === "collecting") {
      if (!this.state.buildReady.every(Boolean)) return;
      this.state.dynamicFilter.keys = [
        ...new Set(this.state.indexes.flat().map((b) => b.key)),
      ];
      this.state.dynamicFilter.status = "ready";
      this.right.forEach((_, i) => this.startProbe(i));
      this.record("filter-publish");
    } else this.forTable(p, (i) => this.startProbe(i));
  }
  private startProbe(p: number) {
    this.state.phase[p] = "probing";
    // One teaching interval per row: pull first, then hold the lookup
    // before passing its result to the coalescer. Leave a final half interval for EOF.
    this.right[p].forEach((row, i) =>
      this.schedule(this.time + (i + 0.5) * this.config.probeDelay, () =>
        this.readProbe(p, row),
      ),
    );
    this.schedule(
      this.time + (this.right[p].length + 0.5) * this.config.probeDelay,
      () => this.endProbe(p),
    );
  }
  private readProbe(p: number, row: JoinRow) {
    const filter = this.state.dynamicFilter;
    filter.examined[p].push(row);
    if (filter.status === "ready") {
      const accepted =
        this.config.dynamicFilter === "hash-lookup"
          ? this.state.indexes.some((buckets) =>
              buckets.some((b) => b.key === row.key),
            )
          : filter.keys.includes(row.key);
      if (!accepted) {
        filter.removed[p].push(row);
        this.record("filter-drop", p, [row.id]);
        return;
      }
    }
    this.probe(p, row);
  }
  private emit(p: number, batches: JoinedRow[][]) {
    this.state.buffered[p] = this.buffers[p].buffered;
    for (const batch of batches) {
      this.state.outputs[p].push(...batch);
      this.record(
        batch.some((row) => !row.right) ? "build-remainder" : "output",
        p,
        batch.map((row) => row.id),
      );
    }
  }
  private coalesce(
    p: number,
    rows: { left: JoinRow | null; right: JoinRow | null }[],
  ) {
    // A teaching probe contains one row. Both its matches and final build
    // rows enter this partition's coalescer in target-sized chunks.
    const size = this.config.outputBatchSize;
    for (let i = 0; i < rows.length; i += size) {
      const chunk = rows.slice(i, i + size).map((r) => ({
        ...r,
        id: `${r.left?.id ?? "-"}|${r.right?.id ?? "-"}`,
      }));
      const batches = this.buffers[p].push(chunk);
      this.emit(p, batches);
      if (!batches.length)
        this.record(
          "buffer",
          p,
          chunk.map((r) => r.id),
        );
    }
  }
  private probe(p: number, row: JoinRow) {
    const table =
      this.state.tables[this.config.mode === "collect-left" ? 0 : p];
    const index =
      this.state.indexes[this.config.mode === "collect-left" ? 0 : p];
    const ids = index.find((bucket) => bucket.key === row.key)?.ids ?? [];
    const matches = ids.map((id) => table.find((left) => left.id === id)!);
    matches.forEach((l) => this.matched.add(l.id));
    this.state.matchedLeft = [...this.matched];
    this.state.probed[p].push(row);
    const batch = probeRows(this.config.type, matches, row);
    this.state.lookups[p] = {
      row,
      buildIds: [...ids],
      at: this.time,
      outputCount: batch.length,
    };
    this.record("probe", p, [row.id]);
    if (batch.length)
      this.schedule(this.time + this.config.probeDelay / 2, () =>
        this.coalesce(p, batch),
      );
  }
  private endProbe(p: number) {
    this.state.probeEnded[p] = true;
    this.state.phase[p] = "done";
    this.record("probe-end", p);
    const all = this.state.probeEnded.every(Boolean);
    if (this.config.mode === "partitioned" || all) {
      const table =
        this.state.tables[this.config.mode === "collect-left" ? 0 : p];
      const rows = buildRemainder(this.config.type, table, this.matched);
      this.coalesce(
        p,
        rows.map((left) => ({ left, right: null })),
      );
    }
    this.emit(p, this.buffers[p].finish());
    if (all) this.complete();
  }
  protected cleanup() {
    this.buffers.forEach((buffer) => buffer.finish());
    this.state.buffered = this.state.buffered.map(() => []);
    this.state.tables = this.state.tables.map(() => []);
    this.state.indexes = this.state.indexes.map(() => []);
    this.state.lookups = this.state.lookups.map(() => null);
    this.state.dynamicFilter.keys = [];
    this.state.phase = this.state.phase.map(() => this.state.status);
  }
}
