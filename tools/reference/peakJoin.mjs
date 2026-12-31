// Research only: a second query, not a registered lesson or a simulation.
import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { simulateHourlyPeak } from "../../src/core/fullPlans/hourlyPeak.ts";
import { joinPreview } from "../../src/core/fullPlans/joinPreview.ts";
import { sha256, version, withQueryEngine } from "./queryEngine.mjs";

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

// Compare the actual focus model with the diagnostic query, dropping hour
// just as the physical join projection does. Compare duplicates, not order.
function checkRangeBuffering(stations, matches) {
  const {
    operator: { run },
  } = joinPreview();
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
  assert.equal(run.probe.batches.flat().length, 82);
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
      if (process.argv.includes("--print")) console.log(id, plan);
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
      if (rangeLayout) checkRangeBuffering(stationRows, matches.result.rows);
      const answers = results.map(({ station, trips }) => [
        String(station),
        names.get(String(station)),
        String(trips),
      ]);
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
      }
      console.log(
        `${id}: EXPLAIN and ${profiles.length} RUN profiles verified, 22 answers.`,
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
