import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  inspectStation,
  peakScanPlayback,
  peakSnapshot,
  simulateHourlyPeak,
} from "../../src/core/fullPlans/hourlyPeak.ts";
import result from "../../src/fullPlans/evidence/hourly-peak/result.json" with { type: "json" };

const mixed = simulateHourlyPeak("original");
const sorted = simulateHourlyPeak("ranges");
const pressure = simulateHourlyPeak("original", { pressure: true });
const byStation = (a: string[], b: string[]) => Number(a[0]) - Number(b[0]);

test("pressure clears and rebuilds partial COUNT without changing the query or answers", () => {
  assert.equal(mixed.pressure, false);
  assert.throws(
    () => simulateHourlyPeak("ranges", { pressure: true }),
    /mixed/,
  );
  assert.deepEqual(pressure.nodes, mixed.nodes);
  assert.deepEqual(pressure.scan, mixed.scan);
  assert.deepEqual(
    simulateHourlyPeak("original", { pressure: true }),
    pressure,
  );
  const events = pressure.events.filter(
    (e) => e.node === "partial-count" && e.partition === 0,
  );
  const flushes = events.filter((e) => e.pressureFlush);
  assert.equal(flushes.length, 20);
  for (const e of flushes) {
    const built = events[events.indexOf(e) - 1];
    assert.equal(built.open?.length, 486);
    assert.deepEqual(e.output?.values, built.open);
    assert.deepEqual(e.open, []);
    assert.equal(e.ended, false);
  }
  assert.equal(events.at(-1)?.output, undefined);
  assert.equal(events.at(-1)?.ended, true);
  assert.equal(pressure.events.filter((e) => e.pressureFlush).length, 80);
  const midnight = inspectStation(pressure, 1).hours[0];
  assert.equal(midnight.parts.length, 80);
  assert.equal(
    midnight.parts.reduce((sum, x) => sum + x, 0),
    1366,
  );
  assert.equal(midnight.trips, 1366);
  const key = (r: { station: number; hour?: number; trips: number }) =>
    `${r.station}:${r.hour}:${r.trips}`;
  assert.deepEqual(
    pressure.hourly.map(key).sort(),
    sorted.hourly.map(key).sort(),
  );
  assert.deepEqual(
    pressure.results
      .map((r) => [String(r.station), String(r.trips)])
      .sort(byStation),
    [...result.rows].sort(byStation),
  );
});

test("the mixed exchange combines pressure fragments per destination and drains once at EOF", () => {
  for (let p = 0; p < 4; p++) {
    const updates = pressure.events.filter(
      (e) => e.node === "hash-count" && e.partition === p,
    );
    const perRound = p === 0 ? 480 : 488;
    assert.equal(updates.length, 21);
    for (const [i, e] of updates.slice(0, -1).entries()) {
      assert.equal(e.ended, false);
      assert.equal(e.bufferedRows, ((i + 1) * perRound) % 1024);
    }
    assert.equal(updates.at(-1)?.ended, true);
    assert.equal(updates.at(-1)?.bufferedRows, 0);
    assert.deepEqual(
      updates.flatMap((e) => (e.output ? [e.output.rows] : [])),
      [...Array(9).fill(1024), p === 0 ? 384 : 544],
    );
    const routed = pressure.events
      .filter((e) => e.node === "hash-count")
      .flatMap(
        (e) =>
          e.routes?.filter((r) => r.to === p).flatMap((r) => r.values) ?? [],
      );
    assert.deepEqual(
      updates.flatMap((e) => e.output?.values ?? []),
      routed,
    );
    const count = pressure.events.filter(
      (e) => e.node === "count" && e.partition === p,
    );
    assert.equal(count.length, 10);
    assert.ok(count.slice(0, -1).every((e) => !e.output && !e.ended));
    assert.equal(count.at(-1)?.ended, true);
  }
});

test("Scan focus can consume the same plan assignments and timeline without a second clock", () => {
  for (const run of [mixed, sorted]) {
    const { plan, schedule } = peakScanPlayback(run);
    assert.deepEqual(plan.partitionSizes, run.data.scanBatches);
    assert.deepEqual(plan.ordering, run.data.ordering);
    for (const [p, lane] of schedule.entries()) {
      assert.deepEqual(
        lane.readAt,
        lane.returns.map((r) => r.at),
      );
      assert.equal(lane.endAt, run.scan[p].length + 1);
      assert.deepEqual(
        lane.returns.map((r) => r.rows),
        run.scan[p].map((b) => b.rows),
      );
      assert.deepEqual(plan.batches[p][0].lineage, {
        batchId: run.scan[p][0].id,
        partition: run.scan[p][0].source,
      });
    }
  }
});

