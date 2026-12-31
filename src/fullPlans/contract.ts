/** Full Plans v1. Type-only contract; discovery reads full-plans.manifest.json. */
import type { ComponentType } from "react";

/** Each lesson owns one preset and one profile, shared by both layouts. */
interface LessonCatalog {
  "bike-share-hourly-peak": {
    presetId: "hourly-peak";
    settingsProfile: {
      id: "hourly-peak-df56-v2";
      optimizer: { subset_repartition_threshold: 0 };
    };
    layouts: readonly FullPlanLayoutMetadata[];
  };
  "bike-share-hourly-peak-join": {
    presetId: "hourly-peak-join";
    settingsProfile: {
      id: "hourly-peak-join-df56-v1";
      optimizer: { hash_join_single_partition_threshold: 0 };
    };
    layouts: readonly JoinLayoutMetadata[];
  };
}

export type FullPlanLessonId = keyof LessonCatalog;
export type FullPlanLayout = "original" | "ranges";

/** Resolve against the host's verified catalog. Never carry SQL, plans or settings. */
export type QuerySampleReference = {
  [Id in FullPlanLessonId]: Readonly<{
    version: 1;
    lessonId: Id;
    sampleVersion: 1;
    datasetId: "bike-share";
    datasetVersion: "1";
    presetId: LessonCatalog[Id]["presetId"];
    settingsProfileId: LessonCatalog[Id]["settingsProfile"]["id"];
    layout: FullPlanLayout;
  }>;
}[FullPlanLessonId];

export interface FullPlanLessonProps {
  id: FullPlanLessonId;
  /** Host-controlled primary layout. Comparison is internal to Simulator. */
  layout: FullPlanLayout;
  onLayoutChange: (layout: FullPlanLayout) => void;
  theme: "light" | "dark";
  /**
   * Keep mounted while inactive. Pause on hide or layout switch; never auto-resume.
   * Ordinary reactivation (including Back from Query Engine) restores the view,
   * including comparison and each layout's playhead, pan, zoom and focused node.
   * No persistence across unmount or browser refresh is required.
   */
  active: boolean;
  /**
   * Supply a fresh ID with the requested layout for each explicit "Simulate this
   * query", even for the same layout. Consume once when active: open Single plan
   * on that layout. Keep the ID stable on ordinary navigation. Do not use it as
   * a React key. Initial entry without an ID also opens Single plan.
   */
  navigationRequestId?: string;
  /**
   * Hide the action if absent. Send the explicitly chosen plan's layout, which
   * can differ from the primary layout in Compare. The host owns draft creation.
   */
  onOpenInQueryEngine?: (reference: QuerySampleReference) => void;
}

/** Runtime exports of the lazy React entry point in src/embed/fullPlans.tsx. */
export interface FullPlansModule {
  FullPlanLesson: ComponentType<FullPlanLessonProps>;
}

export interface FullPlanManifest {
  schemaVersion: 1;
  embeddingApiVersion: 1;
  lessons: readonly FullPlanMetadata[];
}

export type FullPlanMetadata<Id extends FullPlanLessonId = FullPlanLessonId> = {
  [K in Id]: { id: K } & LessonCatalog[K];
}[Id] & {
  sampleVersion: QuerySampleReference["sampleVersion"];
  label: string;
  dataset: {
    id: QuerySampleReference["datasetId"];
    version: QuerySampleReference["datasetVersion"];
  };
  defaultLayout: FullPlanLayout;
  rideCount: number;
  settingsProfile: {
    targetPartitions: number;
    batchSize: number;
    previewRows: number;
  };
  sql: { text: string; encoding: "utf-8"; bytes: number; sha256: string };
  /** Evidence paths are relative to the manifest; digests cover the file bytes. */
  result: string;
  resultSha256: string;
  provenance: {
    package: "plan-query-engine";
    packageVersion: string;
    packageSha256: string;
    commit: string;
    queryApiVersion: 1;
    dataFusionVersion: string;
    runtime: "browser-wasm";
    action: "run";
  };
};

/** Source, scan, range and ordering fields here describe rides only. */
export type FullPlanLayoutMetadata = {
  label: string;
  sourcePartitions: number;
  /** Batch counts per supplied rides partition, before physical planning. */
  sourceBatches: readonly number[];
  /** All batches except each partition's last have this many rows. */
  sourceBatchRows: number;
  lastBatchRows: readonly number[];
  /** Batch counts per planned DataSourceExec output partition. */
  scanBatches: readonly number[];
  physicalPlan: string;
  physicalPlanSha256: string;
} & (
  | { id: "original"; rangeLayout: false; ordering: null }
  | {
      id: "ranges";
      rangeLayout: true;
      rangeKey: "station_id";
      /** Equality belongs to the partition on the right. */
      cuts: readonly number[];
      ordering: { scope: "partition"; ascending: readonly string[] };
    }
);

/** The stations scan has one batch per supplied partition, before any exchange. */
type JoinLayoutMetadata = FullPlanLayoutMetadata &
  (
    | {
        id: "original";
        stations: { batchRows: readonly number[]; ordering: null };
      }
    | {
        id: "ranges";
        stations: {
          batchRows: readonly number[];
          rangeKey: "id";
          cuts: readonly number[];
          ordering: { scope: "partition"; ascending: readonly ["id"] };
        };
      }
  );
