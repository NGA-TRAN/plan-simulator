import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPartitionedScan } from "../../src/core/partitionedScan.ts";
import {
  createComparison,
  DEFAULT_INPUT,
  snapshotAt,
} from "../../src/core/source.ts";

type Batch = [fileId: number, keys: number[]];
type Scan = { groups: number[][]; streams: Batch[][] };
const path = new URL(
  "../../fixtures/fileScan/datafusion-56.0.json",
  import.meta.url,
);
const {
  runs,
  smallScans,
  ...settings
}: {
  runs: (Scan & { id: string })[];
  smallScans: {
    batchSize: number;
    unevenIpc: Scan & { inputBatches: number[][] };
    mixedCsv: Scan & { fileRows: number[] };
    mixedIpc: Scan & { inputBatches: number[][] };
  };
} = JSON.parse(readFileSync(path, "utf8"));

test("DF56 fixed CSV groups match scan streams, file lineage and returned keys", () => {
  const { comparison, files } = createPartitionedScan({
    partitioning: "range",
    partitions: 2,
    filesPerPartition: 6,
    batchesPerFile: 2,
    filterEnabled: false,
    keepPercent: 30,
  });
  assert.deepEqual(settings, {
    datafusion: "56.0.0",
    targetPartitions: 4,
    workStealing: false,
    batchSize: comparison.input.rowsPerBatch,
  });
  assert.deepEqual(
    comparison.runs.map(({ id, groups }) => ({ id, groups })),
    runs.map(({ id, groups }) => ({ id, groups })),
  );

  const inputKeys = Object.values(files)
    .flatMap((file) => file.rowKeys)
    .sort((a, b) => a - b);
  const final = snapshotAt(comparison, Infinity);
  for (const { id, streams } of runs) {
    const state = final.find((run) => run.id === id)!;
    assert.equal(state.lanes.length, streams.length);
    // The scan has no global ordering. Compare all keys as a multiset.
    const returned = streams
      .flat()
      .flatMap(([, keys]) => keys)
      .sort((a, b) => a - b);
    assert.deepEqual(returned, inputKeys, id);
    for (const [p, batches] of streams.entries()) {
      const actual = comparison.events
        .filter(
          (e) => e.runId === id && e.partition === p && e.kind === "batch",
        )
        .map((e): Batch => {
          const start = (e.batchIndex! - 1) * comparison.input.rowsPerBatch;
          const keys = files[e.fileId!].outputKeys.slice(start, start + e.rows);
          assert.equal(keys.length, e.rows);
          return [e.fileId!, keys];
        });
      // Even the unsorted example fixes file order within each stream.
      // Never compare the order in which different streams complete.
      assert.deepEqual(actual, batches, `${id} P${p}`);
      assert.equal(state.lanes[p].status, "done");
      assert.equal(
        state.lanes[p].outputRows,
        batches.reduce((n, [, keys]) => n + keys.length, 0),
      );
    }
  }
});

test("DF56 Arrow IPC splits match parallel scan returns for uneven supplied groups", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 5,
    thirdTarget: 3,
    batchesPerFile: 2,
    rowsPerBatch: 4,
    filterEnabled: false,
  });
  const run = comparison.runs[2];
  const { batchSize, unevenIpc } = smallScans;
  assert.equal(batchSize, comparison.input.rowsPerBatch);
  assert.deepEqual(unevenIpc.inputBatches, [[8], [8], [8], [8], [8]]);
  assert.deepEqual(run.groups, unevenIpc.groups);
  // The model supplies counts and lineage. The fixture keys are row ordinals,
  // not typed values produced by the model or evidence of IPC read boundaries.
  const streams = run.groups.map((_, partition) =>
    comparison.events
      .filter(
        (e) =>
          e.runId === run.id && e.partition === partition && e.kind === "batch",
      )
      .map((e): Batch => {
        const start = (e.batchIndex! - 1) * batchSize;
        return [e.fileId!, Array.from({ length: e.rows }, (_, i) => start + i)];
      }),
  );
  assert.deepEqual(streams, unevenIpc.streams);
});

test("DF56 native only: short files, an empty stream and format-specific tails", () => {
  const { mixedCsv, mixedIpc } = smallScans;
  const groups = [[1, 2, 3], [4], [5]];
  assert.deepEqual(mixedCsv.groups, groups);
  assert.deepEqual(mixedIpc.groups, groups);
  assert.deepEqual(mixedCsv.fileRows, [9, 0, 2, 1, 0]);
  assert.deepEqual(mixedIpc.inputBatches, [[2, 7], [], [2], [1], []]);
  assert.deepEqual(mixedCsv.streams, [
    [
      [1, [0, 1, 2, 3]],
      [1, [4, 5, 6, 7]],
      [1, [8]],
      [3, [0, 1]],
    ],
    [[4, [0]]],
    [],
  ]);
  assert.deepEqual(mixedIpc.streams, [
    [
      [1, [0, 1]],
      [1, [2, 3, 4, 5]],
      [1, [6, 7, 8]],
      [3, [0, 1]],
    ],
    [[4, [0]]],
    [],
  ]);
});
