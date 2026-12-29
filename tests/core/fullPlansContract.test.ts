import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { FullPlanManifest } from "../../src/fullPlans/contract.ts";

const root = new URL("../../src/fullPlans/", import.meta.url);
const manifest: FullPlanManifest = JSON.parse(
  readFileSync(new URL("full-plans.manifest.json", root), "utf8"),
);
const [lesson] = manifest.lessons;
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

test("the standalone v1 manifest pins the published preset and profile", () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.embeddingApiVersion, 1);
  assert.equal(lesson.id, "bike-share-hourly-peak");
  assert.equal(lesson.sampleVersion, 1);
  assert.deepEqual(lesson.dataset, { id: "bike-share", version: "1" });
  assert.equal(lesson.presetId, "hourly-peak");
  assert.equal(lesson.defaultLayout, "ranges");
  assert.deepEqual(lesson.settingsProfile, {
    id: "hourly-peak-df56-v1",
    targetPartitions: 4,
    batchSize: 1024,
    previewRows: 50,
    optimizer: {},
  });
  assert.equal(lesson.sql.encoding, "utf-8");
  assert.equal(Buffer.byteLength(lesson.sql.text), 200);
  assert.equal(lesson.sql.bytes, 200);
  assert.equal(sha256(lesson.sql.text), lesson.sql.sha256);
  assert.equal(
    lesson.sql.sha256,
    "07421d562d401e6c893c5e4421322206ae2fc7613dc56ee24a97789553d9eeaf",
  );
  assert.deepEqual(lesson.provenance, {
    package: "plan-query-engine",
    packageVersion: "0.1.0-alpha.3",
    packageSha256:
      "eed7af5523d614970140129a775cd8fb6cc2ad487fd68eb677955f1ca00c5ac6",
    commit: "37650590665c25a2104fa37a97c672d0f81c56f6",
    queryApiVersion: 1,
    dataFusionVersion: "56.0.0",
    runtime: "browser-wasm",
    action: "run",
  });
});

test("each layout resolves to its own checksummed native plan", () => {
  const [original, ranges] = lesson.layouts;
  assert.equal(lesson.layouts.length, 2);
  assert.equal(original.id, "original");
  assert.equal(original.label, "2 mixed-station partitions");
  assert.equal(original.rangeLayout, false);
  assert.equal(original.sourcePartitions, 2);
  assert.deepEqual(original.sourceBatches, [8, 8]);
  assert.deepEqual(original.scanBatches, [4, 4, 4, 4]);
  assert.equal(original.ordering, null);
  assert.equal(ranges.id, "ranges");
  assert.equal(ranges.label, "4 sorted station ranges");
  assert.equal(ranges.rangeLayout, true);
  assert.equal(ranges.sourcePartitions, 4);
  assert.deepEqual(ranges.sourceBatches, [28, 14, 14, 10]);
  assert.deepEqual(ranges.scanBatches, ranges.sourceBatches);
  assert.equal(ranges.rangeKey, "station_id");
  assert.deepEqual(ranges.cuts, [7, 13, 19]);
  assert.deepEqual(ranges.ordering, {
    scope: "partition",
    ascending: ["station_id", "start_hour"],
  });
  for (const layout of lesson.layouts) {
    const mixed = layout.id === "original";
    assert.equal(layout.lastBatchRows.length, layout.sourcePartitions);
    const rows = layout.sourceBatches.reduce(
      (total, batches, p) =>
        total +
        (batches - 1) * layout.sourceBatchRows +
        layout.lastBatchRows[p],
      0,
    );
    assert.equal(rows, 16384);
    assert.equal(rows, lesson.rideCount);
    assert.equal(layout.physicalPlan, `evidence/hourly-peak/${layout.id}.txt`);
    const bytes = readFileSync(new URL(layout.physicalPlan, root));
    assert.equal(sha256(bytes), layout.physicalPlanSha256);
    const plan = bytes.toString("utf8");
    assert.ok(
      plan.includes(`partition_sizes=[${layout.scanBatches.join(", ")}]`),
    );
    assert.equal(plan.match(/RepartitionExec/g)?.length ?? 0, mixed ? 2 : 0);
    assert.equal(
      plan.match(/group_clustering_mode=Full/g)?.length ?? 0,
      mixed ? 0 : 2,
    );
  }
});

test("the shared result includes the 22 active stations and no winning-hour column", () => {
  assert.equal(lesson.result, "evidence/hourly-peak/result.json");
  const bytes = readFileSync(new URL(lesson.result, root));
  assert.equal(sha256(bytes), lesson.resultSha256);
  const result: { fields: { name: string }[]; rows: string[][] } = JSON.parse(
    bytes.toString("utf8"),
  );
  assert.deepEqual(
    result.fields.map((field) => field.name),
    ["station_id", "busiest_hour_trips"],
  );
  assert.deepEqual(
    result.rows.map(([id]) => Number(id)).sort((a, b) => a - b),
    Array.from({ length: 22 }, (_, i) => i + 1),
  );
  assert.deepEqual(
    result.rows.find(([id]) => id === "1"),
    ["1", "274"],
  );
});
