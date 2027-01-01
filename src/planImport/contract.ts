// Structural ports: only the fields consumed by Simulator. No runtime
// dependency on a renderer, browser worker or experimental package.
import type { Field, SourceBatch } from "../core/unaryPlan.ts";
export type {
  BoundPlan,
  BoundSource,
  BoundStep,
  Field,
} from "../core/unaryPlan.ts";

export type Span = { line: number; start: number; end: number };
export type Diagnostic = {
  code: string;
  message: string;
  span?: Span;
  relatedSpan?: Span;
  path?: readonly number[];
};
export type Property = { name: string | null; rawValue: string; span: Span };
export type ParsedNode = {
  operator: string;
  span: Span;
  properties: readonly Property[];
  wrappers: readonly { operator: string; span: Span }[];
  metrics: readonly unknown[] | null;
  children: readonly ParsedNode[];
};
export type StrictParser = (
  text: string,
) => { originalText: string } & (
  | { ok: true; root: ParsedNode }
  | { ok: false; diagnostics: readonly Diagnostic[] }
);
export type LocatedNode = ParsedNode & { path: number[] };

type Settings = {
  batchSize: number;
  targetPartitions: number;
  rangeLayout?: boolean;
  optimizer?: Readonly<Record<string, number | boolean | undefined>>;
};
type Dataset = { id: string; version: string };
/** Catalog copy supplied by the host, never evidence about the submitted tree. */
export type DatasetLearning = Readonly<{
  order: number;
  focus: string;
  description: string;
  objectives: readonly string[];
}>;
type Request = {
  version: number;
  action: string;
  id: string;
  /** Display only, except as a rejection signal for legacy V2 without physical arguments. */
  sql?: string;
  dataset: Dataset;
  settings: Settings;
  simulationInputs?: { version: number };
};
export type PhysicalKey = { expression: string; outputIndex: number | null };
export type SortKey = PhysicalKey & {
  descending: boolean;
  nullsFirst: boolean;
};
export type Distribution = { count: number } & (
  | { kind: "unknown" | "roundRobin" }
  | {
      kind: "hash";
      expressions: readonly string[];
      keys: readonly PhysicalKey[];
    }
  | {
      kind: "range";
      boundary: "equal-goes-right";
      keys: readonly SortKey[];
      splitPoints: readonly (readonly (
        number | bigint | string | boolean | null
      )[])[];
    }
);
export type AggregateArgument =
  | { kind: "column"; inputIndex: number }
  | { kind: "literal"; type: string; value: unknown }
  | { kind: "cast"; type: string; input: AggregateArgument }
  | {
      kind: "expression";
      expression: string;
      children: readonly AggregateArgument[];
    };
export type NodeMetadata = {
  path: readonly number[];
  operator: string;
  outputSchema: readonly Field[];
  partitioning: Distribution;
  ordering: { scope: "partition" | "global"; keys: readonly SortKey[] } | null;
  aggregateMode?: string;
  aggregateArguments?: readonly (readonly AggregateArgument[])[];
  stateFieldIndices?: readonly (readonly number[])[];
};
export type ScanBinding = {
  path: readonly number[];
  operator: string;
  table: string;
  outputSchema: readonly (Field & { sourceIndex: number })[];
  partitioning: { kind: string; count: number };
  fetch: number | null;
  ordering: readonly unknown[] | null;
  partitions: readonly { index: number; batches: readonly SourceBatch[] }[];
};
export type SourceTable = {
  name: string;
  fields: readonly Field[];
  partitions: readonly {
    batches: readonly (readonly (readonly unknown[])[])[];
  }[];
};
type Manifest = {
  status: "available";
  version: number;
  bindingId: string;
  packageVersion: string;
  wasmFingerprint: string;
  planFingerprint: string;
  dataset: Dataset & { fingerprint: string; layout: string };
  effectiveSettings: Settings;
  scans: readonly ScanBinding[];
  nodes?: readonly NodeMetadata[];
};
type Unavailable = {
  status: "unavailable";
  reason: string;
  message: string;
  path?: readonly number[];
};
type Submission = { request: Request; engineVersion: string };
export type CompletedQuery = Submission & {
  status: string;
  physicalPlan?: string;
  /** Original output for inspection only; never parsed for playback. */
  measuredPlan?: string;
  logicalPlan?: string;
  simulationInputs?: Manifest | Unavailable;
};
export type ResolvedInputs =
  | Unavailable
  | (Manifest &
      Submission & {
        physicalPlan: string;
        tables: readonly SourceTable[];
      });

export class Incompatible extends Error {
  readonly diagnostic: Diagnostic;
  constructor(
    code: string,
    message: string,
    node?: LocatedNode,
    span = node?.span,
  ) {
    super(message);
    this.diagnostic = { code, message, path: node?.path, span };
  }
}
