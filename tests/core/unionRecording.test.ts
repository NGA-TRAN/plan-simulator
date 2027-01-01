import assert from "node:assert/strict";
import test from "node:test";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import {
  buildUnionRun,
  DEFAULT_UNION,
  unionQuery,
} from "../../src/core/unionRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("default 2+1 union maps three output partitions directly to input partitions without merging", () => {
  const run = buildUnionRun(runDataFusion, DEFAULT_UNION);
  assert.equal(run.version, "56.0.0");
  assert.equal(run.lanes.length, 3);
  assert.deepEqual(
    run.lanes.map((l) => ({
      output: l.outputPartition,
      input: l.inputName,
      local: l.inputPartition,
    })),
    [
      { output: 0, input: "A", local: 0 },
      { output: 1, input: "A", local: 1 },
      { output: 2, input: "B", local: 0 },
    ],
  );
  assert.deepEqual(
    run.outputs.map((batches) => batches.map((b) => b.ids)),
    [[["1", "2"], ["3"]], [["4", "5"]], [["10", "11", "12"]]],
  );
  // Shorter lanes P1 and P2 finish before P0 finishes its second batch.
  const mid = lessonSnapshot(run, 3.2);
  assert.equal(mid.lanes[0].ended, false);
  assert.equal(mid.lanes[1].ended, true);
  assert.equal(mid.lanes[2].ended, true);
  assert.equal(mid.status, "running");

  const end = lessonSnapshot(run, run.time);
  assert.equal(end.status, "complete");
  assert.deepEqual(
    end.lanes.map((l) => l.returned),
    [3, 2, 3],
  );
});

test("all partition and input-count combinations conserve rows and map partitions cumulatively", () => {
  for (const inputA of [1, 2]) {
    for (const inputB of [1, 2]) {
      for (const inputC of [0, 1]) {
        const config = { inputA, inputB, inputC };
        const run = buildUnionRun(runDataFusion, config);
        const totalPartitions = inputA + inputB + inputC;
        assert.equal(run.lanes.length, totalPartitions);

        // Verify cumulative partition mapping.
        for (let p = 0; p < inputA; p++) {
          assert.equal(run.lanes[p].inputIndex, 0);
          assert.equal(run.lanes[p].inputPartition, p);
        }
        for (let p = 0; p < inputB; p++) {
          assert.equal(run.lanes[inputA + p].inputIndex, 1);
          assert.equal(run.lanes[inputA + p].inputPartition, p);
        }
        if (inputC === 1) {
          assert.equal(run.lanes[inputA + inputB].inputIndex, 2);
          assert.equal(run.lanes[inputA + inputB].inputPartition, 0);
        }

        // Empty B.P1 stays waiting until its input end, then confirms empty.
        if (inputB === 2) {
          const emptyLane = inputA + 1;
          const beforeEnd = lessonSnapshot(run, 0.2);
          assert.equal(beforeEnd.lanes[emptyLane].inputEnded, false);
          assert.equal(beforeEnd.lanes[emptyLane].ended, false);
          const end = lessonSnapshot(run, run.time);
          assert.equal(end.lanes[emptyLane].inputEnded, true);
          assert.equal(end.lanes[emptyLane].ended, true);
          assert.equal(end.lanes[emptyLane].received, 0);
          assert.equal(end.lanes[emptyLane].returned, 0);
        }

        // Verify snapshots and row conservation at every event.
        for (const { at, state } of run.events) {
          assert.equal(lessonSnapshot(run, at), state);
          for (const lane of state.lanes) {
            assert.equal(
              lane.received,
              lane.returned + (lane.current?.rows.length ?? 0),
            );
          }
        }
      }
    }
  }
});

test("invalid settings and mismatched, corrupted or truncated recordings fail explicitly", () => {
  for (const bad of [
    { inputA: 0, inputB: 1, inputC: 0 },
    { inputA: 3, inputB: 1, inputC: 0 },
    { inputA: 2, inputB: 0, inputC: 0 },
    { inputA: 2, inputB: 3, inputC: 0 },
    { inputA: 2, inputB: 1, inputC: 2 },
    { inputA: 1.5, inputB: 1, inputC: 0 },
  ]) {
    assert.throws(() => unionQuery(bad), /Input/);
  }

  const { sql, options } = unionQuery(DEFAULT_UNION);
  const original = runDataFusion(sql, options);
  for (const edit of [
    (r: typeof original) => {
      r.engineVersion = undefined;
    },
    (r: typeof original) => {
      r.nodes[2].name = "CoalescePartitionsExec";
    },
    (r: typeof original) => {
      r.nodes[2].partitions = 2;
    },
    (r: typeof original) => {
      r.nodes[2].children = [0];
    },
    (r: typeof original) => {
      r.nodes.pop();
    },
    (r: typeof original) => {
      completedPolls(r)[0].result = "error";
      completedPolls(r)[0].error = "synthetic failure";
    },
    (r: typeof original) => {
      // Swap output batch before its input batch.
      const polls = completedPolls(r);
      const firstBatch = r.events.indexOf(polls[0]);
      const secondBatch = r.events.indexOf(polls[1]);
      [r.events[firstBatch], r.events[secondBatch]] = [
        r.events[secondBatch],
        r.events[firstBatch],
      ];
    },
    (r: typeof original) => {
      completedPolls(r)[1].rows!.reverse();
    },
    (r: typeof original) => {
      completedPolls(r)[1].rows!.pop();
    },
    (r: typeof original) => {
      completedPolls(r)[0].result = "end";
    },
    (r: typeof original) => {
      r.events = r.events.filter(
        (e) =>
          !(
            e.event === "poll" &&
            e.node === 2 &&
            e.partition === 2 &&
            e.result === "end"
          ),
      );
    },
  ]) {
    const recording = structuredClone(original);
    edit(recording);
    assert.throws(
      () => buildUnionRun(() => recording, DEFAULT_UNION),
      /DataFusion|UnionExec|union|Premature|Incomplete|Unexpected/i,
    );
  }
});
