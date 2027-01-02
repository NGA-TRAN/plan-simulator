import type { Field } from "../unaryPlan.ts";
import type { Limit } from "./limit.ts";
import type { Merge } from "./merge.ts";
import type { Sort } from "./sort.ts";
export type { Field };
export type Value = string | number | bigint | boolean | null;
export type Row = { id: string; cells: Value[] };
export type Batch = { id: string; rows: Row[]; at: number; partition: number };
export type Scan = {
  operator: "DataSourceExec";
  table: string;
  fetch?: number;
  ascending?: string[];
  partitions: { sourcePartition: number; sourceBatch: number; rows: Row[] }[][];
};
export type IntegerOperand = { slot: number } | { literal: bigint };
export type IntegerExpression = {
  type: "Int32" | "Int64";
  left: IntegerOperand;
  /** Without a binary operation this is a standalone widening cast. */
  binary?: { op: "+" | "-" | "*" | "/"; right: IntegerOperand };
};
export type Project = {
  operator: "ProjectionExec";
  /** Only a bare slot preserves the input column's distribution identity. */
  slots: (number | IntegerExpression)[];
};
export type Predicate = { slot: number } & (
  | { comparison: "IS NULL"; threshold?: never }
  | { comparison: ">=" | ">" | "=" | "<" | "<="; threshold: number }
);
export type Filter = {
  operator: "FilterExec";
  /** Nonempty conjunction evaluated against the unprojected child. */
  predicates: Predicate[];
  projection?: number[];
};
export type Measure = {
  fn: "COUNT" | "SUM" | "MAX" | "AVG";
  slot: number | null;
  states: number[];
};
export type Aggregate = {
  operator: "AggregateExec";
  mode:
    "Partial" | "Final" | "FinalPartitioned" | "Single" | "SinglePartitioned";
  keys: number[];
  clustering: "None" | "Full" | "Partial([0])";
  measures: Measure[];
};
export type Exchange = {
  operator: "RepartitionExec";
  keys: number[];
  mode: "Hash" | "RoundRobinBatch";
};
export type Join = {
  operator: "HashJoinExec";
  mode: "Partitioned" | "CollectLeft";
  type: "Inner" | "Left";
  buildKey: number;
  probeKey: number;
  projection: number[];
};
export type Gather = { operator: "CoalescePartitionsExec"; fetch?: number };
export type Operation =
  | Scan
  | Project
  | Filter
  | Aggregate
  | Exchange
  | Join
  | Gather
  | Sort
  | Merge
  | Limit;
export type PhysicalNode<T extends Operation = Operation> = {
  id: string;
  path: number[];
  schema: Field[];
  partitions: number;
  op: T;
  children: PhysicalNode[];
};
export type PhysicalPlan = { root: PhysicalNode; batchSize: number };

// One clock for the whole tree. `at` commits a state change or return.
export type Update = {
  partition: number;
  start: number;
  at: number;
  input?: Batch;
  assignment?: number;
  mask?: import("../filter.ts").Truth[];
  side?: "build" | "probe";
  /** Ordered probe matches from the shared join, visible at commit only. */
  lookups?: { probeId: string; buildIds: string[] }[];
  /** Assembled join output awaiting departure, separate from the tail. */
  readyRows?: Row[];
  groups?: Row[];
  buffered?: Row[];
  mergePositions?: number[];
  retained?: number;
  publishedCutoff?: Row;
  skipped?: number;
  excluded?: number;
  matched?: number;
  routes?: { to: number; rows: Row[] }[];
  phase: string;
};
export type Stream = {
  batches: Batch[][];
  endAt: number[];
  updates: Update[];
  readyAt?: number[];
};
export type Stage = Stream & {
  node: PhysicalNode;
  children: Stage[];
  pressure?: boolean;
};
export const transfer = 1;
export const work = 0.5;
// Teaching time, not measured cost. Quantize to binary fractions to keep
// concurrent events at identical stops. Filters also materialize survivors.
export function workFor(rows: number, target: number, kept?: number) {
  const units = kept === undefined ? rows : (rows * 2 + kept) / 3;
  return work / 2 + Math.round(Math.min(1, units / target) * 16) / 64;
}
export const stride = transfer + work;
export const maxRows = 100_000;
export function batchId(
  node: PhysicalNode,
  partition: number,
  ordinal: number,
) {
  return `${node.id}:P${partition}-B${ordinal + 1}`;
}
