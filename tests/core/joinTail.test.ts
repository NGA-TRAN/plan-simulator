import assert from "node:assert/strict";
import test from "node:test";
import { hourlyCountBranch } from "../../src/core/fullPlans/hourlyPeak.ts";
import { joinTail } from "../../src/core/fullPlans/joinTail.ts";
import { peakFrame, transfer } from "../../src/core/fullPlans/peakPlayback.ts";
import { prepareHashJoin } from "../../src/core/hashJoinPlan.ts";
import expected from "../../src/fullPlans/evidence/hourly-peak-join/result.json" with { type: "json" };

// Only the returned join batches matter here. Supply the 486 post-COUNT rows
// in one probe per lane, with staggered local ends, not a native poll trace.
function joined(layout: "original" | "ranges") {
  const { events, batchSize, data } = hourlyCountBranch(layout);
  const hours = events.flatMap((e) =>
    e.node === "trips" ? (e.output?.values ?? []) : [],
  );
  const endAt = [12, 3, 6, 9];
  const lane = (id: number) =>
    layout === "ranges"
      ? data.cuts!.filter((cut) => cut <= id).length
      : id % endAt.length;
  const stations = Array.from({ length: 24 }, (_, i) => i + 1);
  const { run } = prepareHashJoin(
    {
      partitions: endAt.length,
      mode: "partitioned",
      type: "inner",
      nullsEqual: false,
      keyType: "int32",
      build: { key: "id", columns: ["id", "name"] },
      probe: { key: "station_id", columns: ["station_id", "trips"] },
      projection: [0, 1, 3],
    },
    {
      outputBatchSize: batchSize,
      build: {
        endAt: endAt.map(() => 1),
        batches: endAt.map((_, p) => [
          {
            id: `build:${p}`,
            at: 1,
            rows: stations
              .filter((id) => lane(id) === p)
              .map((id) => ({
                id: `S${id}`,
                cells: { id, name: `Dock ${id}` },
              })),
          },
        ]),
      },
      probe: {
        endAt,
        batches: endAt.map((_, p) => [
          {
            id: `probe:${p}`,
            at: 2,
            rows: hours
              .filter(({ station }) => lane(station) === p)
              .map(({ station, trips }, i) => ({
                id: `R${p}:${i}`,
                cells: { station_id: station, trips },
              })),
          },
        ]),
      },
    },
  );
  return { outputs: run!.parts.map((part) => part.outputs), batchSize };
}

for (const layout of ["ranges", "original"] as const) {
  test(`${layout}: MAX consumes returned join batches once, then projects named peaks`, () => {
    const { outputs, batchSize } = joined(layout);
    const { events, results } = joinTail(layout, outputs, batchSize);
    const sorted = layout === "ranges";
    const root = events.filter((e) => e.node === "result" && e.output);
    assert.equal(root.length, sorted ? 8 : 4);
    assert.equal(results.length, 22);
    assert.deepEqual(
      results,
      root.flatMap((e) => e.output!.values),
    );
    assert.deepEqual(
      [...results].sort((a, b) => a.station - b.station),
      expected.rows.map(([id, name, trips]) => ({
        station: Number(id),
        name,
        trips: Number(trips),
      })),
    );
    assert.equal(
      events.reduce(
        (n, e) => n + (e.node === "max" ? (e.input?.rows ?? 0) : 0),
        0,
      ),
      486,
    );
    assert.ok(events.every((e, i) => !i || e.at >= events[i - 1].at));
    assert.ok(
      events.every(
        (e) => e.step === 0 && e.start < e.at && e.until === e.at + transfer,
      ),
    );
    assert.ok(root[0].at < outputs[0][0].at);
    for (const [p, [joined]] of outputs.entries()) {
      const lane = events.filter((e) => e.partition === p);
      const max = lane.filter((e) => e.node === "max");
      const projected = lane.filter((e) => e.node === "result");
      assert.equal(max.length, 2);
      const [update, eof] = max;
      assert.equal(update.start, joined.at + transfer);
      assert.deepEqual(update.input, {
        id: joined.id,
        rows: joined.rows.length,
        values: joined.rows.map(({ cells }) => ({
          station: cells.id,
          name: cells.name,
          trips: cells.trips,
        })),
      });
      assert.equal(update.ended, false);
      assert.equal(!!update.output, sorted);
      assert.equal(update.sequence, sorted ? 1 : 0);
      assert.ok(eof.start >= update.at);
      assert.equal(eof.input, undefined);
      assert.equal(eof.ended, true);
      assert.deepEqual(eof.open, []);
      assert.deepEqual(update.open, eof.output!.values);
      const ids = new Set(joined.rows.map((r) => r.cells.id));
      assert.equal(eof.output!.rows, sorted ? 1 : ids.size);
      assert.equal(projected.length, sorted ? 2 : 1);
      for (const [i, projection] of projected.entries()) {
        const producer = max.filter((e) => e.output)[i];
        assert.equal(projection.input, producer.output);
        assert.equal(projection.start, producer.until);
        assert.equal(projection.sequence, i + 1);
        assert.equal(projection.ended, producer.ended);
        assert.deepEqual(projection.output!.values, producer.output!.values);
        assert.notEqual(projection.output!.id, producer.output!.id);
      }
    }
    const plan = { events, times: [0] };
    const first = events[0];
    assert.deepEqual(peakFrame(plan, first.start).working, [first]);
    assert.deepEqual(peakFrame(plan, first.start - 0.01).working, []);
    assert.deepEqual(peakFrame(plan, events.at(-1)!.until).flights, []);
  });
}

test("Partial([0]) keeps all names in the last id run open until EOF", () => {
  const { outputs, batchSize } = joined("ranges");
  const keys = [
    [1, "North", 5],
    [2, "East", 4],
    [2, "West", 7],
    [2, "East", 9],
  ] as const;
  const rows = keys.map(([id, name, trips], i) => ({
    id: `row:${i}`,
    cells: { id, name, trips },
  }));
  outputs[0] = [{ id: "custom", at: 1, rows }];
  const { events } = joinTail("ranges", outputs, batchSize);
  const [update, eof] = events.filter(
    (e) => e.partition === 0 && e.node === "max",
  );
  assert.deepEqual(update.output!.values, [
    { station: 1, name: "North", trips: 5 },
  ]);
  assert.deepEqual(update.open, [
    { station: 2, name: "East", trips: 9 },
    { station: 2, name: "West", trips: 7 },
  ]);
  assert.deepEqual(eof.output!.values, update.open);
  outputs[0] = [{ id: "invalid", at: 1, rows: [rows[1], rows[0], rows[2]] }];
  assert.throws(() => joinTail("ranges", outputs, batchSize), /contiguous/);
  assert.doesNotThrow(() => joinTail("original", outputs, batchSize));
});

test("a missing join return cannot provide the local EOF clock", () => {
  const { outputs, batchSize } = joined("original");
  outputs[0] = [];
  assert.throws(() => joinTail("original", outputs, batchSize), /join batch/);
});
