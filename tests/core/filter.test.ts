import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFilterRun,
  DEFAULT_FILTER,
  filterResult,
} from "../../src/core/filter.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

test("FilterExec explains SQL truth without turning UNKNOWN into false", () => {
  assert.deepEqual(
    [10, 20, null].map((v) => filterResult(v, DEFAULT_FILTER)),
    ["FALSE", "TRUE", "UNKNOWN"],
  );
  assert.equal(
    filterResult(20, { ...DEFAULT_FILTER, comparison: ">" }),
    "FALSE",
  );
  assert.equal(
    filterResult(null, { ...DEFAULT_FILTER, comparison: "IS NULL" }),
    "TRUE",
  );
  assert.throws(
    () => buildFilterRun(runDataFusion, { ...DEFAULT_FILTER, threshold: NaN }),
    /threshold/,
  );
  assert.throws(
    () => buildFilterRun(runDataFusion, { ...DEFAULT_FILTER, partitions: 3 }),
    /partitions/,
  );
});

test("DataFusion 56 returns only matches, in their original partition, flushing the tail at EOF", () => {
  const run = buildFilterRun(runDataFusion, DEFAULT_FILTER);
  assert.equal(run.version, "56.0.0");
  const at = (time: number) => lessonSnapshot(run, time);
  assert.deepEqual(
    at(0).lanes.map((l) => l.read),
    [0, 0],
  );
  assert.deepEqual(at(2).lanes[0].decisions, [["FALSE", "TRUE", "UNKNOWN"]]);
  assert.equal(at(2).lanes[0].output.length, 0);
  const final = at(run.time);
  assert.equal(final.status, "complete");
  assert.deepEqual(
    final.lanes.map((l) => l.output.map((batch) => batch.map((r) => r.id))),
    [[[2]], [[7, 8, 9], [11]]],
  );
  assert.deepEqual(final.lanes[0].decisions[1], ["FALSE", "UNKNOWN", "FALSE"]);
  assert.equal(at(7).lanes[0].inputEnded, true);
  assert.equal(at(7).lanes[0].output.length, 0);
  assert.ok(final.lanes.every((l) => l.ended));
  assert.deepEqual(at(0), run.initial);
});

test("Filter models held rows separately from ready and recorded returns", () => {
  const run = buildFilterRun(runDataFusion, DEFAULT_FILTER);
  const at = (time: number) => lessonSnapshot(run, time).lanes;
  const ids = (rows: { id: number }[]) => rows.map((r) => r.id);
  assert.deepEqual(
    at(2).map((l) => ids(l.buffered)),
    [[2], []],
  );
  assert.deepEqual(
    at(2).map((l) => ids(l.ready.flat())),
    [[], [7, 8, 9]],
  );
  assert.deepEqual(ids(at(5)[0].buffered), [2]);
  assert.deepEqual(ids(at(7)[0].ready.flat()), [2]);
  assert.deepEqual(at(7)[0].buffered, []);
  assert.deepEqual(at(7)[0].output, []);
  assert.deepEqual(ids(at(8)[0].output.flat()), [2]);

  const single = buildFilterRun(runDataFusion, {
    ...DEFAULT_FILTER,
    partitions: 1,
  });
  const split = lessonSnapshot(single, 8).lanes[0];
  assert.deepEqual(ids(split.ready.flat()), [2, 7, 8]);
  assert.deepEqual(ids(split.buffered), [9]);
  assert.deepEqual(split.output, []);
  assert.deepEqual(ids(lessonSnapshot(single, 10).lanes[0].buffered), [9]);
  assert.deepEqual(ids(lessonSnapshot(single, 5).lanes[0].buffered), [2]);
});

test("a changed plan, wrong returned value or missing EOF cannot become a plausible simulation", () => {
  const run = (mutate: (trace: ReturnType<typeof runDataFusion>) => void) =>
    buildFilterRun((sql, options) => {
      const trace = runDataFusion(sql, options);
      mutate(trace);
      return trace;
    }, DEFAULT_FILTER);
  assert.throws(
    () =>
      run((trace) => {
        trace.nodes[0].name = "UnknownExec";
      }),
    /DataSourceExec/,
  );
  assert.throws(
    () =>
      run((trace) => {
        const filter = trace.nodes.find((n) => n.name === "FilterExec")!;
        for (const event of trace.events)
          if (
            event.event === "poll" &&
            event.node === filter.node &&
            event.rows?.length
          )
            event.rows[0].amount = "999";
      }),
    /Unexpected FilterExec batch/,
  );
  assert.throws(
    () =>
      run((trace) => {
        trace.events = trace.events.filter(
          (e) => e.event !== "poll" || e.result !== "end",
        );
      }),
    /Incomplete/,
  );
});

test("a single partition can combine matches across input batches, including a fully rejected batch", () => {
  const run = buildFilterRun(runDataFusion, {
    ...DEFAULT_FILTER,
    partitions: 1,
  });
  const lane = lessonSnapshot(run, run.time).lanes[0];
  assert.deepEqual(
    lane.output.map((batch) => batch.map((r) => r.id)),
    [
      [2, 7, 8],
      [9, 11],
    ],
  );
  assert.equal(lane.read, 4);
});

test("empty output, duplicates and NULL-only selection across both layouts", () => {
  for (const partitions of [1, 2]) {
    for (const [comparison, threshold, ids] of [
      [">=", 60, []],
      ["=", 20, [2, 8]],
      ["IS NULL", 20, [3, 5, 10]],
      ["<", 20, [1, 4, 6, 12]],
      [">", 20, [7, 9, 11]],
    ] as const) {
      const run = buildFilterRun(runDataFusion, {
        partitions,
        comparison,
        threshold,
      });
      const lanes = lessonSnapshot(run, run.time).lanes;
      assert.deepEqual(
        lanes.flatMap((l) => l.output.flat().map((r) => r.id)),
        ids,
      );
      assert.ok(lanes.every((l) => l.output.every((b) => b.length > 0)));
    }
  }
});
