import assert from "node:assert/strict";
import test from "node:test";
import {
  inspectStation,
  peakSnapshot,
  simulateHourlyPeak,
} from "../../src/core/fullPlans/hourlyPeak.ts";
import { inputProgress } from "../../src/core/fullPlans/inputProgress.ts";
import {
  peakPlayback,
  peakFrame,
} from "../../src/core/fullPlans/peakPlayback.ts";
import { transferPositions } from "../../src/presentation/batchFlow.ts";

test("input thresholds round up, include tied partitions and skip EOF", () => {
  const progress = inputProgress([
    { step: 1, output: { rows: 4 } },
    { step: 3, output: { rows: 2 } },
    { step: 3, output: { rows: 1 } },
    { step: 4 },
    { step: 6, output: { rows: 2 } },
    { step: 7 },
  ]);
  assert.equal(progress.totalRows, 9);
  assert.equal(progress.stepAt(25), 1);
  assert.equal(progress.stepAt(50), 3);
  assert.equal(progress.stepAt(75), 3);
  assert.equal(progress.stepAt(100), 6);
  assert.equal(inputProgress([{ step: 1 }]).stepAt(100), undefined);
});

test("equal input progress counts rows across different batch sizes and short tails", () => {
  for (const size of [256, 1024]) {
    const batches = 1024 / size;
    const progress = inputProgress(
      Array.from({ length: batches + 1 }, (_, i) => ({
        step: i + 1,
        output: { rows: i === batches ? 2 : size },
      })),
    );
    assert.equal(progress.totalRows, 1026);
    assert.equal(progress.stepAt(75), batches);
    assert.equal(progress.stepAt(100), batches + 1);
  }
});

test("the 75% walkthrough compares the same number of rides, not the same step", () => {
  const mixed = peakPlayback(simulateHourlyPeak("original"));
  const sorted = peakPlayback(simulateHourlyPeak("ranges"));
  const left = peakSnapshot(mixed, mixed.inputProgress.stepAt(75)!);
  const right = peakSnapshot(sorted, sorted.inputProgress.stepAt(75)!);
  assert.equal(left.rides, 61440);
  assert.equal(right.rides, left.rides);
  assert.deepEqual([left.hours, left.stations], [0, 0]);
  assert.ok(left.nodes["partial-count"].every((p) => p.open.length === 486));
  assert.deepEqual([right.hours, right.stations], [289, 3]);
  assert.ok(right.nodes.count.every((p) => p.open.length === 1));
});

test("short final batches use actual ride counts and the same scan clock in focus and overview", () => {
  const plan = peakPlayback(simulateHourlyPeak("ranges"));
  for (const [p, rows] of [877, 148, 2, 1021].entries()) {
    const schedule = plan.scanPlayback.schedule[p];
    const tail = schedule.returns.at(-1)!;
    const scan = plan.events.find(
      (e) => e.node === "scan" && e.output?.id === tail.id,
    )!;
    assert.equal(tail.rows, rows);
    assert.equal(tail.at, scan.at);
    assert.equal(
      schedule.endAt,
      plan.events.find(
        (e) => e.node === "scan" && e.partition === p && e.ended,
      )!.at,
    );
    assert.ok(tail.at - schedule.returns.at(-2)!.at < 1);
    const before = peakSnapshot(plan, scan.step - 1).nodes.scan[p];
    const after = peakSnapshot(plan, scan.step).nodes.scan[p];
    assert.equal(after.outputRows - before.outputRows, rows);
    assert.equal(after.outputRows, [23405, 17556, 20482, 20477][p]);
  }
  assert.equal(peakSnapshot(plan, plan.milestones.complete).rides, 81920);
});

