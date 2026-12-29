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
const byStation = (a: string[], b: string[]) => Number(a[0]) - Number(b[0]);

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
      16384,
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
    [
      ["B1", "B2", "B3", "B4"],
      ["B5", "B6", "B7", "B8"],
      ["B9", "B10", "B11", "B12"],
      ["B13", "B14", "B15", "B16"],
    ],
  );
  assert.deepEqual(
    mixed.scan.map((lane) => lane[0].source),
    [0, 0, 1, 1],
  );
  assert.deepEqual(
    sorted.scan.map((lane) => lane.length),
    [28, 14, 14, 10],
  );
  assert.deepEqual(
    sorted.scan.map((lane) => lane.at(-1)?.rows),
    [109, 184, 183, 36],
  );
  for (const [p, lane] of sorted.scan.entries()) {
    const groups = lane.flatMap((batch) => batch.values);
    assert.equal(groups[0].station, [1, 7, 13, 19][p]);
    assert.equal(groups.at(-1)?.station, [6, 12, 18, 22][p]);
    assert.deepEqual(
      groups,
      [...groups].sort((a, b) => a.station - b.station || a.hour - b.hour),
    );
  }
});

test("ranges close COUNT on the next pair and MAX only on a returned count for the next station", () => {
  const before = peakSnapshot(sorted, 1);
  assert.deepEqual(before.nodes.count[0].open, [
    { station: 1, hour: 0, trips: 256 },
  ]);
  assert.equal(before.nodes.count[0].outputRows, 0);
  assert.equal(before.nodes.max[0].open.length, 0);
  assert.equal(inspectStation(sorted, 1, 1).hours[0].trips, null);
  assert.deepEqual(inspectStation(sorted, 1, 2).hours[0], {
    trips: 274,
    parts: [256, 18],
  });
  assert.equal(inspectStation(sorted, 1, 16).peak, null);
  assert.equal(inspectStation(sorted, 1, 17).peak, 274);
  assert.equal(peakSnapshot(sorted, 17).nodes.scan[0].ended, false);
  assert.equal(sorted.milestones.firstHour, 1);
  assert.equal(sorted.milestones.firstStation, 3);
  assert.deepEqual(
    [...sorted.milestones.stationReady]
      .filter(([, step]) => step === 3)
      .map(([station]) => station),
    [7, 13, 19],
  );
  assert.equal(sorted.milestones.stationReady.get(1), 17);
  assert.equal(peakSnapshot(sorted, 10).nodes.scan[3].ended, false);
  assert.equal(peakSnapshot(sorted, 11).nodes.scan[3].ended, true);
  assert.equal(sorted.milestones.stationReady.get(22), 11);
  assert.equal(sorted.milestones.stationReady.get(6), 29);
});

test("mixed COUNT merges partial counts before MAX and redistributes by station alone", () => {
  assert.equal(
    peakSnapshot(mixed, 4).nodes["partial-count"][0].open.length,
    486,
  );
  assert.equal(peakSnapshot(mixed, 4).nodes["partial-count"][0].outputRows, 0);
  assert.deepEqual(inspectStation(mixed, 1, 5).hours[0], {
    trips: null,
    parts: [70, 68, 68, 68],
  });
  assert.equal(mixed.milestones.firstHour, 7);
  assert.equal(inspectStation(mixed, 1, 7).hours[0].trips, 274);
  assert.equal(inspectStation(mixed, 1, 9).peak, null);
  assert.equal(mixed.milestones.firstStation, 10);
  const final = peakSnapshot(mixed, 10);
  const totals = mixed.nodes.map((n) =>
    final.nodes[n.id].reduce((sum, lane) => sum + lane.outputRows, 0),
  );
  assert.deepEqual(totals, [16384, 1944, 1944, 486, 486, 88, 88, 22, 22]);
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
  for (const run of [mixed, sorted]) {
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
    assert.equal(end.rides, 16384);
    assert.equal(end.hours, 486);
    assert.equal(end.stations, 22);
    assert.throws(() => peakSnapshot(run, -1));
  }
  // @ts-expect-error Reject unknown layouts at the JS boundary too.
  assert.throws(() => simulateHourlyPeak("unknown"), /layout/i);
});
