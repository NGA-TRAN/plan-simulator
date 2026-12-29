// Opt-in public reference check, never imported by the simulator or host.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";
import { chromium } from "@playwright/test";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const root = new URL("../../src/fullPlans/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const release =
  "https://registry.npmjs.org/plan-query-engine/-/plan-query-engine-0.1.0-alpha.3.tgz";
const digest =
  "eed7af5523d614970140129a775cd8fb6cc2ad487fd68eb677955f1ca00c5ac6";

// Verify the archive independently of the manifest before loading any code.
const response = await globalThis.fetch(release, { redirect: "error" });
assert.ok(response.ok, `npm returned ${response.status}`);
const archive = Buffer.from(await response.arrayBuffer());
assert.equal(sha256(archive), digest);
const assets = new Map();
for (const name of [
  "index.js",
  "worker.js",
  "plan_query_engine.js",
  "plan_query_engine_bg.wasm",
]) {
  const body = execFileSync("tar", ["-xOzf", "-", `package/${name}`], {
    input: archive,
    maxBuffer: 128 * 1024 * 1024,
  });
  assets.set(`https://reference.invalid/${name}`, {
    body,
    contentType: name.endsWith(".wasm")
      ? "application/wasm"
      : "text/javascript",
  });
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === "https://reference.invalid/")
      return route.fulfill({
        contentType: "text/html",
        body: "<title>Reference</title>",
      });
    const asset = assets.get(url);
    return asset ? route.fulfill(asset) : route.abort();
  });
  await page.goto("https://reference.invalid/");
  const { dataset, preset, runs } = await page.evaluate(async () => {
    const { createQueryEngine, listDatasets } = await import("/index.js");
    const bike = listDatasets().find(
      (entry) => entry.dataset.id === "bike-share",
    );
    const preset = bike.presets.find((entry) => entry.id === "hourly-peak");
    const engine = createQueryEngine();
    const runs = [];
    try {
      for (const rangeLayout of [false, true]) {
        const tables = rangeLayout ? bike.rangeTables : bike.tables;
        const rides = tables.find((table) => table.name === "rides");
        const run = await engine.execute({
          version: 1,
          id: rangeLayout ? "ranges" : "original",
          action: "run",
          dataset: bike.dataset,
          sql: preset.sql,
          settings: {
            targetPartitions: 4,
            batchSize: 1024,
            optimizer: {},
            rangeLayout,
          },
          previewRows: 50,
        });
        // Independent diagnostic query, not the lesson plan. For mixed inputs
        // the catalog's ride_id is a 1-based ordinal in 1,024-row batches.
        const batch = rangeLayout
          ? ""
          : "CAST(FLOOR((ride_id - 1) / 1024.0) AS BIGINT), ";
        const groups = await engine.execute({
          ...run.request,
          id: `${run.request.id}-group-check`,
          sql: `SELECT ${batch}station_id, start_hour, COUNT(*) FROM rides GROUP BY ${batch}station_id, start_hour`,
          previewRows: 10000,
        });
        runs.push({ rides, run, groups });
      }
    } finally {
      engine.dispose();
    }
    return { dataset: bike.dataset, preset, runs };
  });

  const print = process.argv.includes("--print");
  const lesson = print
    ? null
    : JSON.parse(read("full-plans.manifest.json")).lessons.find(
        (item) => item.id === "bike-share-hourly-peak",
      );
  if (!print) {
    assert.ok(lesson, "Missing bike-share-hourly-peak");
    assert.equal(lesson.provenance.packageSha256, digest);
    assert.equal(sha256(read(lesson.result)), lesson.resultSha256);
    assert.deepEqual(dataset, lesson.dataset);
    assert.equal(preset.id, lesson.presetId);
    assert.equal(preset.label, lesson.label);
    assert.equal(preset.rangeLayout, lesson.defaultLayout === "ranges");
    assert.equal(preset.sql, lesson.sql.text);
    assert.equal(sha256(preset.sql), lesson.sql.sha256);
  } else
    console.log(
      JSON.stringify({ dataset, preset, sqlSha256: sha256(preset.sql) }),
    );

  for (const { rides, run, groups } of runs) {
    assert.equal(run.status, "ok", JSON.stringify(run.diagnostics));
    assert.equal(run.engineVersion, "56.0.0");
    assert.equal(run.result.truncated, false);
    assert.equal(run.result.rows.length, 22);
    // The query has one row per station and no ORDER BY.
    const result = {
      fields: run.result.fields,
      rows: run.result.rows.toSorted((a, b) => Number(a[0]) - Number(b[0])),
    };
    const id = run.request.id;
    const plan = `${run.physicalPlan.trimEnd()}\n`;
    if (print) {
      console.log(id, sha256(plan), JSON.stringify(result));
      console.log(plan);
      continue;
    }
    const layout = lesson.layouts.find((item) => item.id === id);
    assert.ok(layout, `Missing ${id} layout`);
    assert.equal(run.version, lesson.provenance.queryApiVersion);
    assert.equal(run.request.action, lesson.provenance.action);
    assert.equal(run.engineVersion, lesson.provenance.dataFusionVersion);
    const { targetPartitions, batchSize, optimizer, previewRows } =
      lesson.settingsProfile;
    assert.deepEqual(run.request.settings, {
      targetPartitions,
      batchSize,
      optimizer,
      rangeLayout: layout.rangeLayout,
    });
    assert.equal(run.request.previewRows, previewRows);
    assert.equal(rides.rowCount, lesson.rideCount);
    assert.equal(rides.partitions.length, layout.sourcePartitions);
    const partitions = layout.sourceBatches.map((count, p) => ({
      batchRows: [
        ...Array(count - 1).fill(layout.sourceBatchRows),
        layout.lastBatchRows[p],
      ],
    }));
    assert.deepEqual(rides.partitions, partitions);
    assert.deepEqual(
      rides.range ?? null,
      layout.rangeKey ? { key: layout.rangeKey, cuts: layout.cuts } : null,
    );
    assert.deepEqual(
      rides.ordering,
      layout.ordering && {
        scope: layout.ordering.scope,
        keys: layout.ordering.ascending.map((name) => ({
          name,
          descending: false,
          nullsFirst: true,
        })),
      },
    );
    assert.equal(plan, read(layout.physicalPlan).toString("utf8"));
    assert.equal(sha256(plan), layout.physicalPlanSha256);
    assert.deepEqual(result, JSON.parse(read(lesson.result)));
    const { simulateHourlyPeak } =
      await import("../../src/core/fullPlans/hourlyPeak.ts");
    const model = simulateHourlyPeak(id);
    assert.equal(groups.status, "ok", JSON.stringify(groups.diagnostics));
    assert.equal(groups.result.truncated, false);
    const tuple = ({ station, hour, trips }) => [station, hour, trips];
    const expected = layout.rangeLayout
      ? model.hourly.map(tuple)
      : model.scan
          .flat()
          .flatMap((batch, i) => batch.values.map((row) => [i, ...tuple(row)]));
    const keys = (rows) => rows.map((row) => row.join(":")).sort();
    assert.deepEqual(keys(expected), keys(groups.result.rows));
    assert.deepEqual(
      keys(model.results.map(({ station, trips }) => [station, trips])),
      keys(result.rows),
    );
    console.log(
      `${id}: catalog, plan, schema, ${expected.length} group counts and all 22 rows match.`,
    );
  }
} finally {
  await browser.close();
}
