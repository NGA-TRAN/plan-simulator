import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createComparison,
  snapshotAt,
  snapshotAfter,
  DEFAULT_INPUT,
} from "../../src/core/source.ts";

test("the default 40 files produce exact 1x, 2x and 4x completion times", () => {
  const comparison = createComparison(DEFAULT_INPUT);
  assert.deepEqual(
    comparison.runs.map((run) => run.duration),
    [80, 40, 20],
  );
  for (const run of comparison.runs) {
    const state = snapshotAt(comparison, run.duration).find(
      (s) => s.id === run.id,
    )!;
    assert.equal(state.completedFiles, 40);
    assert.equal(state.outputBatches, 80);
    assert.equal(state.outputRows, 24_000);
    assert.equal(state.done, true);
  }
});

test("six partitions expose whole-file imbalance instead of fabricating 6x", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 100,
    thirdTarget: 6,
  });
  assert.deepEqual(
    comparison.runs[2].groups.map((g) => g.length),
    [17, 17, 17, 17, 16, 16],
  );
  assert.equal(comparison.runs[2].duration, 34);
  assert.equal(
    comparison.runs[0].duration / comparison.runs[2].duration,
    100 / 17,
  );
  const balanced = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 120,
    thirdTarget: 6,
  });
  assert.deepEqual(
    balanced.runs.map((run) => run.duration),
    [240, 120, 40],
  );
});

test("a target does not invent more whole-file groups than available files", () => {
  const comparison = createComparison({ ...DEFAULT_INPUT, fileCount: 2 });
  assert.equal(comparison.runs[2].target, 4);
  assert.equal(comparison.runs[2].groups.length, 2);
  assert.equal(comparison.runs[2].duration, 2);
});

test("the shared clock exposes different progress without changing per-file speed", () => {
  const states = snapshotAt(
    createComparison({ ...DEFAULT_INPUT, fileCount: 100 }),
    25,
  );
  assert.deepEqual(
    states.map((state) => state.outputBatches),
    [25, 50, 100],
  );
  assert.deepEqual(
    states.map((state) => state.completedFiles),
    [12, 24, 48],
  );
  assert.deepEqual(
    states.map((state) => state.outputRows),
    [7_500, 15_000, 30_000],
  );
});

test("files emit distinct, traceable batches only after a consumer poll", () => {
  const comparison = createComparison({ ...DEFAULT_INPUT, fileCount: 3 });
  for (const run of comparison.runs) {
    const events = comparison.events.filter((event) => event.runId === run.id);
    const output = events.filter((event) => event.kind === "batch");
    assert.equal(
      new Set(output.map((event) => `${event.fileId}:${event.batchIndex}`))
        .size,
      6,
    );
    for (const partition of run.groups.keys()) {
      let polled = false;
      for (const event of events.filter(
        (item) => item.partition === partition,
      )) {
        if (event.kind === "poll") polled = true;
        if (event.kind === "pending" || event.kind === "end") polled = false;
        if (event.kind === "batch") {
          assert.ok(polled, "a consumer must poll before receiving a batch");
          assert.equal(event.rows, 300);
          polled = false;
        }
      }
    }
  }
});

test("a partition finishes a file before opening its next file", () => {
  const comparison = createComparison({ ...DEFAULT_INPUT, fileCount: 12 });
  for (const run of comparison.runs) {
    for (let partition = 0; partition < run.groups.length; partition++) {
      const events = comparison.events.filter(
        (e) => e.runId === run.id && e.partition === partition,
      );
      let active: number | null = null;
      let produced = 0;
      for (const event of events) {
        if (event.kind === "file-open") {
          assert.equal(active, null);
          active = event.fileId!;
          produced = 0;
        } else if (event.kind === "batch") {
          assert.equal(event.fileId, active);
          produced++;
        } else if (event.kind === "file-end") {
          assert.equal(produced, 2);
          active = null;
        }
      }
      assert.equal(active, null);
      assert.equal(events.at(-1)!.kind, "end");
    }
  }
});

