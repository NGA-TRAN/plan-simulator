import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPartitionedScan } from "../../src/core/partitionedScan.ts";
import { snapshotAt } from "../../src/core/source.ts";

type Batch = [fileId: number, keys: number[]];
type NativeRun = { id: string; groups: number[][]; streams: Batch[][] };

test("DF56 fixed CSV groups match scan streams, file lineage and returned keys", () => {
  const { comparison, files } = createPartitionedScan({
    partitioning: "range",
    partitions: 2,
    filesPerPartition: 6,
    batchesPerFile: 2,
    filterEnabled: false,
    keepPercent: 30,
  });
  const path = new URL(
    "../../fixtures/fileScan/datafusion-56.0.json",
    import.meta.url,
  );
  const { runs, ...settings }: { runs: NativeRun[] } = JSON.parse(
    readFileSync(path, "utf8"),
  );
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