test("both teaching pipelines preserve the pinned operators, modes, keys and answers", () => {
  for (const run of [mixed, sorted]) {
    const path = new URL(
      `../../src/fullPlans/evidence/hourly-peak/${run.layout}.txt`,
      import.meta.url,
    );
    const native = readFileSync(path, "utf8").trimEnd().split("\n").reverse();
    assert.deepEqual(
      run.nodes.map((n) => n.op),
      native.map((line) => line.trim().split(":")[0]),
    );
    for (const [i, node] of run.nodes.entries()) {
      if (node.op === "AggregateExec") {
        assert.ok(native[i].includes(`mode=${node.mode},`));
        assert.equal(
          native[i].includes("group_clustering_mode=Full"),
          node.clustering === "Full",
        );
        assert.ok(native[i].includes(`aggr=[${node.fn.toLowerCase()}(`));
      }
      if (node.op === "RepartitionExec") {
        assert.ok(
          native[i].includes(
            `Hash([${node.keys.map((k, j) => `${k}@${j}`).join(", ")}], 4)`,
          ),
        );
      }
    }
    assert.equal(run.hourly.length, 486);
    assert.equal(
      run.hourly.reduce((sum, r) => sum + r.trips, 0),
      81920,
    );
    assert.deepEqual(
      run.results
        .map((r) => [String(r.station), String(r.trips)])
        .sort(byStation),
      [...result.rows].sort(byStation),
    );
    assert.equal(
      run.results.some((row) => "hour" in row),
      false,
    );
    assert.equal(inspectStation(run, 23).peak, null);
    assert.equal(inspectStation(run, 24).peak, null);
    assert.equal(inspectStation(run, 2).hours[2].trips, null);
  }
  const key = (r: { station: number; hour: number; trips: number }) =>
    `${r.station}:${r.hour}:${r.trips}`;
  assert.deepEqual(mixed.hourly.map(key).sort(), sorted.hourly.map(key).sort());
});

test("scan inputs retain supplied identities, uneven tails, cut equality and local order", () => {
  assert.deepEqual(
    mixed.scan.map((lane) => lane.map((batch) => batch.id)),
    Array.from({ length: 4 }, (_, p) =>
      Array.from({ length: 20 }, (_, i) => `B${20 * p + i + 1}`),
    ),
  );
  assert.deepEqual(
    mixed.scan.map((lane) => lane[0].source),
    [0, 0, 1, 1],
  );
  assert.deepEqual(
    sorted.scan.map((lane) => lane.length),
    [23, 18, 21, 20],
  );
  assert.deepEqual(
    sorted.scan.map((lane) => lane.at(-1)?.rows),
    [877, 148, 2, 1021],
  );
  for (const [p, lane] of sorted.scan.entries()) {
    const groups = lane.flatMap((batch) => batch.values);
    assert.equal(groups[0].station, [1, 3, 9, 16][p]);
    assert.equal(groups.at(-1)?.station, [2, 8, 15, 22][p]);
    for (const batch of lane)
      assert.equal(
        batch.values.reduce((n, row) => n + row.trips, 0),
        batch.rows,
      );
    assert.deepEqual(
      groups,
      [...groups].sort((a, b) => a.station - b.station || a.hour - b.hour),
    );
  }
});

