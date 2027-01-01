import assert from "node:assert/strict";
import test from "node:test";
import { hourlyCountBranch } from "../../src/core/fullPlans/hourlyPeak.ts";
import native from "../../src/fullPlans/evidence/hourly-peak-join/result.json" with { type: "json" };
import {
  prepareMemoryScan,
  scanFrame,
} from "../../src/core/memoryScanFrame.ts";
import { schedulePipeline } from "../../src/core/fullPlans/peakPlayback.ts";
import {
  joinPreview,
  joinPreviewFrame,
  joinRideFocus,
} from "../../src/core/fullPlans/joinPreview.ts";

test("incomplete pull clocks and unsynchronized exchange rounds are not modeled", () => {
  const sorted = hourlyCountBranch("ranges");
  assert.throws(() => schedulePipeline(sorted, [1]), /partition/);
  assert.throws(() => schedulePipeline(sorted, [0, 1, Infinity, 1]), /time/);
  const mixed = hourlyCountBranch("original");
  assert.throws(() => schedulePipeline(mixed, [0, 1, 2, 3]), /synchronized/);
});

test("sorted join: separate station and ride branches converge on matching partitions", () => {
  const run = joinPreview();
  assert.deepEqual(
    run.outline.map(({ node, role, branch }) => [node.id, role, branch]),
    [
      ["result", undefined, undefined],
      ["max", undefined, undefined],
      ["join", undefined, undefined],
      ["stations", "build", "build"],
      ["trips", "probe", "probe"],
      ["count", undefined, "probe"],
      ["scan", undefined, "probe"],
    ],
  );
  const batches = run.transfers;
  const from = (id: string) => batches.filter((b) => b.from === id);
  assert.deepEqual(
    from("stations").map((b) => b.rows),
    [2, 6, 7, 9],
  );
  assert.deepEqual(
    from("stations").map((b) => b.at),
    [1, 1, 1, 1],
  );
  const firstReads = run.ready.map(
    (_, p) => from("scan").find((b) => b.source === p)!.at,
  );
  assert.equal(new Set(firstReads).size, 1);
  assert.ok(firstReads.every((at, p) => at > run.ready[p]));
  assert.equal(
    from("scan").reduce((n, b) => n + b.rows, 0),
    81920,
  );
  assert.equal(from("trips").length, 82);
  assert.equal(from("join").length, 4);
  for (const id of ["count", "trips", "join"]) {
    assert.equal(
      from(id).reduce((n, b) => n + b.rows, 0),
      486,
    );
  }
  assert.equal(new Set(batches.map((b) => b.id)).size, batches.length);
  for (const edge of batches) {
    assert.equal(
      edge.to,
      run.outline.find((o) => o.node.id === edge.from)!.consumer?.id ?? null,
    );
    assert.equal(
      edge.role,
      edge.from === "stations"
        ? "build"
        : edge.from === "trips"
          ? "probe"
          : undefined,
    );
    assert.equal(edge.source, edge.destination);
    assert.ok(edge.at < edge.until);
    assert.ok(joinPreviewFrame(run, edge.at).flights.includes(edge));
    assert.ok(!joinPreviewFrame(run, edge.until).flights.includes(edge));
  }
});

