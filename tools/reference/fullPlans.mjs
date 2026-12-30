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
const version = "0.1.0-alpha.4";
const digest =
  "6dd5bdb74d0adb2c0511c380a702c69d683ccedbe6e56c90de8813c885fd09dc";

// Verify the published bytes independently of the manifest before loading code.
async function loadArchive() {
  if (process.env.QUERY_ENGINE_TGZ)
    return readFileSync(process.env.QUERY_ENGINE_TGZ);
  const response = await globalThis.fetch(
    `https://registry.npmjs.org/plan-query-engine/-/plan-query-engine-${version}.tgz`,
    { redirect: "error" },
  );
  assert.ok(response.ok, `npm returned ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
const archive = await loadArchive();
assert.equal(sha256(archive), digest);
const metadata = JSON.parse(
  execFileSync("tar", ["-xOzf", "-", "package/package.json"], {
    input: archive,
    encoding: "utf8",
  }),
);
assert.equal(metadata.name, "plan-query-engine");
assert.equal(metadata.version, version);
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
  const { dataset, preset, runs, defaults } = await page.evaluate(async () => {
    const { createQueryEngine, listDatasets, listOptimizerSettings } =
      await import("/index.js");
    const catalog = listOptimizerSettings();
    const defaults = Object.fromEntries(
      catalog.map(({ name, default: value }) => [name, value]),
    );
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
            optimizer: { subset_repartition_threshold: 0 },
            rangeLayout,
          },
          previewRows: 50,
        });
        // The Settings notes explain why overriding the default does not
        // change either of these plans at target 4. Check that claim directly.
        const baseline = await engine.execute({
          ...run.request,
          id: `${run.request.id}-defaults`,
          settings: { ...run.request.settings, optimizer: {} },
        });
        if (
          baseline.status !== "ok" ||
          baseline.physicalPlan !== run.physicalPlan
        )
          throw new Error(`Default plan differs for ${run.request.id}`);
        // Verify the catalog without overrides, then independently check the
        // effective value of each explicit lesson override. A request echo
        // alone doesn't show whether DataFusion applied a setting.
        for (const { key, name } of catalog) {
          const settings = run.request.settings;
          const profiles = Object.hasOwn(settings.optimizer, name)
            ? [{}, settings.optimizer]
            : [{}];
          for (const optimizer of profiles) {
            const check = await engine.execute({
              ...run.request,
              id: `${run.request.id}-${name}-${Object.keys(optimizer).length}`,
              settings: { ...settings, optimizer },
              sql: `SHOW ${key}`,
            });
            const rows = check.result?.rows;
            const expected = optimizer[name] ?? defaults[name];
            if (
              rows?.length !== 1 ||
              rows[0][0] !== key ||
              rows[0][1] !== String(expected)
            )
              throw new Error(
                `Expected ${key}=${expected}: ${JSON.stringify(rows ?? check.diagnostics)}`,
              );
          }
        }
        // Independent diagnostic query, not the lesson plan. For mixed inputs
        // the catalog's ride_id is a 1-based ordinal in 1,024-row batches.
        const batchRows = rides.partitions[0].batchRows[0];
        const batch = rangeLayout
          ? ""
          : `CAST(FLOOR((ride_id - 1) / ${batchRows}.0) AS BIGINT), `;
        // 80 × 486 mixed contributions exceed the 10,000-row preview.
        // Query disjoint whole batches; do not sample a truncated result.
        const stride = rangeLayout ? rides.rowCount : 16 * batchRows;
        const groups = [];
        for (let start = 0; start < rides.rowCount; start += stride) {
          const where = rangeLayout
            ? ""
            : `WHERE ride_id > ${start} AND ride_id <= ${start + stride}`;
          const check = await engine.execute({
            ...run.request,
            id: `${run.request.id}-group-check-${start}`,
            sql: `SELECT ${batch}station_id, start_hour, COUNT(*) FROM rides ${where} GROUP BY ${batch}station_id, start_hour`,
            previewRows: 10000,
          });
          if (check.status !== "ok" || check.result.truncated)
            throw new Error(
              `Incomplete ${check.request.id}: ${JSON.stringify(check.diagnostics)}`,
            );
          groups.push(...check.result.rows);
        }
        runs.push({ rides, run, groups });
      }
    } finally {
      engine.dispose();
    }
    return { dataset: bike.dataset, preset, runs, defaults };
  });

  const print = process.argv.includes("--print");
  const lesson = print
    ? null
    : JSON.parse(read("full-plans.manifest.json")).lessons.find(
        (item) => item.id === "bike-share-hourly-peak",
      );
  if (!print) {
    assert.ok(lesson, "Missing bike-share-hourly-peak");
    assert.equal(lesson.provenance.packageVersion, version);
    assert.equal(lesson.provenance.packageSha256, digest);
    assert.deepEqual(
      defaults,
      JSON.parse(read("evidence/hourly-peak/optimizer-defaults.json")),
    );
    console.log(
      `${Object.keys(defaults).length} optimizer defaults and the explicit subset threshold match both layouts.`,
    );
    assert.equal(sha256(read(lesson.result)), lesson.resultSha256);
    assert.deepEqual(dataset, lesson.dataset);
    assert.equal(preset.id, lesson.presetId);
    assert.equal(preset.label, lesson.label);
    assert.equal(preset.rangeLayout, lesson.defaultLayout === "ranges");
    assert.equal(preset.sql, lesson.sql.text);
    assert.equal(sha256(preset.sql), lesson.sql.sha256);
  } else
    console.log(
      JSON.stringify({
        dataset,
        preset,
        sqlSha256: sha256(preset.sql),
        defaults,
      }),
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
      console.log(
        JSON.stringify({
          rows: rides.rowCount,
          partitions: rides.partitions,
          range: rides.range,
          groups: groups.length,
        }),
      );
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
    const tuple = ({ station, hour, trips }) => [station, hour, trips];
    const expected = layout.rangeLayout
      ? model.hourly.map(tuple)
      : model.scan
          .flat()
          .flatMap((batch, i) => batch.values.map((row) => [i, ...tuple(row)]));
    const keys = (rows) => rows.map((row) => row.join(":")).sort();
    assert.deepEqual(keys(expected), keys(groups));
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
