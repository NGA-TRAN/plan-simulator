import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { compareSortKeys, sortFixture } from "../../src/core/sort.ts";
import {
  sortQuery,
  sortRecordingOptions,
} from "../../src/core/sortRecording.ts";
import {
  buildMergeRun,
  DEFAULT_MERGE,
  type MergeConfig,
} from "../../src/core/sortPreservingMergeRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("DF56 native fixtures match WASM batch keys and row multisets", () => {
  const path = new URL(
    "../../fixtures/merge/datafusion-56.0.json",
    import.meta.url,
  );
  const cases: (MergeConfig & { batches: [number | null, string][][] })[] =
    JSON.parse(readFileSync(path, "utf8"));
  for (const { batches, ...config } of cases) {
    const { outputs } = buildMergeRun(runDataFusion, config);
    assert.deepEqual(
      outputs.map((b) => b.rows.map((r) => r.k)),
      batches.map((b) => b.map(([k]) => k)),
    );
    // Neither native fetch case cuts a tie. Allow ties to cross batch boundaries.
    assert.deepEqual(
      outputs.flatMap((b) => b.rows.map(({ k, v }) => [k, v])).sort(),
      batches.flat().sort(),
    );
  }
});

test("merge returns before the second P0 batch but cannot pick past an unknown head", () => {
  const run = buildMergeRun(runDataFusion, DEFAULT_MERGE);
  const { events, outputs, inputs } = run;
  assert.deepEqual(
    outputs.map((b) => b.rows.map((r) => r.k)),
    [
      [1, 2, 3, 3],
      [4, 5, 5, 6],
      [7, 8, 9, null],
    ],
  );
  assert.ok(outputs[0].at < inputs[0][1].at);
  const first = lessonSnapshot(run, outputs[0].at);
  assert.ok(first.lanes.every((l) => !l.ended));
  assert.equal(first.returned, 4);
  assert.equal(lessonSnapshot(run, outputs[0].at - 0.1).returned, 0);
  const refill = events.findIndex((e) => e.at === inputs[0][1].at);
  const before = events[refill - 1].state;
  assert.deepEqual(
    before.building.map((r) => r.k),
    [4, 5],
  );
  assert.equal(before.pick?.tie, true);
  assert.equal(before.lanes[0].rows.length, 0);
  assert.equal(before.lanes[1].rows[0].k, 5);
  assert.equal(events[refill + 1].state.pick?.partition, 1);
  assert.deepEqual(lessonSnapshot(run, 0), run.initial);
});

test("fetch stops after a short return without inventing input EOF", () => {
  const run = buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, fetch: 5 });
  assert.deepEqual(
    run.outputs.map((b) => b.rows.length),
    [4, 1],
  );
  const end = lessonSnapshot(run, run.time);
  assert.equal(end.status, "complete");
  assert.equal(end.returned, 5);
  assert.ok(end.lanes.every((l) => !l.ended));
  assert.deepEqual(end.building, []);
});

test("LIMIT 3 uses TopK and a bounded merge without a separate limit", () => {
  const run = buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, fetch: 3 });
  assert.equal(run.mergeFetch, 3);
  assert.equal(run.limit, undefined);
  assert.deepEqual(
    run.outputs.flatMap((b) => b.rows.map((r) => r.k)),
    [1, 2, 3],
  );
});

test("OFFSET 2 LIMIT 3 records distinct TopK, merge and GlobalLimit returns", () => {
  const run = buildMergeRun(runDataFusion, {
    ...DEFAULT_MERGE,
    fetch: 3,
    skip: 2,
  });
  assert.equal(run.mergeFetch, 5);
  assert.deepEqual(run.limit, { skip: 2, fetch: 3 });
  assert.deepEqual(
    run.sources.map((lane) => lane.map((b) => b.rows.length)),
    [[4, 4], [4]],
  );
  assert.deepEqual(
    run.outputs.map((b) => b.rows.map((r) => r.k)),
    [[1, 2, 3, 3], [4]],
  );
  assert.deepEqual(
    run.limitOutputs.map((b) => b.ids),
    [run.outputs[0].ids.slice(2), run.outputs[1].ids],
  );
  const first = lessonSnapshot(run, run.outputs[0].at);
  assert.equal(first.returned, 4);
  assert.equal(first.skipped, 2);
  assert.equal(first.delivered, 0);
  assert.equal(lessonSnapshot(run, run.limitOutputs[0].at).delivered, 2);
  const end = lessonSnapshot(run, run.time);
  assert.equal(end.status, "complete");
  assert.equal(end.returned, 5);
  assert.equal(end.delivered, 3);
  assert.equal(end.mergeEnded, false);
  assert.ok(end.lanes.every((l) => !l.ended));
  assert.equal(run.events.at(-1)?.kind, "limit end");
});