for (const layout of ["original", "ranges"] as const) {
  test(`${layout} MAX accepts only returned join batches after their transfer`, () => {
    const run = joinPreview(undefined, layout);
    const returns = run.transfers.filter((b) => b.from === "join");
    for (const time of [...run.stops, ...returns.map((b) => b.until), 0]) {
      const overview = joinPreviewFrame(run, time);
      const { snapshot, frame } = joinRideFocus(run, time);
      for (const [p, part] of overview.parts.entries()) {
        const outputs = overview.join.outputs[p];
        assert.equal(part.buffered, overview.join.buffered[p].length);
        assert.equal(part.returned, outputs.flatMap((b) => b.rows).length);
        const max = snapshot.nodes.max[p];
        const working = frame.working.find(
          (e) => e.node === "max" && e.partition === p,
        );
        const accepted = max.inputRows + (working?.input?.rows ?? 0);
        const inFlight = overview.flights
          .filter((b) => b.from === "join" && b.source === p)
          .reduce((sum, b) => sum + b.rows, 0);
        assert.equal(accepted + inFlight, part.returned);
        assert.equal(max.outputRows, part.rows.max);
      }
    }
  });

  test(`${layout} follows the supplied branches through the join, MAX and final projection`, () => {
    const run = joinPreview(undefined, layout);
    const mixed = layout === "original";
    assert.deepEqual(
      run.outline.map((e) => e.node.id),
      mixed
        ? [
            "result",
            "max",
            "join",
            "hash-stations",
            "stations",
            "hash-trips",
            "trips",
            "count",
            "hash-count",
            "partial-count",
            "scan",
          ]
        : ["result", "max", "join", "stations", "trips", "count", "scan"],
    );
    assert.deepEqual(
      run.stations.plan.partitionSizes,
      mixed ? [1] : [1, 1, 1, 1],
    );
    assert.equal(run.operator.run.probe.batches.flat().length, mixed ? 4 : 82);
    for (const event of run.rides.events.filter((e) => e.routes?.length))
      assert.ok(run.stops.some((t) => t > event.start && t < event.at));
    const outputs = run.transfers.filter((b) => b.from === "result");
    assert.equal(outputs.length, mixed ? 4 : 8);
    assert.equal(
      new Set(run.transfers.map((b) => b.id)).size,
      run.transfers.length,
    );
    const end = joinPreviewFrame(run, run.duration);
    const actual = end.results.map(({ station, name, trips }) => [
      String(station),
      name,
      String(trips),
    ]);
    assert.deepEqual(actual.sort(), [...native.rows].sort());
    assert.equal(end.results.length, 22);
    assert.deepEqual(end.flights, []);
    assert.equal(end.returned, 486);
    assert.equal(joinPreviewFrame(run, run.firstReturn).results.length, 0);
    assert.equal(
      joinPreviewFrame(run, run.firstStation).results.length > 0,
      true,
    );
    assert.equal(joinPreviewFrame(run, 0).results.length, 0);
    for (const event of run.tail.events) {
      if (!event.input) continue;
      const producer = run.transfers.find((t) => t.id === event.input!.id)!;
      assert.equal(producer.until, event.start);
      assert.ok(event.at > event.start);
      assert.equal(producer.to, event.node);
    }
    const prefix = joinPreviewFrame(
      run,
      run.stops[run.inputProgress.stepAt(75)!],
    );
    assert.equal(prefix.read, 61440);
    assert.equal(prefix.returned, 0);
    assert.equal(prefix.matched > 0, !mixed);
  });
}

test("mixed pressure sends early partial states but only complete counts reach the join", () => {
  const normal = joinPreview(undefined, "original");
  const run = joinPreview(undefined, "original", { pressure: true });
  assert.equal(normal.rides.pressure, false);
  assert.throws(
    () => joinPreview(undefined, "ranges", { pressure: true }),
    /mixed layout/,
  );
  assert.deepEqual(run.rides.scanPlayback, normal.rides.scanPlayback);
  assert.deepEqual(run.ready, normal.ready);
  const flushes = run.rides.events.filter((e) => e.pressureFlush);
  assert.equal(flushes.length, 80);
  assert.ok(
    flushes.every(
      (e) =>
        e.node === "partial-count" && e.output?.rows === 486 && !e.open?.length,
    ),
  );
  const first = run.transfers.find((b) => b.from === "hash-count")!;
  assert.equal(first.rows, 1024);
  const at = (first.at + first.until) / 2;
  const { snapshot } = joinRideFocus(run, at);
  assert.deepEqual(
    snapshot.nodes["hash-count"].map((p) => p.bufferedRows),
    [416, 440, 440, 440],
  );
  const early = joinPreviewFrame(run, at);
  assert.ok(early.read < run.inputProgress.totalRows);
  assert.equal(early.hours, 0);
  assert.equal(early.probeBatches, 0);
  assert.equal(early.returned, 0);
  assert.ok(
    run.firstHour >=
      Math.max(
        ...run.transfers
          .filter((b) => b.from === "hash-count")
          .map((b) => b.until),
      ),
  );
  assert.ok(run.firstMatch > run.firstHour);
  const probeRows = (plan: typeof run) =>
    plan.operator.run.probe.batches.map((batches) =>
      batches
        .flatMap((b) => b.rows.map((row) => JSON.stringify(row.cells)))
        .sort(),
    );
  assert.deepEqual(probeRows(run), probeRows(normal));
  const end = joinPreviewFrame(run, run.duration);
  assert.equal(end.returned, 486);
  assert.deepEqual(
    end.results
      .map(({ station, name, trips }) => [String(station), name, String(trips)])
      .sort(),
    [...native.rows].sort(),
  );
  assert.deepEqual(end.flights, []);
});