test("event stepping preserves order even when events share a virtual time", () => {
  const comparison = createComparison({ ...DEFAULT_INPUT, fileCount: 1 });
  const first = comparison.events.findIndex((event) => event.kind === "batch");
  assert.equal(
    snapshotAfter(comparison, first).reduce((n, s) => n + s.outputBatches, 0),
    0,
  );
  assert.equal(
    snapshotAfter(comparison, first + 1).reduce(
      (n, s) => n + s.outputBatches,
      0,
    ),
    1,
  );
  assert.deepEqual(
    createComparison(DEFAULT_INPUT),
    createComparison(DEFAULT_INPUT),
  );
  assert.ok(
    comparison.events.every(
      (e, i, events) => i === 0 || events[i - 1].at <= e.at,
    ),
  );
});

test("configurable batches retain rows and file identity over uneven assignments", () => {
  for (const fileCount of [1, 5, 17, 100, 120]) {
    for (const batchesPerFile of [1, 2, 3]) {
      for (const thirdTarget of [4, 6, 10]) {
        const input = {
          ...DEFAULT_INPUT,
          fileCount,
          batchesPerFile,
          thirdTarget,
          rowsPerBatch: 17,
        };
        const comparison = createComparison(input);
        const states = snapshotAt(comparison, comparison.duration);
        for (const state of states) {
          assert.equal(state.outputRows, fileCount * batchesPerFile * 17);
          assert.equal(state.outputBatches, fileCount * batchesPerFile);
          assert.equal(state.completedFiles, fileCount);
          assert.equal(state.done, true);
        }
      }
    }
  }
});

test("invalid and unbounded scenario values fail with useful messages", () => {
  for (const fileCount of [0, -1, 1.5, NaN, Infinity, 501]) {
    assert.throws(
      () => createComparison({ ...DEFAULT_INPUT, fileCount }),
      /Files/,
    );
  }
  assert.throws(
    () => createComparison({ ...DEFAULT_INPUT, batchesPerFile: 0 }),
    /Batches/,
  );
  assert.throws(
    () => createComparison({ ...DEFAULT_INPUT, thirdTarget: 0 }),
    /partition/,
  );
  assert.throws(
    () => createComparison({ ...DEFAULT_INPUT, rowsPerBatch: 1.5 }),
    /Rows/,
  );
});

test("filtering packs retained rows into full and final partial batches per file", () => {
  for (const [keepPercent, expected] of [
    [0, []],
    [25, [150]],
    [50, [300]],
    [75, [300, 150]],
    [100, [300, 300]],
  ] as const) {
    const comparison = createComparison({
      ...DEFAULT_INPUT,
      fileCount: 3,
      filterEnabled: true,
      keepPercent,
    });
    for (const run of comparison.runs) {
      for (const fileId of [1, 2, 3]) {
        const batches = comparison.events.filter(
          (e) =>
            e.runId === run.id && e.fileId === fileId && e.kind === "batch",
        );
        assert.deepEqual(
          batches.map((e) => e.rows),
          expected,
        );
        assert.deepEqual(
          batches.map((e) => e.batchIndex),
          expected.map((_, i) => i + 1),
        );
      }
    }
    assert.equal(comparison.totals.outputBatches, expected.length * 3);
    assert.equal(
      comparison.totals.outputRows,
      expected.reduce((sum, rows) => sum + rows, 0) * 3,
    );
  }
});

test("filtering tracks reads independently and buffers survivors until capacity or file end", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 1,
    filterEnabled: true,
    keepPercent: 75,
  });
  const half = snapshotAt(comparison, 1)[0];
  assert.equal(half.readRows, 300);
  assert.equal(half.retainedRows, 225);
  assert.equal(half.removedRows, 75);
  assert.equal(half.outputBatches, 0);
  assert.equal(half.lanes[0].readBatchesInFile, 1);
  assert.equal(half.lanes[0].bufferedRows, 225);
  const emitted = comparison.events.filter(
    (e) => e.runId === "p1" && e.kind === "batch",
  );
  assert.deepEqual(
    emitted.map((e) => [e.at, e.rows]),
    [
      [2, 300],
      [2, 150],
    ],
  );
  const final = snapshotAt(comparison, 2)[0];
  assert.equal(final.lanes[0].bufferedRows, 0);
  assert.equal(final.outputRows, 450);
});