for (const [layout, pressure] of [
  ["ranges", false],
  ["original", false],
  ["original", true],
] as const) {
  const scenario = `${layout}${pressure ? " under pressure" : ""}`;
  test(`${scenario}: input jumps stop at the first complete scan prefix, including uneven tails`, () => {
    const plan = peakPlayback(simulateHourlyPeak(layout, { pressure }));
    const progress = plan.inputProgress;
    assert.equal(progress.totalRows, 81_920);
    for (const percent of [25, 50, 75, 100]) {
      const target: number = (progress.totalRows * percent) / 100;
      const step = progress.stepAt(percent);
      assert.ok(step !== undefined);
      assert.equal(peakFrame(plan, plan.stops[step]).step, step);
      assert.ok(peakSnapshot(plan, step - 1).rides < target);
      const { rides, stations } = peakSnapshot(plan, step);
      assert.equal(rides, target);
      if (percent === 100) {
        assert.ok(step < plan.milestones.complete);
        assert.ok(stations < plan.results.length);
      }
    }
  });

  test(`${scenario}: every input crosses one edge before work, then output leaves the plan`, () => {
    const model = simulateHourlyPeak(layout, { pressure });
    const plan = peakPlayback(model);
    const output = new Map(
      plan.events.filter((e) => e.output).map((e) => [e.output!, e]),
    );
    const previous = new Map<string, number>();
    for (const event of plan.events) {
      const stream = `${event.node}:${event.partition}`;
      assert.ok(
        event.start >= (previous.get(stream) ?? 0),
        `overlapping work on ${stream}`,
      );
      previous.set(stream, event.at);
      if (!event.input) continue;
      const upstream = output.get(event.input)!;
      assert.ok(upstream.at < upstream.until);
      assert.equal(event.start, upstream.until);
      assert.ok(event.at > event.start);
      const mid = (upstream.at + event.start) / 2;
      assert.ok(peakFrame(plan, mid).flights.includes(upstream));
      assert.ok(!peakFrame(plan, event.start).flights.includes(upstream));
      const work = peakFrame(plan, (event.start + event.at) / 2);
      assert.ok(work.working.includes(event));
      assert.ok(!work.flights.includes(event));
      assert.ok(work.step < event.step);
    }
    const final = peakFrame(plan, plan.duration);
    assert.deepEqual(final.flights, []);
    assert.deepEqual(final.working, []);
    assert.equal(final.step, plan.milestones.complete);
    assert.equal(peakSnapshot(plan, final.step).stations, 22);
    assert.deepEqual(plan.results, model.results);
    for (const [i, time] of plan.stops.entries())
      assert.equal(peakFrame(plan, time).step, i);
  });
}

test("pressure leaves inspectable build, clear, buffer and final drain checkpoints", () => {
  const run = peakPlayback(simulateHourlyPeak("original", { pressure: true }));
  const p0 = run.events.filter((e) => e.partition === 0);
  const first = p0.find((e) => e.pressureFlush)!;
  const build = peakSnapshot(run, first.step - 1);
  assert.equal(build.nodes["partial-count"][0].open.length, 486);
  assert.equal(build.nodes["partial-count"][0].outputRows, 0);
  const cleared = peakSnapshot(run, first.step);
  assert.equal(cleared.nodes.scan[0].ended, false);
  assert.equal(cleared.nodes["partial-count"][0].open.length, 0);
  const routing = p0.filter((e) => e.node === "hash-count");
  assert.equal(routing.length, 21);
  for (const e of routing) {
    const state = peakSnapshot(run, e.step).nodes[e.node][0];
    assert.equal(state.bufferedRows, e.bufferedRows);
    assert.equal(state.ended, e.ended);
  }
  assert.equal(
    routing.at(-1)!.start,
    p0.find((e) => e.node === "partial-count" && e.ended)!.until,
  );
  assert.deepEqual(peakSnapshot(run, first.step - 1), build);
});

test("the sorted pipeline overlaps distinct batches without projecting a future count", () => {
  const plan = peakPlayback(simulateHourlyPeak("ranges"));
  const p0 = plan.events.filter((e) => e.partition === 0);
  const first = p0.find((e) => e.node === "count")!;
  const count = p0.find((e) => e.node === "count" && e.output)!;
  const projection = p0.find((e) => e.node === "trips")!;
  assert.equal(first.output, undefined);
  assert.equal(first.open![0].trips, 1024);
  assert.equal(inspectStation(plan, 1, first.step).hours[0].trips, null);
  assert.equal(inspectStation(plan, 1, count.step).hours[0].trips, 1366);
  assert.ok(projection.at > count.until);
  assert.ok(
    peakFrame(plan, projection.at + 0.1).flights.some(
      (e) => e.node === "count" && e.partition === 0 && e !== count,
    ),
  );
});

test("the next scan return does not stop or restart the preceding batch", () => {
  const plan = peakPlayback(simulateHourlyPeak("ranges"));
  const stream = plan.events.filter(
    (e) => e.node === "scan" && e.partition === 0 && e.output,
  );
  const [first, second] = stream;
  const positions = (time: number) =>
    transferPositions(stream, time, plan.transfer, 0, 96, () => 22, false);
  const before = positions(second.at - 0.125);
  const both = positions(second.at);
  const after = positions(second.at + 0.125);
  assert.equal(both.length, 2);
  assert.equal(both[0].batch, first);
  assert.ok(before[0].y > both[0].y);
  assert.ok(Math.abs(before[0].y + after[0].y - 2 * both[0].y) < 1e-9);
  assert.equal(positions(first.until)[0].batch, second);
  assert.deepEqual(positions(second.at), both);
});