test("local build readiness gates pulls, not the slowest build or the first batch", () => {
  const run = joinPreview([8, 0, 1, 2]);
  const first = (p: number) =>
    run.transfers.find((b) => b.from === "scan" && b.source === p)!;
  const build = run.transfers.find(
    (b) => b.from === "stations" && b.source === 0,
  )!;
  assert.ok(first(1).at < build.at);
  assert.ok(first(0).at > run.ready[0]);
  assert.ok(run.ready[0] > build.until);
  const frame = joinPreviewFrame(run, first(1).at);
  assert.equal(frame.parts[0].ready, false);
  assert.equal(frame.parts[1].ready, true);
  assert.throws(() => joinPreview([0, 1]), /partition/);
  assert.throws(() => joinPreview([0, 0, -1, 0]), /time/);
});

test("focused sources, COUNT and projection share staggered plan returns and drain on rewind", () => {
  const run = joinPreview([8, 0, 1, 2]);
  const stations = prepareMemoryScan(run.stations.plan);
  const rides = prepareMemoryScan(run.rides.scanPlayback.plan);
  for (const time of [...run.stops, 0]) {
    const frame = joinPreviewFrame(run, time);
    const detail = joinRideFocus(run, time);
    const stationFrame = scanFrame(stations, run.stations.schedule, time);
    const rideFrame = scanFrame(rides, run.rides.scanPlayback.schedule, time);
    for (const [p, part] of frame.parts.entries()) {
      assert.equal(stationFrame.lanes[p].outputs.length, part.batches.stations);
      assert.equal(rideFrame.lanes[p].outputs.length, part.batches.scan);
      for (const id of ["scan", "count", "trips"] as const) {
        assert.equal(detail.snapshot.nodes[id][p].outputRows, part.rows[id]);
      }
    }
    assert.deepEqual(
      detail.frame.flights.map((e) => e.output!.id).sort(),
      frame.flights
        .filter((e) => e.from !== "stations")
        .map((e) => e.id)
        .sort(),
    );
  }
});

test("the join inspector exposes only ready indexes and completed local lookups", () => {
  const run = joinPreview();
  const indexing = joinPreviewFrame(run, run.build[0].until).parts[0];
  assert.equal(indexing.building, true);
  assert.equal(indexing.ready, false);
  const ready = joinPreviewFrame(run, run.ready[0]).join;
  assert.equal(ready.buildReady[0], true);
  assert.deepEqual(
    ready.build[0][0].rows.map((row) => row.cells),
    [
      { id: 1, name: "Dock 1" },
      { id: 2, name: "Dock 2" },
    ],
  );
  assert.deepEqual(ready.lookups[0], []);
  const first = run.operator.run.probe.batches[0][0];
  const part = joinPreviewFrame(run, first.at);
  assert.deepEqual(part.join.buffered[0][0].cells, {
    id: 1,
    name: "Dock 1",
    trips: 1366,
  });
  assert.deepEqual(part.join.lookups[0][0].matches[0].buildIds, ["S1"]);
  assert.equal(first.rows.length, part.parts[0].matched);
  assert.deepEqual(joinPreviewFrame(run, first.at - 0.01).join.lookups[0], []);
});

test("matches remain buffered until each probe ends; rewind never exposes future transfers", () => {
  const run = joinPreview();
  const first = joinPreviewFrame(run, run.firstMatch);
  assert.ok(first.matched > 0);
  assert.equal(first.probeBatches, 3);
  assert.equal(first.joinBatches, 0);
  assert.equal(first.buffered, first.matched);
  assert.equal(first.returned, 0);
  const tail = joinPreviewFrame(run, run.firstReturn);
  assert.ok(tail.returned > 0 && tail.returned < 486);
  assert.ok(tail.buffered > 0);
  for (const time of run.stops) {
    const frame = joinPreviewFrame(run, time);
    assert.equal(frame.matched, frame.buffered + frame.returned);
    for (const [p, part] of frame.parts.entries()) {
      if (!part.returned) continue;
      const last = run.transfers
        .filter((b) => b.from === "trips" && b.source === p)
        .at(-1)!;
      assert.ok(last.until < time);
      assert.equal(part.buffered, 0);
    }
  }
  const end = joinPreviewFrame(run, run.duration);
  assert.equal(end.probeBatches, 82);
  assert.equal(end.joinBatches, 4);
  assert.equal(end.returned, 486);
  assert.equal(end.buffered, 0);
  assert.deepEqual(end.flights, []);
  assert.deepEqual(joinPreviewFrame(run, run.firstMatch), first);
  assert.equal(joinPreviewFrame(run, 0).matched, 0);
});
