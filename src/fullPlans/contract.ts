/** Full Plans v1. Type-only contract; discovery reads full-plans.manifest.json. */
import type { ComponentType } from "react";

export type FullPlanLessonId = "bike-share-hourly-peak";
export type FullPlanLayout = "original" | "ranges";

/** Resolve against the host's verified catalog. Never carry SQL, plans or settings. */
export type QuerySampleReference = Readonly<{
  version: 1;
  lessonId: FullPlanLessonId;
  sampleVersion: 1;
  datasetId: "bike-share";
  datasetVersion: "1";
  presetId: "hourly-peak";
  settingsProfileId: "hourly-peak-df56-v2";
  layout: FullPlanLayout;
}>;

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

export interface FullPlanMetadata {
  id: FullPlanLessonId;
  sampleVersion: QuerySampleReference["sampleVersion"];
  label: string;
  dataset: {
    id: QuerySampleReference["datasetId"];
    version: QuerySampleReference["datasetVersion"];
  };
  presetId: QuerySampleReference["presetId"];
  defaultLayout: FullPlanLayout;
  rideCount: number;
  settingsProfile: {
    id: QuerySampleReference["settingsProfileId"];
    targetPartitions: number;
    batchSize: number;
    previewRows: number;
    /** Explicit Query Engine overrides only, identical for both layouts. */
    optimizer: { subset_repartition_threshold: 0 };
  };
  sql: { text: string; encoding: "utf-8"; bytes: number; sha256: string };
  layouts: readonly FullPlanLayoutMetadata[];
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
}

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
