import test from "node:test";
import assert from "node:assert/strict";
import {
  createAggregateComparison,
  DEFAULT_AGGREGATE,
} from "../../src/core/aggregate.ts";
import { aggregateMilestones } from "../../src/core/aggregateMilestones.ts";
import { createAggregatePipeline } from "../../src/core/aggregatePipeline.ts";
import { stationCounts } from "../../src/core/stationExamples.ts";

test("comparison uses the earliest visible group and boundary, including station changes", () => {
  const unordered = stationCounts(2, 2, "unordered").run;
  const partial = stationCounts(2, 2, "partially-clustered").run;
  const sorted = stationCounts(2, 2, "sorted").run;
  assert.deepEqual(aggregateMilestones([unordered, partial, sorted]), [
    { id: "first-group", label: "First group", at: 2 },
    { id: "first-completed-group", label: "First completed group", at: 2 },
    { id: "first-output", label: "First output", at: 2 },
    { id: "first-station-change", label: "First station change", at: 6 },
    { id: "first-unordered-output", label: "First unordered output", at: 10 },
  ]);
  assert.deepEqual(aggregateMilestones([partial]), [
    { id: "first-group", label: "First group", at: 2 },
    { id: "first-completed-group", label: "First completed group", at: 6 },
    { id: "first-output", label: "First output", at: 6 },
  ]);
  assert.deepEqual(aggregateMilestones([unordered]), [
    { id: "first-group", label: "First group", at: 2 },
    { id: "first-output", label: "First output", at: 10 },
  ]);
});

test("empty input and a lone group have no premature completion milestone", () => {
  const empty = createAggregateComparison(DEFAULT_AGGREGATE, [[]]);
  assert.deepEqual(aggregateMilestones(empty.runs), []);
  const single = createAggregateComparison(DEFAULT_AGGREGATE, [
    [{ id: "a", key: "A", kind: "raw", value: 1, lineage: ["a"] }],
  ]);
  assert.deepEqual(aggregateMilestones([single.runs[1]]), [
    { id: "first-group", label: "First group", at: 2 },
    { id: "first-output", label: "First output", at: 4 },
  ]);
});

test("pressure flush is a Partial emission, not pressure detection or a completed result", () => {
  const pipeline = createAggregatePipeline({
    ...DEFAULT_AGGREGATE,
    partitions: 2,
    pressure: true,
  });
  assert.deepEqual(aggregateMilestones(pipeline), [
    { id: "first-group", label: "First group", at: 2 },
    { id: "first-pressure-flush", label: "First pressure flush", at: 2.8 },
    { id: "first-merge", label: "First merge", at: 8 },
    { id: "first-output", label: "First output", at: 22 },
  ]);
});

test("only order-preserving exchange lets Final complete a group at a boundary", () => {
  for (const scenario of [
    "unordered",
    "sorted-hash",
    "sorted-preserve",
  ] as const) {
    const pipeline = createAggregatePipeline({
      ...DEFAULT_AGGREGATE,
      partitions: 3,
      rowsPerBatch: 1,
      pressure: scenario !== "unordered",
      scenario,
    });
    const partial = pipeline.partial.events;
    const final = pipeline.final.events;
    const result = final.find((e) => e.kind === "output")!;
    const ordered = scenario === "sorted-preserve";
    assert.equal(result.reason, ordered ? "boundary" : "eof");
    assert.deepEqual(
      aggregateMilestones(pipeline).map(({ id, at }) => [id, at]),
      [
        ["first-group", partial.find((e) => e.kind === "groups")!.at],
        ["first-partial-output", partial.find((e) => e.kind === "output")!.at],
        ["first-merge", final.find((e) => e.kind === "input")!.at],
        ...(ordered ? [["first-completed-group", result.at]] : []),
        ["first-output", result.at],
      ],
    );
  }
});
