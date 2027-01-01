import assert from "node:assert/strict";
import test from "node:test";
import {
  boundedWindowQuery,
  buildBoundedWindowRun,
  DEFAULT_BOUNDED_WINDOW,
  WINDOW_FRAMES,
  type BoundedWindowConfig,
} from "../../src/core/boundedWindowAggRecording.ts";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

test("default sliding window emits batches before EOF and prunes closed groups", () => {
  const run = buildBoundedWindowRun(runDataFusion, DEFAULT_BOUNDED_WINDOW);
  assert.equal(run.version, "56.0.0");
  assert.equal(run.inputs.length, 1);
  assert.equal(run.inputs[0].length, 3);

  const firstOutput = run.events.find((e) => e.kind === "output");
  const secondInput = run.events.filter((e) => e.kind === "input")[1];
  const inputEnd = run.events.find((e) => e.kind === "input end");
  assert.ok(firstOutput && secondInput && inputEnd);
  assert.ok(
    firstOutput.at < secondInput.at,
    "first output batch should emit before second input batch is read",
  );
  assert.ok(
    firstOutput.at < inputEnd.at,
    "first output batch should emit before input EOF",
  );

  const afterFirst = lessonSnapshot(run, firstOutput.at).lanes[0];
  assert.equal(afterFirst.emittedRows, 3);
  assert.deepEqual(
    afterFirst.output[0].map((r) => [r.id, r.winSum]),
    [
      ["A1", 10],
      ["A2", 30],
      ["A3", 60],
    ],
  );
  assert.equal(afterFirst.retained.kind, "sliding");
  if (afterFirst.retained.kind === "sliding") {
    assert.equal(afterFirst.retained.grp, "A");
    assert.deepEqual(
      afterFirst.retained.rows.map((r) => r.id),
      ["A2", "A3"],
    );
  }

  const secondOutput = run.events.filter((e) => e.kind === "output")[1];
  const afterSecond = lessonSnapshot(run, secondOutput.at).lanes[0];
  assert.deepEqual(afterSecond.closedGroups, ["A"]);
  assert.deepEqual(
    afterSecond.output[1].map((r) => [r.id, r.winSum]),
    [
      ["A4", 90],
      ["A5", 120],
      ["B1", 5],
    ],
  );
  assert.equal(afterSecond.retained.kind, "sliding");
  if (afterSecond.retained.kind === "sliding") {
    assert.equal(afterSecond.retained.grp, "B");
    assert.deepEqual(
      afterSecond.retained.rows.map((r) => r.id),
      ["B1"],
    );
  }

  const end = lessonSnapshot(run, run.time);
  assert.equal(end.status, "complete");
  assert.deepEqual(
    end.lanes[0].output[2].map((r) => [r.id, r.winSum]),
    [
      ["B2", 5],
      ["B3", 30],
      ["B4", 40],
    ],
  );
  assert.deepEqual(end.lanes[0].retained, { kind: "empty" });
});

test("running aggregate emits incrementally and keeps only scalar accumulator state", () => {
  const run = buildBoundedWindowRun(runDataFusion, {
    frame: "running",
    partitions: 1,
  });
  const outputs = run.events.filter((e) => e.kind === "output");
  assert.equal(outputs.length, 3);

  const afterFirst = lessonSnapshot(run, outputs[0].at).lanes[0];
  assert.deepEqual(afterFirst.retained, {
    kind: "running",
    grp: "A",
    sum: 60,
    count: 3,
  });

  const end = lessonSnapshot(run, run.time).lanes[0];
  assert.deepEqual(
    end.output.flat().map((r) => [r.id, r.winSum]),
    [
      ["A1", 10],
      ["A2", 30],
      ["A3", 60],
      ["A4", 100],
      ["A5", 150],
      ["B1", 5],
      ["B2", 5],
      ["B3", 30],
      ["B4", 45],
    ],
  );
});

