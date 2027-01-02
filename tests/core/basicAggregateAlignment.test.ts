import assert from "node:assert/strict";
import test from "node:test";
import { createAggregatePipeline } from "../../src/core/aggregatePipeline.ts";
import {
  stationCounts,
  stationHourKey,
} from "../../src/core/stationExamples.ts";
import { aggregateActivity } from "../../src/ui/common/aggregateActivity.ts";

test("a station change explains every closed hour without routing the next station into it", () => {
  const { run } = stationCounts(2, 2);
  const keys = [
    stationHourKey(2, 9),
    stationHourKey(2, 8),
    stationHourKey(1, 9),
    stationHourKey(1, 10),
    stationHourKey(1, 11),
  ];
  for (const [index, key] of keys.entries()) {
    const step = aggregateActivity(run, 6 + ((index + 0.5) * 1.2) / 5, 0)!;
    assert.equal(step.focus, key);
    assert.equal(step.kind, index < 2 ? "update" : "emit");
    if (index < 2) {
      assert.ok(step.inputs.some((row) => row.key === key));
    } else {
      assert.deepEqual(step.inputs, []);
      const output = step.outputs.find((row) => row.key === key)!;
      const previous = step.before.find((group) => group.key === key)!;
      assert.deepEqual(output.lineage, previous.lineage);
      assert.equal(output.kind === "value" && output.value, previous.count);
    }
  }
});

test("ordered Partial and Final distinguish same-key updates from untouched boundary receipts", () => {
  const { partial, final } = createAggregatePipeline({
    scenario: "sorted-preserve",
    partitions: 2,
    rowsPerBatch: 4,
    pressure: false,
    fn: "AVG",
  });
  const update = aggregateActivity(partial, 4.1, 0)!;
  assert.equal(update.focus, "C");
  assert.equal(update.kind, "update");
  assert.equal(update.outputs.find((r) => r.key === "C")?.kind, "state");
  const closed = aggregateActivity(partial, 5, 0)!;
  assert.equal(closed.focus, "B");
  assert.equal(closed.kind, "emit");
  assert.deepEqual(closed.inputs, []);
  const merge = aggregateActivity(final, 23.3, 0)!;
  assert.equal(merge.kind, "merge");
  assert.equal(merge.focus, "G");
  const receipt = aggregateActivity(final, 24, 0)!;
  assert.equal(receipt.kind, "emit");
  assert.equal(receipt.focus, "D");
  assert.deepEqual(receipt.inputs, []);
  assert.deepEqual(receipt.outputs[0].lineage, [
    "P0-D1",
    "P0-D2",
    "P1-D1",
    "P1-D2",
  ]);
  assert.deepEqual(aggregateActivity(final, 23.3, 0), merge);
});
