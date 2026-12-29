import test from "node:test";
import assert from "node:assert/strict";
import {
  createPartitionedScan,
  DEFAULT_PARTITIONED_SCAN,
  scanFileKeys,
} from "../../src/core/partitionedScan.ts";
import {
  createComparison,
  DEFAULT_INPUT,
  snapshotAt,
} from "../../src/core/source.ts";

test("custom file and batch counts preserve ownership, ordering and filtered totals", () => {
  for (const partitioning of ["range", "hash"] as const)
    for (const [filesPerPartition, batchesPerFile] of [
      [1, 1],
      [2, 3],
      [5, 1],
      [9, 8],
      [100, 2],
    ])
      for (const keepPercent of [1, 30, 100]) {
        const partitions = 4;
        const config = {
          ...DEFAULT_PARTITIONED_SCAN,
          partitioning,
          partitions: 4 as const,
          filesPerPartition,
          batchesPerFile,
          filterEnabled: true,
          keepPercent,
        };
        const { comparison, files } = createPartitionedScan(config);
        assert.equal(
          comparison.input.fileCount,
          partitions * filesPerPartition,
        );
        assert.equal(comparison.input.batchesPerFile, batchesPerFile);
        assert.equal(comparison.duration, filesPerPartition * batchesPerFile);
        const rowsPerFile = batchesPerFile * 50;
        const kept = Math.floor((rowsPerFile * keepPercent) / 100);
        const owners = new Map<number, number>();
        const [unordered, sorted] = comparison.runs;
        sorted.groups.forEach((ids, p) => {
          assert.equal(ids.length, filesPerPartition);
          assert.deepEqual(
            [...unordered.groups[p]].sort((a, b) => a - b),
            ids,
          );
          if (filesPerPartition > 1)
            assert.notDeepEqual(unordered.groups[p], ids);
          const stream = ids.flatMap((id) => {
            const file = files[id];
            assert.equal(file.rowKeys.length, rowsPerFile);
            assert.equal(file.outputKeys.length, kept);
            for (const key of file.keys) {
              assert.ok(!owners.has(key));
              owners.set(key, p);
              assert.equal(
                partitioning === "hash"
                  ? key % partitions
                  : Math.floor(key / (filesPerPartition * 4)),
                p,
              );
            }
            return file.outputKeys;
          });
          assert.deepEqual(
            stream,
            [...stream].sort((a, b) => a - b),
          );
        });
        assert.equal(owners.size, partitions * filesPerPartition * 4);
        for (const state of snapshotAt(comparison, Infinity)) {
          assert.equal(state.done, true);
          assert.equal(state.completedFiles, partitions * filesPerPartition);
          assert.equal(state.outputRows, partitions * filesPerPartition * kept);
          assert.equal(
            state.outputBatches,
            partitions * filesPerPartition * Math.ceil(kept / 50),
          );
        }
      }
});

test("custom scan counts reject empty, fractional and out-of-range settings", () => {
  for (const [field, invalid] of [
    ["filesPerPartition", [0, -1, 1.5, 101, NaN, Infinity]],
    ["batchesPerFile", [0, -1, 1.5, 9, NaN, Infinity]],
  ] as const)
    for (const value of invalid)
      assert.throws(
        () =>
          createPartitionedScan({
            ...DEFAULT_PARTITIONED_SCAN,
            [field]: value,
          }),
        /files per partition|batches per file/i,
      );
});

test("small positive retention emits an exact percentage per file and both scan defaults are 30%", () => {
  for (const partitioning of ["hash", "range"] as const)
    for (const partitions of [2, 4] as const)
      for (const keepPercent of [1, 5, 10, 20, 30]) {
        const lesson = createPartitionedScan({
          ...DEFAULT_PARTITIONED_SCAN,
          partitioning,
          partitions,
          filterEnabled: true,
          keepPercent,
        });
        for (const run of lesson.comparison.runs)
          for (const id of run.groups.flat()) {
            const emitted = lesson.comparison.events.filter(
              (e) =>
                e.kind === "batch" && e.runId === run.id && e.fileId === id,
            );
            assert.ok(
              emitted.length > 0,
              `${keepPercent}% must produce visible output for F${id}`,
            );
            const read = lesson.comparison.events
              .filter(
                (e) =>
                  e.kind === "read" && e.runId === run.id && e.fileId === id,
              )
              .reduce((n, e) => n + e.rows, 0);
            assert.equal(
              emitted.reduce((n, e) => n + e.rows, 0),
              (read * keepPercent) / 100,
            );
          }
      }
  assert.equal(DEFAULT_INPUT.keepPercent, 30);
  assert.equal(DEFAULT_PARTITIONED_SCAN.keepPercent, 30);
});