test("a whole skipped batch has no limit return; OFFSET alone can drain the merge", () => {
  for (const [skip, fetch] of [
    [4, 1],
    [5, null],
    [12, 3],
    [24, 24],
  ] as const) {
    const run = buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, skip, fetch });
    const end = lessonSnapshot(run, run.time);
    assert.equal(run.mergeFetch, fetch === null ? null : skip + fetch);
    assert.equal(end.skipped, Math.min(skip, 12));
    assert.equal(end.mergeEnded, fetch === null || skip + fetch > 12);
    assert.deepEqual(
      run.limitOutputs.map((b) => b.ids),
      run.outputs.flatMap((b, i) => {
        const ids = b.ids.slice(Math.max(0, skip - 4 * i));
        return ids.length ? [ids] : [];
      }),
    );
  }
});

test("fetch and skip validate before recording and reject mismatched plans or slices", () => {
  for (const fetch of [0, 1.5, 25]) {
    assert.throws(
      () => buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, fetch }),
      /Fetch/,
    );
  }
  for (const skip of [-1, 1.5, 25]) {
    assert.throws(
      () => buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, skip }),
      /Skip/,
    );
  }
  const config = { ...DEFAULT_MERGE, skip: 2, fetch: 3 };
  const original = runDataFusion(
    `${sortQuery(config)} LIMIT 3 OFFSET 2`,
    sortRecordingOptions(config),
  );
  const replay = () => buildMergeRun(() => original, config);
  const [, sort, merge, root] = original.nodes;
  for (const stage of [sort.sort!, merge.merge!, root.limit!]) {
    const { fetch } = stage;
    stage.fetch = 1;
    assert.throws(replay, /Expected a DataFusion/);
    stage.fetch = fetch;
  }
  root.limit!.skip = 1;
  assert.throws(replay, /Expected a DataFusion/);
  root.limit!.skip = 2;
  const first = completedPolls(original).find((p) => p.node === root.node)!;
  first.rows!.reverse(); // Same keys, different identities than the merge.
  assert.throws(replay, /Invalid GlobalLimit batch/);
  first.rows!.reverse();
  completedPolls(original).at(-1)!.result = "pending";
  assert.throws(replay, /Incomplete merge recording/);
});

test("all fetch sizes preserve the ordered prefix with and without OFFSET", () => {
  for (let fetch = 1; fetch <= 24; fetch++) {
    for (const skip of [0, 2]) {
      const config = {
        ...DEFAULT_MERGE,
        inputBatches: 6,
        direction: "desc" as const,
        skip,
        fetch,
      };
      const run = buildMergeRun(runDataFusion, config);
      const keys = sortFixture(6, 4)
        .flat()
        .map((r) => r.k)
        .sort((a, b) => compareSortKeys(a, b, config.direction));
      const result = skip ? run.limitOutputs : run.outputs;
      assert.deepEqual(
        result.flatMap((b) => b.rows.map((r) => r.k)),
        keys.slice(skip, skip + fetch),
      );
    }
  }
});

const recording = () =>
  runDataFusion(sortQuery(DEFAULT_MERGE), sortRecordingOptions(DEFAULT_MERGE));

