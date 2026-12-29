import assert from "node:assert/strict";
import test from "node:test";
import {
  AggregateMachine,
  createAggregateComparison,
  aggregateLessonFixture,
  DEFAULT_AGGREGATE,
} from "../../src/core/aggregate.ts";
import { createAggregatePipeline } from "../../src/core/aggregatePipeline.ts";
import { aggregateActivity } from "../../src/ui/common/aggregateActivity.ts";

test("aggregate explanation uses arrived batch states without changing the trace", () => {
  const run = createAggregateComparison(
    DEFAULT_AGGREGATE,
    aggregateLessonFixture(DEFAULT_AGGREGATE),
  ).runs[0];
  const original = structuredClone(run);
  assert.equal(aggregateActivity(run, 1.9, 0), undefined);
  const update = aggregateActivity(run, 4.1, 0)!;
  assert.equal(update.kind, "update");
  assert.deepEqual(
    update.before.find((g) => g.key === "A"),
    { key: "A", sum: 40, count: 2, lineage: ["R1", "R3"] },
  );
  assert.equal(update.after.find((g) => g.key === "A")?.sum, 100);
  assert.deepEqual(
    update.inputs
      .filter((r) => r.key === "A")
      .map((r) => r.kind === "raw" && r.value),
    [50, 10],
  );
  assert.equal(aggregateActivity(run, 5.3, 0), undefined);
  assert.deepEqual(run, original);
});

test("sorted explanation retains completed state at key changes and EOF", () => {
  const config = { ...DEFAULT_AGGREGATE, fn: "AVG" as const };
  const run = createAggregateComparison(
    config,
    aggregateLessonFixture(config),
  ).runs.find((r) => r.order === "sorted")!;
  const boundary = aggregateActivity(run, 8.1, 0)!;
  assert.equal(boundary.reason, "boundary");
  assert.equal(boundary.before.find((g) => g.key === "A")?.sum, 300);
  assert.equal(boundary.after.find((g) => g.key === "A")?.sum, 310);
  assert.equal(boundary.after.find((g) => g.key === "A")?.count, 13);
  assert.equal(boundary.outputs[0].kind, "value");
  const end = aggregateActivity(run, 16.1, 0)!;
  assert.equal(end.kind, "emit");
  assert.equal(end.reason, "eof");
  assert.equal(end.after[0].key, "C");
  assert.equal(end.after[0].sum, 36);
  assert.equal(end.after[0].count, 6);
});

test("Partial explanation distinguishes emitted states from final values", () => {
  const run = createAggregatePipeline({
    partitions: 2,
    fn: "AVG",
    rowsPerBatch: 4,
    pressure: true,
  }).partial;
  const emission = aggregateActivity(run, 2.9, 0)!;
  assert.equal(emission.kind, "emit");
  assert.equal(emission.reason, "pressure");
  assert.deepEqual(
    emission.after.map((g) => [g.key, g.sum, g.count]),
    [
      ["A", 10, 1],
      ["B", 13, 1],
      ["C", 16, 1],
      ["D", 19, 1],
    ],
  );
  assert.ok(emission.outputs.every((r) => r.kind === "state"));
});

test("Final explanation merges sum/count and retains the weighted final calculation", () => {
  const config = {
    ...DEFAULT_AGGREGATE,
    mode: "final" as const,
    fn: "AVG" as const,
  };
  const machine = new AggregateMachine(config, "unordered", [
    [
      {
        id: "S1",
        key: "A",
        kind: "state",
        fn: "AVG",
        sum: 10,
        count: 1,
        lineage: ["R1"],
      },
      {
        id: "S2",
        key: "A",
        kind: "state",
        fn: "AVG",
        sum: 90,
        count: 3,
        lineage: ["R2", "R3", "R4"],
      },
    ],
  ]);
  machine.start();
  machine.advanceTo(Infinity);
  const run = {
    config,
    order: machine.order,
    inputs: machine.inputs,
    events: machine.events,
    duration: 4,
  };
  const merge = aggregateActivity(run, 2.1, 0)!;
  assert.equal(merge.kind, "merge");
  assert.equal(merge.after[0].sum, 100);
  assert.equal(merge.after[0].count, 4);
  const end = aggregateActivity(run, 4.1, 0)!;
  assert.equal(end.outputs[0].kind, "value");
  assert.equal(end.outputs[0].kind === "value" && end.outputs[0].value, 25);
});
