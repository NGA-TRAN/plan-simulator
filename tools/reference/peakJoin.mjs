// Opt-in native evidence and profile checks. No SQL runtime in the lesson.
import assert from "node:assert/strict";
import console from "node:console";
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";
import { simulateHourlyPeak } from "../../src/core/fullPlans/hourlyPeak.ts";
import { joinPreview } from "../../src/core/fullPlans/joinPreview.ts";
import { digest, sha256, version, withQueryEngine } from "./queryEngine.mjs";

const root = new URL("../../src/fullPlans/", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const lesson = JSON.parse(read("full-plans.manifest.json")).lessons.find(
  (item) => item.id === "bike-share-hourly-peak-join",
);
assert.ok(lesson, "Missing bike-share-hourly-peak-join");
const sqlDigest =
  "1a9ee3f8f5232e001ed35bc80a9e88810c13f9ec42448fc60623133b7605d0ec";
const plans = {
  original: {
    partitioned:
      "c1fd722db17a97e69bdad1fdbf7639a75dafef0ce1959e2526db1adbf8fcd633",
    collected:
      "d93a13cafe4a75770eb00e194f982d7a1a667999d1af5de509737df05eff0d67",
  },
  ranges: {
    partitioned:
      "a7c8b748c3fe560d1f3e87ba177a2f45638375c8e570121079108e35e864e9b9",
    collected:
      "30a4b1963fff6903e09f744ead7e99fbfe7ae8b72512df215472378796909467",
  },
};
const bytes = { hash_join_single_partition_threshold: 0 };
const rows = { hash_join_single_partition_threshold_rows: 0 };
const subset = { subset_repartition_threshold: 0 };
const profiles = [
  ["host", bytes, "partitioned"],
  ["defaults", {}, "collected"],
  ["rows only", rows, "collected"],
  ["non-join lesson", subset, "collected"],
  ["both thresholds", { ...bytes, ...rows }, "partitioned"],
  ["host + subset", { ...bytes, ...subset }, "partitioned"],
];
const multiset = (values) => values.map((row) => JSON.stringify(row)).sort();
const normalize = (plan) => `${plan.trimEnd()}\n`;

// Only the lesson's exact RUN profile supplies evidence, not EXPLAIN,
// diagnostic queries, alternative profiles or a separate ANALYZE run.
function checkEvidence(id, run, rides, stations) {
  const layout = lesson.layouts.find((item) => item.id === id);
  assert.ok(layout, `Missing ${id} layout`);
  const { targetPartitions, batchSize, optimizer, previewRows } =
    lesson.settingsProfile;
  assert.deepEqual(run.request.settings, {
    targetPartitions,
    batchSize,
    optimizer,
    rangeLayout: layout.rangeLayout,
  });
  assert.equal(run.request.previewRows, previewRows);
  assert.equal(run.version, lesson.provenance.queryApiVersion);
  assert.equal(run.request.action, lesson.provenance.action);
  assert.equal(run.engineVersion, lesson.provenance.dataFusionVersion);
  assert.equal(rides.rowCount, lesson.rideCount);
  assert.equal(rides.partitions.length, layout.sourcePartitions);
  assert.deepEqual(
    rides.partitions,
    layout.sourceBatches.map((count, p) => ({
      batchRows: [
        ...Array(count - 1).fill(layout.sourceBatchRows),
        layout.lastBatchRows[p],
      ],
    })),
  );
  assert.deepEqual(
    stations.partitions,
    layout.stations.batchRows.map((rows) => ({ batchRows: [rows] })),
  );
  for (const [table, source] of [
    [rides, layout],
    [stations, layout.stations],
  ]) {
    assert.deepEqual(
      table.range,
      source.rangeKey ? { key: source.rangeKey, cuts: source.cuts } : undefined,
    );
    assert.deepEqual(
      table.ordering,
      source.ordering && {
        scope: source.ordering.scope,
        keys: source.ordering.ascending.map((name) => ({
          name,
          descending: false,
          nullsFirst: true,
        })),
      },
    );
  }
  const plan = normalize(run.physicalPlan);
  assert.equal(sha256(plan), layout.physicalPlanSha256);
  assert.equal(plan, read(layout.physicalPlan).toString("utf8"));
  const result = read(lesson.result);
  assert.equal(sha256(result), lesson.resultSha256);
  const expected = JSON.parse(result);
  assert.deepEqual(run.result.fields, expected.fields);
  assert.deepEqual(multiset(run.result.rows), multiset(expected.rows));
  if (process.argv.includes("--print")) {
    console.log(id, sha256(plan), plan);
    console.log(
      JSON.stringify({
        fields: run.result.fields,
        rows: run.result.rows.toSorted((a, b) => Number(a[0]) - Number(b[0])),
      }),
    );
  }
}

// Compare the actual focus model with the diagnostic query, dropping hour
// just as the physical join projection does. Compare duplicates, not order.
function checkJoinModel(layout, stations, matches) {
  const {
    operator: { run },
    tail,
  } = joinPreview(undefined, layout);
  assert.deepEqual(
    multiset(
      run.build.batches
        .flat()
        .flatMap((b) =>
          b.rows.map(({ cells }) => [String(cells.id), cells.name]),
        ),
    ),
    multiset(stations),
  );
  assert.equal(run.probe.batches.flat().length, layout === "ranges" ? 82 : 4);
  const outputs = run.parts.flatMap((part) => part.outputs);
  assert.equal(outputs.length, 4);
  assert.deepEqual(
    multiset(
      outputs.flatMap((b) =>
        b.rows.map(({ cells }) => [
          String(cells.id),
          cells.name,
          String(cells.trips),
        ]),
      ),
    ),
    multiset(matches.map(([id, name, , trips]) => [id, name, trips])),
  );
  return tail.results.map(({ station, name, trips }) => [
    String(station),
    name,
    String(trips),
  ]);
}

// Match the *entire* analyzed tree before looking at any counters. Never
// attribute an ANALYZE observation to RUN or derive a timeline from metrics.
function counters(measuredPlan, expectedPlan) {
  const lines = measuredPlan.trimEnd().split("\n");
  assert.equal(
    normalize(lines.map((line) => line.split(", metrics=[")[0]).join("\n")),
    expectedPlan,
  );
  const joins = lines.filter((line) =>
    line.trimStart().startsWith("HashJoinExec:"),
  );
  assert.equal(joins.length, 1);
  function metric(line, name) {
    const match = line.match(
      new RegExp(`(?:\\[|, )${name}=([\\d,]+)(?=, |\\])`),
    );
    assert.ok(match, `Missing ${name}: ${line}`);
    return Number(match[1].replaceAll(",", ""));
  }
  return {
    buildRows: metric(joins[0], "build_input_rows"),
    buildBatches: metric(joins[0], "build_input_batches"),
    probeRows: metric(joins[0], "input_rows"),
    probeBatches: metric(joins[0], "input_batches"),
    joinedRows: metric(joins[0], "output_rows"),
    joinedBatches: metric(joins[0], "output_batches"),
    resultRows: metric(lines[0], "output_rows"),
    resultBatches: metric(lines[0], "output_batches"),
  };
}

await withQueryEngine(async (page) => {
  const { bike, preset } = await page.evaluate(async () => {
    const { listDatasets, createQueryEngine } = await import("/index.js");
    const bike = listDatasets().find((b) => b.dataset.id === "bike-share");
    globalThis.engine = createQueryEngine();
    return {
      bike,
      preset: bike.presets.find((p) => p.id === "hourly-peak-join"),
    };
  });
  try {
    assert.deepEqual(bike.dataset, { id: "bike-share", version: "1" });
    assert.equal(preset.rangeLayout, true);
    assert.equal(sha256(preset.sql), sqlDigest);
    assert.equal(lesson.provenance.packageVersion, version);
    assert.equal(lesson.provenance.packageSha256, digest);
    assert.deepEqual(lesson.dataset, bike.dataset);
    assert.equal(lesson.presetId, preset.id);
    assert.equal(lesson.label, preset.label);
    assert.equal(lesson.defaultLayout, "ranges");
    assert.equal(lesson.settingsProfile.id, "hourly-peak-join-df56-v1");
    assert.equal(lesson.sql.text, preset.sql);
    assert.equal(lesson.sql.sha256, sqlDigest);
    console.log(`Query Engine ${version}: ${preset.label}`);
    if (process.argv.includes("--print")) console.log(preset.sql);
    let serial = 0;
    for (const [id, expected] of Object.entries(plans)) {
      const rangeLayout = id === "ranges";
      const tables = rangeLayout ? bike.rangeTables : bike.tables;
      const stations = tables.find((table) => table.name === "stations");
      const rides = tables.find((table) => table.name === "rides");
      assert.equal(rides.rowCount, 81920);
      assert.equal(stations.rowCount, 24);
      for (const [table, key] of [
        [stations, "id"],
        [rides, "station_id"],
      ]) {
        assert.deepEqual(
          table.fields.find((f) => f.name === key),
          { name: key, type: "Int32", nullable: false },
        );
        assert.deepEqual(
          table.range,
          rangeLayout ? { key, cuts: [3, 9, 16] } : undefined,
        );
      }
      assert.deepEqual(
        stations.partitions.map((p) => p.batchRows),
        rangeLayout ? [[2], [6], [7], [9]] : [[24]],
      );

      async function execute(
        action,
        optimizer = bytes,
        sql = preset.sql,
        previewRows = 50,
      ) {
        const request = {
          version: 1,
          id: `${id}-${++serial}`,
          action,
          sql,
          dataset: bike.dataset,
          settings: {
            targetPartitions: 4,
            batchSize: 1024,
            optimizer,
            rangeLayout,
          },
          previewRows,
        };
        const run = await page.evaluate(
          (r) => globalThis.engine.execute(r),
          request,
        );
        assert.equal(run.status, "ok", JSON.stringify(run.diagnostics));
        assert.deepEqual(run.request, request);
        assert.equal(run.engineVersion, "56.0.0");
        if (action === "run") assert.equal(run.result.truncated, false);
        return run;
      }

      const plan = normalize((await execute("explain")).physicalPlan);
      assert.equal(sha256(plan), expected.partitioned);
      const key = "datafusion.optimizer.hash_join_single_partition_threshold";
      const setting = await execute("run", bytes, `SHOW ${key}`);
      assert.deepEqual(setting.result.rows, [[key, "0"]]);
      const stationRows = (
        await execute("run", bytes, "SELECT id, name FROM stations")
      ).result.rows;
      const names = new Map(stationRows);
      assert.equal(stationRows.length, 24);
      assert.equal(names.size, 24);
      const model = simulateHourlyPeak(id);
      const { hourly, results } = model;
      assert.equal(hourly.length, 486);
      assert.ok(hourly.every((row) => names.has(String(row.station))));
      // Check all matches, including non-winning hours that MAX would hide.
      // This separate query does not establish batch boundaries in the preset.
      const matches = await execute(
        "run",
        bytes,
        `
        SELECT s.id, s.name, r.start_hour, r.trips FROM stations s JOIN
          (SELECT station_id, start_hour, COUNT(*) AS trips FROM rides
           GROUP BY station_id, start_hour) r ON s.id = r.station_id`,
        500,
      );
      assert.deepEqual(
        multiset(matches.result.rows),
        multiset(
          hourly.map(({ station, hour, trips }) => [
            String(station),
            names.get(String(station)),
            String(hour),
            String(trips),
          ]),
        ),
      );
      const answers = checkJoinModel(id, stationRows, matches.result.rows);
      assert.deepEqual(
        multiset(answers),
        multiset(
          results.map(({ station, trips }) => [
            String(station),
            names.get(String(station)),
            String(trips),
          ]),
        ),
      );
      assert.equal(answers.length, 22);
      assert.deepEqual(
        [...names.keys()]
          .filter((key) => !answers.some(([station]) => station === key))
          .sort(),
        ["23", "24"],
      );
      for (const [label, optimizer, mode] of profiles) {
        const run = await execute("run", optimizer);
        assert.equal(
          sha256(normalize(run.physicalPlan)),
          expected[mode],
          `${id}: ${label}`,
        );
        assert.deepEqual(run.result.fields, [
          { name: "id", type: "Int32", nullable: false },
          { name: "name", type: "Utf8", nullable: false },
          { name: "busiest_hour_trips", type: "Int64", nullable: true },
        ]);
        assert.deepEqual(multiset(run.result.rows), multiset(answers));
        if (label === "host") checkEvidence(id, run, rides, stations);
      }
      console.log(
        `${id}: catalog, evidence, EXPLAIN and ${profiles.length} RUN profiles verified, 22 answers.`,
      );

      if (process.argv.includes("--analyze")) {
        const observed = counters(
          (await execute("analyze")).measuredPlan,
          plan,
        );
        console.log(`${id}: separate ANALYZE observation`, observed);
        assert.deepEqual(observed, {
          buildRows: 24,
          buildBatches: 4,
          probeRows: 486,
          probeBatches: rangeLayout ? 82 : 4,
          joinedRows: 486,
          joinedBatches: 4,
          resultRows: 22,
          resultBatches: rangeLayout ? 8 : 4,
        });
      }
    }
  } finally {
    await page.evaluate(() => globalThis.engine.dispose());
  }
});
