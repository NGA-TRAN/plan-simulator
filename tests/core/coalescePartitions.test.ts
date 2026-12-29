import assert from "node:assert/strict";
import test from "node:test";
import native from "../../fixtures/coalescePartitions/datafusion-56.0.json" with { type: "json" };
import {
  buildCoalesceRun,
  coalesceQuery,
  DEFAULT_COALESCE,
} from "../../src/core/coalescePartitionsRecording.ts";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

test("gather returns intact batches before all inputs have been polled", () => {
  const run = buildCoalesceRun(runDataFusion, DEFAULT_COALESCE);
  const first = lessonSnapshot(run, run.outputs[0].at);
  assert.equal(first.returned, 3);
  assert.deepEqual(
    first.lanes.map((lane) => lane.received),
    [3, 0, 0],
  );
  assert.equal(lessonSnapshot(run, run.inputs[0][0].at).returned, 0);
  assert.deepEqual(
    run.outputs.map((batch) => batch.ids),
    [["1", "2", "3"], ["6", "7"], ["11"], ["4", "5"], ["8", "9", "10"]],
  );
});

test("fetch 4 slices a batch; fetch 5 sees another read without returning it", () => {
  for (const fetch of [4, 5] as const) {
    const run = buildCoalesceRun(runDataFusion, { ...DEFAULT_COALESCE, fetch });
    const end = lessonSnapshot(run, run.time);
    assert.equal(end.status, "complete");
    assert.equal(end.returned, fetch);
    assert.deepEqual(run.outputs[1].ids, fetch === 4 ? ["6"] : ["6", "7"]);
    assert.deepEqual(
      end.lanes.map((lane) => lane.received),
      [3, 2, fetch === 4 ? 0 : 1],
    );
    assert.ok(end.lanes.every((lane) => !lane.ended));
    assert.deepEqual(
      end.notReturned.map((row) => row.id),
      fetch === 4 ? [7] : [11],
    );
  }
});

test("all nine native and WASM gathers are legal interleavings, including fetch prefixes", () => {
  for (const partitions of [2, 3, 4]) {
    for (const fetch of [null, 4, 5] as const) {
      const run = buildCoalesceRun(runDataFusion, { partitions, fetch });
      const reference = native.find(
        (c) => c.partitions === partitions && c.fetch === fetch,
      )!;
      const actual = run.outputs.map((b) => b.rows.map((r) => r.id));
      for (const batches of [actual, reference.batches]) {
        const queues = [
          [
            [1, 2, 3],
            [4, 5],
          ],
          [
            [6, 7],
            [8, 9, 10],
          ],
          [[11]],
          [],
        ].slice(0, partitions);
        let remaining = fetch ?? queues.flat(2).length;
        for (const batch of batches) {
          const queue = queues.find((q) => q[0]?.[0] === batch[0]);
          assert.ok(queue && batch.length > 0);
          assert.deepEqual(batch, queue.shift()!.slice(0, remaining));
          remaining -= batch.length;
        }
        assert.equal(remaining, 0);
      }
      if (!fetch) {
        assert.deepEqual(actual.flat().sort(), reference.batches.flat().sort());
        const end = lessonSnapshot(run, run.time);
        assert.ok(end.lanes.every((l) => l.ended));
        if (partitions === 4)
          assert.deepEqual(end.lanes[3], { received: 0, ended: true });
      }
      for (const { at, state } of run.events) {
        assert.equal(lessonSnapshot(run, at), state);
        assert.equal(
          state.lanes.reduce((n, l) => n + l.received, 0),
          state.returned +
            (state.current?.rows.length ?? 0) +
            state.notReturned.length,
        );
      }
    }
  }
});

test("invalid settings and inconsistent or incomplete recordings fail explicitly", () => {
  assert.throws(
    () => coalesceQuery({ partitions: 1, fetch: null }),
    /Partitions/,
  );
  const { sql, options } = coalesceQuery(DEFAULT_COALESCE);
  const original = runDataFusion(sql, options);
  for (const edit of [
    (r: typeof original) => {
      r.engineVersion = undefined;
    },
    (r: typeof original) => {
      r.nodes[1].children = [];
    },
    (r: typeof original) => {
      r.nodes[1].partitions = 2;
    },
    (r: typeof original) => {
      completedPolls(r)[0].partition = 1;
    },
    (r: typeof original) => {
      completedPolls(r)[0].result = "end";
    },
    (r: typeof original) => {
      completedPolls(r)[1].rows!.reverse();
    },
    (r: typeof original) => {
      completedPolls(r)[1].rows!.pop();
    },
    (r: typeof original) => {
      completedPolls(r)[1].result = "error";
    },
    (r: typeof original) => {
      r.events = r.events.filter(
        (e) => !(e.event === "poll" && e.node === 1 && e.result === "end"),
      );
    },
  ]) {
    const recording = structuredClone(original);
    edit(recording);
    assert.throws(
      () => buildCoalesceRun(() => recording, DEFAULT_COALESCE),
      /DataFusion|coalesce|Premature/,
    );
  }
});
