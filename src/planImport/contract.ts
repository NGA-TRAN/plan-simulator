// Structural ports: only the fields consumed by Simulator. No runtime
// dependency on a renderer, browser worker or experimental package.
import type { FilterPlan } from "../core/filterPlan.ts";
import type { PlanRow } from "../core/planStream.ts";
import type { ProjectionPlan } from "../core/projectionPlan.ts";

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
type Request = {
  version: number;
  action: string;
  id: string;
  dataset: Dataset;
  settings: Settings;
  simulationInputs?: { version: number };
};
export type Field = { name: string; type: string; nullable: boolean };
type Reference = {
  sourcePartition: number;
  sourceBatch: number;
  rowCount: number;
};
export type ScanBinding = {
  path: readonly number[];
  operator: string;
  table: string;
  outputSchema: readonly (Field & { sourceIndex: number })[];
  partitioning: { kind: string; count: number };
  fetch: number | null;
  ordering: readonly unknown[] | null;
  partitions: readonly { index: number; batches: readonly Reference[] }[];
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
  simulationInputs?: Manifest | Unavailable;
};
export type ResolvedInputs =
  | Unavailable
  | (Manifest &
      Submission & {
        physicalPlan: string;
        tables: readonly SourceTable[];
      });

// No schedule yet: each assignment is a whole source batch. A scan may
// return multiple smaller batches with the same source identity.
export type BoundSource = {
  path: number[];
  table: string;
  schema: Field[];
  partitions: (Reference & { rows: PlanRow[] })[][];
};
export type BoundStep = { path: number[]; schema: Field[] } & (
  | { operator: "FilterExec"; plan: FilterPlan }
  | { operator: "ProjectionExec"; plan: ProjectionPlan }
);
export type BoundPlan = {
  batchSize: number;
  source: BoundSource;
  steps: BoundStep[];
};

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
