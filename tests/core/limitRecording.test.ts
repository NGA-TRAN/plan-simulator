import assert from "node:assert/strict";
import test from "node:test";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import {
  buildLimitRun,
  DEFAULT_GLOBAL_LIMIT,
  DEFAULT_LOCAL_LIMIT,
  limitQuery,
} from "../../src/core/limitRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("local fetch counts each partition separately, even across batches", () => {
  const run = buildLimitRun(runDataFusion, {
    ...DEFAULT_LOCAL_LIMIT,
    partitions: 4,
  });
  assert.deepEqual(
    run.outputs.map((l) => l.map((b) => b.ids)),
    [[["7", "3"]], [["11"], ["12"]], [["21", "22"]], []],
  );
  const end = lessonSnapshot(run, run.time);
  assert.equal(end.status, "complete");
  assert.deepEqual(
    end.lanes.map((l) => l.inputEnded),
    [false, false, false, true],
  );
  assert.deepEqual(
    end.lanes.map((l) => l.remaining),
    [0, 0, 0, 2],
  );
  assert.deepEqual(
    end.lanes.map((l) => l.read),
    [1, 2, 1, 0],
  );
  assert.equal(end.lanes[0].rows[5], "Excluded");
  assert.deepEqual(run.initial.lanes[0].rows, {});
  assert.ok(
    run.events.some(
      ({ state }) => state.lanes[0].ended && !state.lanes[1].ended,
    ),
  );
});

test("global skip and fetch slice both boundaries without combining batches", () => {
  const run = buildLimitRun(runDataFusion, DEFAULT_GLOBAL_LIMIT);
  assert.deepEqual(
    run.outputs[0].map((b) => b.ids),
    [["3", "5"], ["9"]],
  );
  const first = lessonSnapshot(run, run.outputs[0][0].at).lanes[0];
  assert.equal(first.returned, 2);
  assert.equal(first.remaining, 1);
  assert.equal(first.skip, 0);
  assert.equal(first.rows[7], "Skipped");
  const last = lessonSnapshot(run, run.time).lanes[0];
  assert.equal(last.rows[1], "Excluded");
  assert.equal(last.rows[8], "Excluded");
  assert.equal(last.rows[4], undefined);
  assert.equal(last.read, 2);
  assert.equal(last.inputEnded, false);
  assert.equal(lessonSnapshot(run, run.inputs[0][0].at).lanes[0].returned, 0);
});

test("DF56 physical zero fetch can read a batch; exact fetch doesn't read another", () => {
  for (const [skip, fetch, read] of [
    [0, 0, 1],
    [3, 0, 2],
    [0, 3, 1],
    [4, 2, 2],
    [10, 0, 3],
  ]) {
    const run = buildLimitRun(runDataFusion, {
      ...DEFAULT_GLOBAL_LIMIT,
      skip,
      fetch,
    });
    const end = lessonSnapshot(run, run.time).lanes[0];
    assert.equal(end.read, read);
    assert.equal(end.returned, fetch);
    assert.equal(end.inputEnded, skip > 8);
  }
});

test("global limit preserves every selected source slice, including offset only", () => {
  for (const skip of [0, 1, 3, 5, 6, 8, 9, 24]) {
    for (const fetch of [null, 0, 1, 2, 4, 8, 24]) {
      const run = buildLimitRun(runDataFusion, {
        ...DEFAULT_GLOBAL_LIMIT,
        skip,
        fetch,
      });
      const expected = ["7", "3", "5", "9", "1", "8", "4", "6"].slice(
        skip,
        fetch === null ? undefined : skip + fetch,
      );
      assert.deepEqual(
        run.outputs[0].flatMap((b) => b.ids),
        expected,
      );
      assert.ok(run.outputs[0].every((b) => b.ids.length > 0));
      for (const { at, state } of run.events) {
        assert.equal(lessonSnapshot(run, at), state);
        assert.equal(
          state.lanes[0].returned,
          run.outputs[0].filter((b) => b.at <= at).flatMap((b) => b.ids).length,
        );
      }
    }
  }
});

test("invalid limits, wrong plan, missing end and incorrect slices fail explicitly", () => {
  for (const config of [
    { ...DEFAULT_LOCAL_LIMIT, fetch: null },
    { ...DEFAULT_LOCAL_LIMIT, skip: 1 },
    { ...DEFAULT_GLOBAL_LIMIT, partitions: 2 },
    { ...DEFAULT_GLOBAL_LIMIT, fetch: -1 },
    { ...DEFAULT_GLOBAL_LIMIT, skip: 0.5 },
  ])
    assert.throws(() => limitQuery(config));
  const { sql, options } = limitQuery(DEFAULT_GLOBAL_LIMIT);
  const original = runDataFusion(sql, options);
  for (const mutate of [
    (r: typeof original) => {
      r.nodes[1].limit!.skip = 0;
    },
    (r: typeof original) => {
      r.nodes[1].name = "CoalescePartitionsExec";
    },
    (r: typeof original) => {
      completedPolls(r)[0].result = "end";
    },
    (r: typeof original) => {
      completedPolls(r)[1].rows!.reverse();
    },
    (r: typeof original) => {
      completedPolls(r)[1].result = "error";
    },
    (r: typeof original) => {
      r.events = r.events.filter(
        (e) => e.event !== "poll" || e.result !== "end",
      );
    },
  ]) {
    const recording = structuredClone(original);
    mutate(recording);
    assert.throws(
      () => buildLimitRun(() => recording, DEFAULT_GLOBAL_LIMIT),
      /limit|DataFusion/i,
    );
  }
});