test("1-following frame holds lookahead tail, flushes on group change, and finishes at EOF", () => {
  const run = buildBoundedWindowRun(runDataFusion, {
    frame: "1-following",
    partitions: 1,
  });
  const outputs = run.events.filter((e) => e.kind === "output");
  const inputEnd = run.events.find((e) => e.kind === "input end")!;
  assert.equal(outputs.length, 4);
  assert.ok(outputs[0].at < inputEnd.at);
  assert.ok(outputs[3].at > inputEnd.at);

  const afterFirst = lessonSnapshot(run, outputs[0].at).lanes[0];
  assert.deepEqual(
    afterFirst.output[0].map((r) => [r.id, r.winSum]),
    [["A1", 30]],
  );
  assert.equal(afterFirst.retained.kind, "lookahead");
  if (afterFirst.retained.kind === "lookahead") {
    assert.deepEqual(
      afterFirst.retained.waiting.map((r) => r.id),
      ["A2", "A3"],
    );
  }

  const afterSecond = lessonSnapshot(run, outputs[1].at).lanes[0];
  assert.deepEqual(
    afterSecond.output[1].map((r) => [r.id, r.winSum]),
    [
      ["A2", 60],
      ["A3", 90],
      ["A4", 120],
      ["A5", 90],
    ],
  );
  assert.deepEqual(afterSecond.closedGroups, ["A"]);

  const end = lessonSnapshot(run, run.time).lanes[0];
  assert.deepEqual(
    end.output[3].map((r) => [r.id, r.winSum]),
    [
      ["B3", 40],
      ["B4", 40],
    ],
  );
});

test("all frame and partition combinations conserve rows and match expected window sums", () => {
  for (const frame of WINDOW_FRAMES) {
    for (const partitions of [1, 2] as const) {
      const config: BoundedWindowConfig = { frame, partitions };
      const run = buildBoundedWindowRun(runDataFusion, config);
      const end = lessonSnapshot(run, run.time);
      assert.equal(end.status, "complete");
      assert.equal(end.lanes.length, partitions);
      const allOutput = end.lanes.flatMap((lane) => lane.output.flat());
      assert.equal(allOutput.length, 9);
      assert.deepEqual(allOutput.map((r) => r.id).sort(), [
        "A1",
        "A2",
        "A3",
        "A4",
        "A5",
        "B1",
        "B2",
        "B3",
        "B4",
      ]);
      for (const lane of end.lanes) {
        assert.equal(lane.inputEnded, true);
        assert.equal(lane.ended, true);
        assert.equal(lane.readRows, lane.emittedRows);
      }
    }
  }
});

test("rejects invalid settings, missing BoundedWindowAggExec, wrong sums, and truncated recordings", () => {
  assert.throws(
    () =>
      boundedWindowQuery({
        frame: "2-preceding",
        partitions: 3 as 1 | 2,
      }),
    /Partitions/,
  );
  assert.throws(
    () =>
      boundedWindowQuery({
        frame: "unknown" as BoundedWindowConfig["frame"],
        partitions: 1,
      }),
    /frame/i,
  );

  const { sql, options } = boundedWindowQuery(DEFAULT_BOUNDED_WINDOW);
  const original = runDataFusion(sql, options);
  const windowNode = original.nodes.find(
    (n) => n.name === "BoundedWindowAggExec",
  )!;
  const winCol = Object.keys(
    completedPolls(original).find(
      (p) => p.node === windowNode.node && p.result === "batch",
    )!.rows![0],
  ).find((k) => k.startsWith("sum("))!;

  const badEdits: ((r: typeof original) => void)[] = [
    (r) => {
      r.engineVersion = "55.2.0";
    },
    (r) => {
      r.nodes[windowNode.node].name = "WindowAggExec";
    },
    (r) => {
      r.nodes[windowNode.node].partitions = 2;
    },
    (r) => {
      r.nodes[windowNode.node].children = [];
    },
    (r) => {
      const firstOut = completedPolls(r).find(
        (p) => p.node === windowNode.node && p.result === "batch",
      )!;
      firstOut.rows![0][winCol] = "999";
    },
    (r) => {
      const firstOut = completedPolls(r).find(
        (p) => p.node === windowNode.node && p.result === "batch",
      )!;
      firstOut.rows!.reverse();
    },
    (r) => {
      const firstOut = completedPolls(r).find(
        (p) => p.node === windowNode.node && p.result === "batch",
      )!;
      firstOut.result = "error";
      firstOut.error = "simulated failure";
    },
    (r) => {
      r.events = r.events.filter(
        (e) =>
          !(
            e.event === "poll" &&
            e.node === windowNode.node &&
            e.result === "end"
          ),
      );
    },
  ];

  for (const edit of badEdits) {
    const mutated = structuredClone(original);
    edit(mutated);
    assert.throws(
      () => buildBoundedWindowRun(() => mutated, DEFAULT_BOUNDED_WINDOW),
      /DataFusion|BoundedWindowAggExec|window|Incomplete|failed|order/i,
    );
  }
});
