import assert from "node:assert/strict";
import test from "node:test";
import {
  createComparison,
  DEFAULT_INPUT,
  eventCountAt,
} from "../../src/core/source.ts";
import { scanActivity } from "../../src/ui/lessons/source/scanActivity.ts";

test("Scan explanation respects same-time trace prefixes and never changes the trace", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    filterEnabled: true,
  });
  const original = structuredClone(comparison);
  const read = comparison.events.find(
    (e) => e.runId === "p1" && e.kind === "read",
  )!;
  const filter = comparison.events.find(
    (e) => e.runId === "p1" && e.kind === "filter",
  )!;
  assert.equal(
    scanActivity(comparison, "p1", 0, read.sequence - 1, 1),
    undefined,
  );
  const beforeFilter = scanActivity(comparison, "p1", 0, read.sequence, 1)!;
  assert.equal(beforeFilter.read.rows, 300);
  assert.equal(beforeFilter.kept, undefined);
  assert.deepEqual(beforeFilter.outputs, []);
  const afterFilter = scanActivity(comparison, "p1", 0, filter.sequence, 1)!;
  assert.equal(afterFilter.kept, 90);
  assert.equal(afterFilter.removed, 210);
  assert.deepEqual(afterFilter.outputs, []);
  assert.equal(
    scanActivity(comparison, "p1", 0, eventCountAt(comparison, 1.9), 1.9),
    undefined,
  );
  assert.deepEqual(comparison, original);
});

test("Scan explanation includes only returned batches, including a full batch and EOF tail", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 1,
    filterEnabled: true,
    keepPercent: 75,
  });
  const batches = comparison.events.filter(
    (e) => e.runId === "p1" && e.kind === "batch",
  );
  const first = scanActivity(comparison, "p1", 0, batches[0].sequence, 2)!;
  assert.equal(first.read.inputBatchIndex, 2);
  assert.equal(first.kept, 225);
  assert.deepEqual(
    first.outputs.map((e) => e.rows),
    [300],
  );
  const all = scanActivity(
    comparison,
    "p1",
    0,
    eventCountAt(comparison, 2.2),
    2.2,
  )!;
  assert.deepEqual(
    all.outputs.map((e) => e.rows),
    [300, 150],
  );
  assert.ok(all.fileEnded);
  assert.equal(all.read.fileId, 1);
});

test("Scan explanation distinguishes zero survivors and unfiltered input", () => {
  for (const filterEnabled of [false, true]) {
    const comparison = createComparison({
      ...DEFAULT_INPUT,
      fileCount: 1,
      filterEnabled,
      keepPercent: 0,
    });
    const activity = scanActivity(
      comparison,
      "p1",
      0,
      eventCountAt(comparison, 2.2),
      2.2,
    )!;
    assert.equal(activity.kept, filterEnabled ? 0 : 300);
    assert.equal(activity.removed, filterEnabled ? 300 : 0);
    assert.deepEqual(
      activity.outputs.map((e) => e.rows),
      filterEnabled ? [] : [300],
    );
    assert.ok(activity.fileEnded);
  }
});
