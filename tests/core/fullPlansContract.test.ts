import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { FullPlanManifest } from "../../src/fullPlans/contract.ts";
import { fullPlanEvidence } from "../../tools/full-plan-evidence.ts";

const root = new URL("../../src/fullPlans/", import.meta.url);
const manifest: FullPlanManifest = JSON.parse(
  readFileSync(new URL("full-plans.manifest.json", root), "utf8"),
);
const [lesson, join] = manifest.lessons;
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

test("discovery exposes only the two released samples, each with its own preset and profile", () => {
  assert.deepEqual(
    manifest.lessons.map(({ id }) => id),
    ["bike-share-hourly-peak", "bike-share-hourly-peak-join"],
  );
  assert.equal(join.sampleVersion, 1);
  assert.deepEqual(join.dataset, lesson.dataset);
  assert.deepEqual(join.provenance, lesson.provenance);
  assert.equal(join.presetId, "hourly-peak-join");
  assert.equal(join.defaultLayout, "ranges");
  assert.deepEqual(join.settingsProfile, {
    id: "hourly-peak-join-df56-v1",
    targetPartitions: 4,
    batchSize: 1024,
    previewRows: 50,
    optimizer: { hash_join_single_partition_threshold: 0 },
  });
  assert.equal(join.sql.encoding, "utf-8");
  assert.equal(Buffer.byteLength(join.sql.text), 247);
  assert.equal(join.sql.bytes, 247);
  assert.equal(sha256(join.sql.text), join.sql.sha256);
  assert.equal(
    join.sql.sha256,
    "1a9ee3f8f5232e001ed35bc80a9e88810c13f9ec42448fc60623133b7605d0ec",
  );
});

test("the alpha.4 preset shares an explicit subset threshold in a distinct settings profile", () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.embeddingApiVersion, 1);
  assert.equal(lesson.id, "bike-share-hourly-peak");
  assert.equal(lesson.sampleVersion, 1);
  assert.deepEqual(lesson.dataset, { id: "bike-share", version: "1" });
  assert.equal(lesson.presetId, "hourly-peak");
  assert.equal(lesson.defaultLayout, "ranges");
  assert.deepEqual(lesson.settingsProfile, {
    id: "hourly-peak-df56-v2",
    targetPartitions: 4,
    batchSize: 1024,
    previewRows: 50,
    optimizer: { subset_repartition_threshold: 0 },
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
    packageVersion: "0.1.0-alpha.4",
    packageSha256:
      "6dd5bdb74d0adb2c0511c380a702c69d683ccedbe6e56c90de8813c885fd09dc",
    commit: "ca0199aabd916732e2d9e8613491d974c640ad2e",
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
  assert.deepEqual(original.sourceBatches, [40, 40]);
  assert.deepEqual(original.scanBatches, [20, 20, 20, 20]);
  assert.deepEqual(original.lastBatchRows, [1024, 1024]);
  assert.equal(original.ordering, null);
  assert.equal(ranges.id, "ranges");
  assert.equal(ranges.label, "4 sorted station ranges");
  assert.equal(ranges.rangeLayout, true);
  assert.equal(ranges.sourcePartitions, 4);
  assert.deepEqual(ranges.sourceBatches, [23, 18, 21, 20]);
  assert.deepEqual(ranges.lastBatchRows, [877, 148, 2, 1021]);
  assert.deepEqual(ranges.scanBatches, ranges.sourceBatches);
  assert.equal(ranges.rangeKey, "station_id");
  assert.deepEqual(ranges.cuts, [3, 9, 16]);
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
    assert.equal(layout.sourceBatchRows, 1024);
    assert.equal(rows, 81920);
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
    ["1", "1366"],
  );
});

test("the join keeps the rides layouts but pins a distinct build scan and plan for each", () => {
  assert.equal(join.id, "bike-share-hourly-peak-join");
  assert.equal(join.rideCount, lesson.rideCount);
  assert.deepEqual(
    join.layouts.map(({ id }) => id),
    ["original", "ranges"],
  );
  for (const layout of join.layouts) {
    const { physicalPlan, physicalPlanSha256, stations } = layout;
    const mixed = layout.id === "original";
    const rides = lesson.layouts.find((l) => l.id === layout.id);
    assert.ok(rides);
    assert.deepEqual(layout, {
      ...rides,
      stations,
      physicalPlan,
      physicalPlanSha256,
    });
    assert.deepEqual(
      stations,
      mixed
        ? { batchRows: [24], ordering: null }
        : {
            batchRows: [2, 6, 7, 9],
            rangeKey: "id",
            cuts: [3, 9, 16],
            ordering: { scope: "partition", ascending: ["id"] },
          },
    );
    assert.equal(physicalPlan, `evidence/hourly-peak-join/${layout.id}.txt`);
    const bytes = readFileSync(new URL(physicalPlan, root));
    assert.equal(sha256(bytes), physicalPlanSha256);
    assert.equal(
      physicalPlanSha256,
      mixed
        ? "c1fd722db17a97e69bdad1fdbf7639a75dafef0ce1959e2526db1adbf8fcd633"
        : "a7c8b748c3fe560d1f3e87ba177a2f45638375c8e570121079108e35e864e9b9",
    );
    const plan = bytes.toString("utf8");
    assert.match(plan, /HashJoinExec: mode=Partitioned, join_type=Inner/);
    assert.equal(plan.match(/DataSourceExec/g)?.length, 2);
    assert.equal(plan.match(/RepartitionExec/g)?.length ?? 0, mixed ? 3 : 0);
    assert.equal(plan.includes("group_clustering_mode=Partial([0])"), !mixed);
  }
});

test("the join result names all 22 active stations and omits unmatched Docks 23 and 24", () => {
  assert.equal(join.result, "evidence/hourly-peak-join/result.json");
  const bytes = readFileSync(new URL(join.result, root));
  assert.equal(sha256(bytes), join.resultSha256);
  const counts: { rows: string[][] } = JSON.parse(
    readFileSync(new URL(lesson.result, root), "utf8"),
  );
  assert.deepEqual(JSON.parse(bytes.toString("utf8")), {
    fields: [
      { name: "id", type: "Int32", nullable: false },
      { name: "name", type: "Utf8", nullable: false },
      { name: "busiest_hour_trips", type: "Int64", nullable: true },
    ],
    rows: counts.rows.map(([id, trips]) => [id, `Dock ${id}`, trips]),
  });
});

test("review packaging checks all six files and rejects crossed or altered evidence", () => {
  const read = (name: string) => readFileSync(new URL(name, root));
  const files = fullPlanEvidence(manifest, read);
  assert.deepEqual(
    [...files.keys()].sort(),
    ["hourly-peak", "hourly-peak-join"]
      .flatMap((preset) =>
        ["original.txt", "ranges.txt", "result.json"].map(
          (file) => `evidence/${preset}/${file}`,
        ),
      )
      .sort(),
  );
  for (const name of files.keys()) {
    assert.throws(
      () =>
        fullPlanEvidence(manifest, (path) =>
          path === name ? Buffer.from("changed") : read(path),
        ),
      assert.AssertionError,
    );
  }
  const crossed = structuredClone(manifest);
  crossed.lessons[1].result = lesson.result;
  crossed.lessons[1].resultSha256 = lesson.resultSha256;
  assert.throws(() => fullPlanEvidence(crossed, read), assert.AssertionError);
  const altered = structuredClone(manifest);
  altered.lessons[1].sql.text += "\n";
  assert.throws(() => fullPlanEvidence(altered, read), assert.AssertionError);
});
