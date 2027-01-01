type TableRow = Record<string, string | number | boolean | null>;

/** A memory table: typed columns and rows in batches (one or more partitions). */
export type DataFusionTable = {
  columns: {
    name: string;
    type: "int32" | "int64" | "float64" | "utf8" | "boolean";
    nullable?: boolean;
  }[];
} & ({ batches: TableRow[][] } | { partitions: TableRow[][][] });

/** Session settings and tables for one run. Missing fields keep defaults. */
export type DataFusionOptions = {
  targetPartitions?: number;
  batchSize?: number;
  tables?: Record<string, DataFusionTable>;
  config?: Record<string, string>;
  /** Wrap the optimized input. Local requires skip=0 and a finite fetch; global requires one input partition. */
  limitLesson?: {
    kind: "local" | "global";
    skip: number;
    fetch: number | null;
  };
  /** Record each SortExec output partition before any final ordered merge. */
  drainSort?: boolean;
  /** With drainSort, verify and declare the memory input's local order. */
  orderedSortInput?: boolean;
};

export type SortMetadata = {
  exprs: { index: number | null; name: string; descending: boolean }[];
  inputOrdered?: boolean | null;
  /** null for a full sort; absent on older recordings. */
  fetch?: number | null;
};

export type ProjectionMetadata = {
  exprs: { kind: "column" | "computed"; output: string; inputs: string[] }[];
};

export type AggregateMetadata = {
  mode: "partial" | "final" | "single";
  groupBy: { index: number; name: string }[];
  aggrFns: string[];
};

export type HashJoinMetadata = {
  joinType: string;
  mode: string;
  /** null for expressions, ambiguous names or lossy display types. */
  keys?: { build: string; probe: string }[] | null;
  nullsEqual?: boolean;
  hasResidual?: boolean;
  dynamicFilterAttached?: boolean;
};

/** One DataFusion run, recorded at every physical plan node and in the memory
 * pool by `datafusion-wasm`. Events are in the single order the run produced;
 * they carry no time.
 */
export type DataFusionRecording = {
  /** Absent on older traces. Never infer it from the currently loaded WASM. */
  engineVersion?: string;
  plan: string;
  nodes: {
    node: number;
    name: string;
    display: string;
    children: number[];
    partitions: number;
    limit?: { skip: number; fetch: number | null };
    sort?: SortMetadata;
    merge?: { fetch: number | null };
    projection?: ProjectionMetadata;
    aggregate?: AggregateMetadata;
    hashJoin?: HashJoinMetadata;
  }[];
  events: RecordedEvent[];
};

export type RecordedRow = Record<string, string | null>;

export type RecordedEvent = { seq: number } & (
  | { event: "execute" | "poll-start"; node: number; partition: number }
  | {
      event: "poll";
      node: number;
      partition: number;
      result: "pending" | "end" | "batch" | "error";
      rows?: RecordedRow[];
      error?: string;
    }
  | {
      event:
        | "memory-register"
        | "memory-unregister"
        | "memory-grow"
        | "memory-shrink";
      consumer: string;
      bytes: number;
    }
);

export type RecordedPoll = Extract<RecordedEvent, { event: "poll" }>;

/** Polls that returned something: a batch, the end of the stream or an error. */
export const completedPolls = (recording: DataFusionRecording) =>
  recording.events.filter(
    (event): event is RecordedPoll =>
      event.event === "poll" && event.result !== "pending",
  );

/** The id of the only node with this operator name, or a contextual error. */
export const nodeNamed = (recording: DataFusionRecording, name: string) => {
  const matches = recording.nodes.filter((node) => node.name === name);
  if (matches.length !== 1)
    throw new Error(
      `Expected one ${name} in the recorded plan, found ${matches.length}:\n${recording.plan}`,
    );
  return matches[0].node;
};

/** Runs `sql` in a fresh DataFusion session and returns its recording. */
export type DataFusion = (
  sql: string,
  options?: DataFusionOptions,
) => DataFusionRecording;

/** Wraps the wasm module's `run_sql`, turning its `{"error"}` into a throw. */
export const dataFusion =
  (runSql: (sql: string, options: string) => string): DataFusion =>
  (sql, options = {}) => {
    const result: DataFusionRecording | { error: string } = JSON.parse(
      runSql(sql, JSON.stringify(options)),
    );
    if ("error" in result) throw new Error(result.error);
    return result;
  };