test("ranges close COUNT on the next pair and MAX only on a returned count for the next station", () => {
  const before = peakSnapshot(sorted, 1);
  assert.deepEqual(before.nodes.count[0].open, [
    { station: 1, hour: 0, trips: 1024 },
  ]);
  assert.equal(before.nodes.count[0].outputRows, 0);
  assert.equal(before.nodes.max[0].open.length, 0);
  assert.equal(inspectStation(sorted, 1, 1).hours[0].trips, null);
  assert.deepEqual(inspectStation(sorted, 1, 2).hours[0], {
    trips: 1366,
    parts: [1024, 342],
  });
  assert.equal(inspectStation(sorted, 1, 20).peak, null);
  assert.equal(inspectStation(sorted, 1, 21).peak, 1366);
  assert.equal(peakSnapshot(sorted, 21).nodes.scan[0].ended, false);
  assert.equal(sorted.milestones.firstHour, 1);
  assert.equal(sorted.milestones.firstStation, 3);
  assert.deepEqual(
    [...sorted.milestones.stationReady]
      .filter(([, step]) => step === 3)
      .map(([station]) => station),
    [3, 9, 16],
  );
  assert.equal(sorted.milestones.stationReady.get(1), 21);
  assert.equal(peakSnapshot(sorted, 20).nodes.scan[3].ended, false);
  assert.equal(peakSnapshot(sorted, 21).nodes.scan[3].ended, true);
  assert.equal(sorted.milestones.stationReady.get(22), 21);
  assert.equal(sorted.milestones.stationReady.get(2), 24);
});

test("mixed COUNT merges partial counts before MAX and redistributes by station alone", () => {
  assert.equal(
    peakSnapshot(mixed, 20).nodes["partial-count"][0].open.length,
    486,
  );
  assert.equal(peakSnapshot(mixed, 20).nodes["partial-count"][0].outputRows, 0);
  assert.deepEqual(inspectStation(mixed, 1, 21).hours[0], {
    trips: null,
    parts: [342, 342, 340, 342],
  });
  assert.equal(mixed.milestones.firstHour, 23);
  assert.equal(inspectStation(mixed, 1, 23).hours[0].trips, 1366);
  assert.equal(inspectStation(mixed, 1, 25).peak, null);
  assert.equal(mixed.milestones.firstStation, 26);
  const final = peakSnapshot(mixed, 26);
  const totals = mixed.nodes.map((n) =>
    final.nodes[n.id].reduce((sum, lane) => sum + lane.outputRows, 0),
  );
  assert.deepEqual(totals, [81920, 1944, 1944, 486, 486, 88, 88, 22, 22]);
  for (const id of ["hash-count", "hash-max"] as const) {
    const routes = mixed.events
      .filter((e) => e.node === id)
      .flatMap((e) => e.routes!);
    const destinations = new Set(
      routes
        .filter((r) => r.values.some((v) => v.station === 1))
        .map((r) => r.to),
    );
    assert.equal(destinations.size, id === "hash-count" ? 4 : 1);
    const pair = routes.filter((r) =>
      r.values.some((v) => v.station === 1 && v.hour === 0),
    );
    if (id === "hash-count") {
      assert.equal(pair.length, 4);
      assert.equal(new Set(pair.map((r) => r.to)).size, 1);
    }
  }
});

test("every downstream input consumes a returned batch from the preceding node", () => {
  for (const run of [mixed, sorted, pressure]) {
    const delivered = new Map<string, number>();
    for (const event of run.events) {
      if (event.node !== "scan" && event.input) {
        const from = run.nodes.findIndex((n) => n.id === event.node) - 1;
        assert.equal(delivered.get(event.input.id), from);
        delivered.delete(event.input.id);
      }
      if (event.output && event.node !== "result") {
        assert.ok(!delivered.has(event.output.id));
        delivered.set(
          event.output.id,
          run.nodes.findIndex((n) => n.id === event.node),
        );
      }
    }
    assert.equal(delivered.size, 0);
  }
});

test("one deterministic playhead supports rewind without exposing future work", () => {
  for (const run of [mixed, sorted]) {
    assert.deepEqual(simulateHourlyPeak(run.layout), run);
    const before = peakSnapshot(run, 2);
    const end = peakSnapshot(run, run.milestones.complete);
    assert.ok(
      Object.values(end.nodes)
        .flat()
        .every((lane) => lane.ended),
    );
    assert.deepEqual(peakSnapshot(run, 2), before);
    assert.equal(peakSnapshot(run, 0).rides, 0);
    assert.equal(end.rides, 81920);
    assert.equal(end.hours, 486);
    assert.equal(end.stations, 22);
    assert.throws(() => peakSnapshot(run, -1));
  }
  // @ts-expect-error Reject unknown layouts at the JS boundary too.
  assert.throws(() => simulateHourlyPeak("unknown"), /layout/i);
});