test("empty streams end without a pick; a pending poll or empty batch is not an end", () => {
  const empty = buildMergeRun(runDataFusion, {
    ...DEFAULT_MERGE,
    inputBatches: 0,
  });
  assert.deepEqual(empty.outputs, []);
  assert.deepEqual(
    empty.events.map((e) => e.kind),
    ["input end", "input end", "output end"],
  );

  const run = recording();
  const first = run.events.findIndex((e) => e.event === "poll" && e.node === 1);
  run.events.splice(
    first,
    0,
    { event: "poll", node: 1, partition: 0, result: "pending", seq: 0 },
    { event: "poll", node: 1, partition: 0, result: "batch", rows: [], seq: 1 },
  );
  const { events } = buildMergeRun(() => run, DEFAULT_MERGE);
  assert.deepEqual(events[0].state.lanes[0], {
    received: 0,
    ended: false,
    rows: [],
  });
  assert.equal(
    events.findIndex((e) => e.state.pick),
    3,
  );
});

test("a truncated or failed recording never becomes a successful merge", () => {
  const run = recording();
  const replay = () => buildMergeRun(() => run, DEFAULT_MERGE);
  run.nodes[2].children = [0];
  assert.throws(replay, /Expected a DataFusion/);
  run.nodes[2].children = [1];
  const end = completedPolls(run).at(-1)!;
  end.result = "error";
  end.error = "child failed";
  assert.throws(replay, /child failed/);
  end.result = "pending";
  assert.throws(replay, /Incomplete merge recording/);
  assert.throws(
    () => buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, partitions: 1 }),
    /Partitions/,
  );
});

test("reject invalid winners, duplicate rows and an out-of-order refill", () => {
  const run = recording();
  const replay = () => buildMergeRun(() => run, DEFAULT_MERGE);
  const polls = completedPolls(run);
  const first = polls.find((e) => e.node === 2)!.rows!;
  [first[0], first[1]] = [first[1], first[0]];
  assert.throws(replay, /Invalid merge winner/);
  [first[0], first[1]] = [first[1], first[0]];
  const [initial, refill] = polls.filter(
    (e) => e.node === 1 && e.partition === 0 && e.result === "batch",
  );
  const last = initial.rows![3];
  initial.rows![3] = initial.rows![2];
  assert.throws(replay, /Invalid sorted input/);
  initial.rows![3] = refill.rows![0];
  refill.rows![0] = last;
  // Keep the recorded first winner of the two 5s on the other lane so
  // validation reaches the refill rather than an earlier illegal pick.
  const second = polls.filter((e) => e.node === 2)[1].rows!;
  second.splice(
    1,
    3,
    { k: "5", v: "f" },
    { k: "6", v: "l" },
    { k: "5", v: "d" },
  );
  assert.throws(replay, /Invalid sorted input/);
});

test("all 288 WASM profiles preserve sorted keys, row identity and local order", () => {
  for (const partitions of [2, 3, 4])
    for (const direction of ["asc", "desc"] as const)
      for (const fetch of [null, 5] as const)
        for (let inputBatches = 1; inputBatches <= 6; inputBatches++)
          for (let rowsPerBatch = 1; rowsPerBatch <= 4; rowsPerBatch++) {
            const run = buildMergeRun(runDataFusion, {
              partitions,
              direction,
              fetch,
              inputBatches,
              rowsPerBatch,
            });
            const source = sortFixture(inputBatches, rowsPerBatch).flat();
            const ordered = source
              .map((r) => r.k)
              .sort((a, b) => compareSortKeys(a, b, direction));
            const rows = run.outputs.flatMap((b) => b.rows);
            assert.deepEqual(
              rows.map((r) => r.k),
              ordered.slice(0, fetch ?? source.length),
            );
            assert.equal(new Set(rows.map((r) => r.v)).size, rows.length);
            for (const row of rows)
              assert.deepEqual(
                row,
                source.find((r) => r.v === row.v),
              );
            for (const [p, inputs] of run.inputs.entries()) {
              const actual = rows.filter(
                (r) => r.inputBatch % partitions === p,
              );
              assert.deepEqual(
                actual,
                inputs.flatMap((b) => b.rows).slice(0, actual.length),
              );
            }
            for (const [i, b] of run.outputs.entries())
              assert.equal(
                b.rows.length,
                Math.min(rowsPerBatch, rows.length - i * rowsPerBatch),
              );
          }
});