test("zero retention still reads every file and completes at the original scan time", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 5,
    filterEnabled: true,
    keepPercent: 0,
  });
  assert.deepEqual(
    comparison.runs.map((r) => r.duration),
    [10, 6, 4],
  );
  const middle = snapshotAt(comparison, 3)[0];
  assert.equal(middle.readBatches, 3);
  assert.equal(middle.completedFiles, 1);
  assert.equal(middle.done, false);
  assert.equal(middle.outputBatches, 0);
  for (const state of snapshotAt(comparison, comparison.duration)) {
    assert.equal(state.completedFiles, 5);
    assert.equal(state.readRows, 3_000);
    assert.equal(state.removedRows, 3_000);
    assert.equal(state.outputRows, 0);
    assert.equal(state.done, true);
  }
});

test("retention rounding carries across input chunks but never across files", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 3,
    rowsPerBatch: 1,
    filterEnabled: true,
    keepPercent: 50,
  });
  const batches = comparison.events.filter(
    (e) => e.runId === "p1" && e.kind === "batch",
  );
  assert.deepEqual(
    batches.map((e) => [e.at, e.fileId, e.rows]),
    [
      [2, 1, 1],
      [4, 2, 1],
      [6, 3, 1],
    ],
  );
  assert.equal(snapshotAt(comparison, 1)[0].outputRows, 0);
});

test("filter off and full retention have identical output and scan durations", () => {
  const off = createComparison({
    ...DEFAULT_INPUT,
    filterEnabled: false,
    keepPercent: 0,
  });
  const all = createComparison({
    ...DEFAULT_INPUT,
    filterEnabled: true,
    keepPercent: 100,
  });
  const output = (comparison: typeof off) =>
    comparison.events
      .filter((e) => e.kind === "batch")
      .map((e) => [e.runId, e.partition, e.fileId, e.batchIndex, e.rows, e.at]);
  assert.deepEqual(output(all), output(off));
  assert.deepEqual(
    all.runs.map((r) => r.duration),
    off.runs.map((r) => r.duration),
  );
  assert.deepEqual(
    snapshotAt(all, all.duration),
    snapshotAt(off, off.duration),
  );
});

test("filtered reads conserve rows and file lineage across uneven groups and capacities", () => {
  for (const keepPercent of [0, 1, 33, 50, 75, 100]) {
    for (const rowsPerBatch of [1, 7, 300]) {
      const input = {
        ...DEFAULT_INPUT,
        fileCount: 7,
        batchesPerFile: 3,
        thirdTarget: 6,
        rowsPerBatch,
        filterEnabled: true,
        keepPercent,
      };
      const comparison = createComparison(input);
      const expectedPerFile = Math.floor(
        (3 * rowsPerBatch * keepPercent) / 100,
      );
      for (const state of snapshotAt(comparison, comparison.duration)) {
        assert.equal(state.readRows, 7 * 3 * rowsPerBatch);
        assert.equal(state.outputRows, 7 * expectedPerFile);
        assert.equal(state.retainedRows + state.removedRows, state.readRows);
        assert.equal(
          state.outputBatches,
          7 * Math.ceil(expectedPerFile / rowsPerBatch),
        );
        for (const lane of state.lanes) {
          assert.equal(lane.outputRows, lane.retainedRows);
          assert.equal(lane.bufferedRows, 0);
        }
      }
      for (const batch of comparison.events.filter((e) => e.kind === "batch")) {
        assert.ok(batch.rows > 0 && batch.rows <= rowsPerBatch);
      }
    }
  }
});

test("filtered output never consumes retained rows before they exist", () => {
  const comparison = createComparison({
    ...DEFAULT_INPUT,
    fileCount: 2,
    batchesPerFile: 3,
    filterEnabled: true,
    keepPercent: 75,
  });
  for (let count = 0; count <= comparison.events.length; count++) {
    for (const state of snapshotAfter(comparison, count)) {
      assert.ok(state.retainedRows + state.removedRows <= state.readRows);
      for (const lane of state.lanes) {
        assert.ok(lane.outputRows <= lane.retainedRows);
        assert.equal(lane.bufferedRows, lane.retainedRows - lane.outputRows);
      }
    }
  }
});

test("invalid filter settings are rejected", () => {
  for (const keepPercent of [-1, 101, 0.5, NaN, Infinity]) {
    assert.throws(
      () =>
        createComparison({
          ...DEFAULT_INPUT,
          filterEnabled: true,
          keepPercent,
        }),
      /Rows kept/,
    );
  }
  assert.throws(
    () =>
      createComparison({
        ...DEFAULT_INPUT,
        filterEnabled: "yes" as unknown as boolean,
      }),
    /Filter/,
  );
});
