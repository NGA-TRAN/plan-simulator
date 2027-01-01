import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MEMORY_SCAN,
  memoryScan,
  scanLesson,
} from "../../src/core/memoryScan.ts";
import type { OperatorMilestone } from "../../src/core/operatorMilestones.ts";
import {
  createPartitionedScan,
  DEFAULT_PARTITIONED_SCAN,
} from "../../src/core/partitionedScan.ts";
import {
  fileScanMilestones,
  memoryScanMilestones,
} from "../../src/core/scanMilestones.ts";
import { createComparison, DEFAULT_INPUT } from "../../src/core/source.ts";

function stops(milestones: OperatorMilestone[]) {
  for (const field of ["id", "label"] as const)
    assert.equal(
      new Set(milestones.map((m) => m[field])).size,
      milestones.length,
    );
  assert.ok(milestones.every(({ label }) => label.length <= 21));
  return milestones.map(({ label, at }) => [label, at]);
}

test("Parallel scans finish on each run's last stream, not the animation tail", () => {
  const comparison = createComparison(DEFAULT_INPUT);
  assert.deepEqual(stops(fileScanMilestones(comparison)), [
    ["First output", 1],
    ["First file ends", 2],
    ["4-stream scan ends", 20],
    ["2-stream scan ends", 40],
    ["All scans ended", 80],
  ]);
  const shifted = comparison.events.map((e) => ({ ...e, at: e.at + 0.25 }));
  assert.deepEqual(
    fileScanMilestones({ ...comparison, events: shifted }),
    fileScanMilestones(comparison).map((m) => ({ ...m, at: m.at + 0.25 })),
  );
  const uneven = createComparison({ ...DEFAULT_INPUT, thirdTarget: 6 });
  assert.deepEqual(stops(fileScanMilestones(uneven))[2], [
    "6-stream scan ends",
    14,
  ]);
});

test("Reader filtering can delay or eliminate output; targets are not stream counts", () => {
  const input = {
    ...DEFAULT_INPUT,
    fileCount: 2,
    thirdTarget: 16,
    filterEnabled: true,
  };
  assert.deepEqual(stops(fileScanMilestones(createComparison(input))), [
    ["First filter check", 1],
    ["First output", 2],
    ["First file ends", 2],
    ["2-stream scan ends", 2],
    ["All scans ended", 4],
  ]);
  assert.deepEqual(
    stops(
      fileScanMilestones(
        createComparison({ ...input, fileCount: 1, keepPercent: 0 }),
      ),
    ),
    [
      ["First filter check", 1],
      ["First file ends", 2],
      ["All scans ended", 2],
    ],
  );
});

test("Partitioned scans compare actual file reads, including reversed and equal orders", () => {
  const { comparison } = createPartitionedScan(DEFAULT_PARTITIONED_SCAN);
  assert.deepEqual(stops(fileScanMilestones(comparison)), [
    ["First output", 1],
    ["First file ends", 2],
    ["File reads differ", 3],
    ["All scans ended", 12],
  ]);
  const filtered = (filesPerPartition: number) =>
    createPartitionedScan({
      ...DEFAULT_PARTITIONED_SCAN,
      partitioning: "hash",
      partitions: 4,
      filesPerPartition,
      batchesPerFile: 1,
      filterEnabled: true,
      keepPercent: 1, // 1% of 50 rounds down to zero in each file.
    }).comparison;
  assert.deepEqual(stops(fileScanMilestones(filtered(2))), [
    ["First filter check", 1],
    ["First file ends", 1],
    ["File reads differ", 1],
    ["All scans ended", 2],
  ]);
  assert.deepEqual(stops(fileScanMilestones(filtered(1))), [
    ["First filter check", 1],
    ["First file ends", 1],
    ["All scans ended", 1],
  ]);
});

test("Only input data can show planning and a second piece of a split batch", () => {
  const config = { ...DEFAULT_MEMORY_SCAN, example: "split" } as const;
  assert.deepEqual(stops(memoryScanMilestones(scanLesson(config).events)), [
    ["Partitions ready", 1],
    ["First scan batch", 2],
    ["Second piece", 3],
    ["Last scan batch", 9],
    ["All streams ended", 10],
  ]);
  const plan = scanLesson({ ...config, information: "plan" });
  assert.deepEqual(stops(memoryScanMilestones(plan.events)), [
    ["First scan batch", 1],
    ["Last scan batch", 4],
    ["All streams ended", 5],
  ]);
  const empty = memoryScan({ partitions: 1, partitionSizes: [0] });
  assert.deepEqual(stops(memoryScanMilestones(empty.events)), [
    ["All streams ended", 1],
  ]);
});

test("Memory filtering separates scan handoff, holding, returns and EOF", () => {
  const config = { ...DEFAULT_MEMORY_SCAN, filter: true };
  const { events } = scanLesson(config);
  assert.deepEqual(stops(memoryScanMilestones(events)), [
    ["Partitions ready", 1],
    ["First scan batch", 2],
    ["Filter holds matches", 2.7],
    ["Last scan batch", 5],
    ["First filter output", 5.7],
    ["Last filter output", 6],
    ["All streams ended", 6],
  ]);
  const shifted = events.map((e) => ({ ...e, at: e.at + 0.25 }));
  assert.deepEqual(
    memoryScanMilestones(shifted),
    memoryScanMilestones(events).map((m) => ({ ...m, at: m.at + 0.25 })),
  );
  const uneven = scanLesson({ ...config, example: "three", keepPercent: 75 });
  assert.deepEqual(stops(memoryScanMilestones(uneven.events)), [
    ["Partitions ready", 1],
    ["First scan batch", 2],
    ["First filter output", 2.7],
    ["Last scan batch", 7],
    ["First stream ends", 7],
    ["Last filter output", 7.7],
    ["All streams ended", 8],
  ]);
});

test("Plan-only filtering names modeled batches without asserting row counts", () => {
  const plan = (keepPercent: number) =>
    scanLesson({
      ...DEFAULT_MEMORY_SCAN,
      information: "plan",
      filter: true,
      keepPercent,
    });
  assert.deepEqual(stops(memoryScanMilestones(plan(0).events)), [
    ["First scan batch", 1],
    ["No matches in batch", 1.7],
    ["Last scan batch", 4],
    ["All streams ended", 5],
  ]);
  assert.deepEqual(stops(memoryScanMilestones(plan(1).events)), [
    ["First scan batch", 1],
    ["Filter holds matches", 1.7],
    ["Last scan batch", 4],
    ["First filter output", 5],
    ["All streams ended", 5],
  ]);
});