test("hash and range fixtures have disjoint key ownership and identical comparison data", () => {
  for (const partitioning of ["hash", "range"] as const)
    for (const partitions of [2, 4] as const) {
      const lesson = createPartitionedScan({
        ...DEFAULT_PARTITIONED_SCAN,
        partitioning,
        partitions,
      });
      const { comparison } = lesson;
      const owners = new Map<number, number>();
      comparison.runs[1].groups.forEach((ids, p) =>
        ids.forEach((id) =>
          scanFileKeys(lesson.files[id]).forEach((k) => {
            assert.equal(owners.has(k), false);
            owners.set(k, p);
            assert.equal(
              partitioning === "hash" ? k % partitions : Math.floor(k / 24),
              p,
            );
          }),
        ),
      );
      assert.equal(owners.size, partitions * 24);
      for (let p = 0; p < partitions; p++)
        assert.deepEqual(
          [...comparison.runs[0].groups[p]].sort((a, b) => a - b),
          comparison.runs[1].groups[p],
        );
    }
});
test("filtering keeps the same keys in both file orders without changing ownership or scan work", () => {
  for (const partitioning of ["hash", "range"] as const)
    for (const partitions of [2, 4] as const)
      for (const keepPercent of Array.from({ length: 101 }, (_, i) => i)) {
        const lesson = createPartitionedScan({
          ...DEFAULT_PARTITIONED_SCAN,
          partitioning,
          partitions,
          filterEnabled: true,
          keepPercent,
        });
        const keptPerFile = keepPercent;
        const streams: number[][][] = [];
        for (const run of lesson.comparison.runs) {
          streams.push(
            run.groups.map((_, p) =>
              lesson.comparison.events
                .filter(
                  (e) =>
                    e.runId === run.id &&
                    e.partition === p &&
                    e.kind === "batch",
                )
                .flatMap((e) => {
                  const file = lesson.files[e.fileId!];
                  const keys = file.outputKeys.slice(
                    (e.batchIndex! - 1) * lesson.comparison.input.rowsPerBatch,
                    e.batchIndex! * lesson.comparison.input.rowsPerBatch,
                  );
                  assert.equal(keys.length, e.rows);
                  assert.ok(keys.every((k) => file.keys.includes(k)));
                  assert.ok(
                    keys.every(
                      (k) =>
                        (partitioning === "hash"
                          ? k % partitions
                          : Math.floor(k / 24)) === p,
                    ),
                  );
                  return keys;
                }),
            ),
          );
          assert.equal(run.duration, 12);
        }
        streams[0].forEach((keys, p) => {
          assert.deepEqual(
            keys.slice().sort((a, b) => a - b),
            streams[1][p],
          );
          assert.equal(keys.length, 6 * keptPerFile);
        });
        for (const state of snapshotAt(lesson.comparison, Infinity)) {
          assert.equal(state.done, true);
          assert.equal(state.completedFiles, partitions * 6);
          assert.equal(state.outputRows, partitions * 6 * keptPerFile);
          assert.equal(
            state.outputBatches,
            partitions *
              6 *
              Math.ceil(keptPerFile / lesson.comparison.input.rowsPerBatch),
          );
        }
      }
  const half = createPartitionedScan({
    ...DEFAULT_PARTITIONED_SCAN,
    filterEnabled: true,
    keepPercent: 50,
  });
  assert.deepEqual(
    [0, 1, 2, 3].map(
      (key) => half.files[1].outputKeys.filter((k) => k === key).length,
    ),
    [12, 13, 12, 13],
  );
  const off = createPartitionedScan({
    ...DEFAULT_PARTITIONED_SCAN,
    filterEnabled: false,
    keepPercent: 0,
  });
  assert.deepEqual(off.files[1].outputKeys, off.files[1].rowKeys);
  for (const keepPercent of [-1, 101, 1.5, NaN])
    assert.throws(
      () =>
        createPartitionedScan({
          ...DEFAULT_PARTITIONED_SCAN,
          filterEnabled: true,
          keepPercent,
        }),
      /Rows kept/,
    );
});
test("sorted rows stay monotonic across file and batch boundaries while unordered files visibly vary", () => {
  for (const partitioning of ["hash", "range"] as const)
    for (const partitions of [2, 4] as const) {
      const l = createPartitionedScan({
        ...DEFAULT_PARTITIONED_SCAN,
        partitioning,
        partitions,
      });
      for (const run of l.comparison.runs)
        for (let p = 0; p < partitions; p++) {
          const events = l.comparison.events.filter(
            (e) =>
              e.runId === run.id && e.partition === p && e.kind === "batch",
          );
          const rows = events.flatMap((e) =>
            l.files[e.fileId!].rowKeys.slice(
              (e.batchIndex! - 1) * l.comparison.input.rowsPerBatch,
              e.batchIndex! * l.comparison.input.rowsPerBatch,
            ),
          );
          assert.equal(rows.length, 600);
          assert.equal(new Set(rows).size, 24);
          assert.equal(
            rows.every((k, i) => !i || k >= rows[i - 1]),
            run.id === "sorted",
          );
          const ranks = run.groups[p].map((id) => l.files[id].rank);
          if (run.id === "unordered")
            assert.ok(ranks.some((r, i) => i > 0 && r < ranks[i - 1]));
        }
    }
});
test("ordering alone does not alter scan work, duration, batches or key provenance", () => {
  const l = createPartitionedScan({
    ...DEFAULT_PARTITIONED_SCAN,
    partitioning: "range",
    partitions: 4,
  });
  assert.deepEqual(
    l.comparison.runs.map((r) => r.duration),
    [12, 12],
  );
  for (const s of snapshotAt(l.comparison, Infinity)) {
    assert.equal(s.done, true);
    assert.equal(s.outputRows, 2400);
    assert.equal(s.outputBatches, 48);
    assert.equal(s.completedFiles, 24);
  }
  assert.equal(createComparison(DEFAULT_INPUT).duration, 80);
});
test("explicit file groups reject duplicate, missing, invalid or mismatched assignments", () => {
  const input = { ...DEFAULT_INPUT, fileCount: 2 };
  for (const groups of [[[1, 1]], [[1]], [[0, 2]], [[1], [2]]]) {
    assert.throws(
      () => createComparison(input, [{ id: "bad", target: 1, groups }]),
      /file|partition|group/i,
    );
  }
  assert.throws(
    () =>
      createPartitionedScan({
        ...DEFAULT_PARTITIONED_SCAN,
        partitioning: "random" as never,
        partitions: 2,
      }),
    /partitioning/i,
  );
  assert.throws(
    () =>
      createPartitionedScan({
        ...DEFAULT_PARTITIONED_SCAN,
        partitioning: "hash",
        partitions: 3 as never,
      }),
    /partitions/i,
  );
});
