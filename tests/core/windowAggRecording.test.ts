import test from "node:test";
import assert from "node:assert/strict";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import {
  buildWindowAggRun,
  DEFAULT_WINDOW_AGG,
  WINDOW_MODES,
  windowAggQuery,
  type WindowAggConfig,
} from "../../src/core/windowAggRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("WindowAggExec rejects invalid config values", () => {
  assert.throws(
    () =>
      buildWindowAggRun(runDataFusion, {
        ...DEFAULT_WINDOW_AGG,
        partitions: 3,
      }),
    /Partitions/,
  );
  assert.throws(
    () =>
      buildWindowAggRun(runDataFusion, {
        mode: "full-sum-all",
        partitions: 2,
      }),
    /SinglePartition|partitions/i,
  );
  assert.throws(
    () =>
      buildWindowAggRun(runDataFusion, {
        mode: "unknown-mode" as WindowAggConfig["mode"],
        partitions: 1,
      }),
    /mode/i,
  );
});

test("WindowAggExec buffers all input batches until EOF before emitting one combined batch", () => {
  const run = buildWindowAggRun(runDataFusion, DEFAULT_WINDOW_AGG);
  assert.equal(run.version, "56.0.0");
  assert.equal(run.operator, "WindowAggExec");
  assert.equal(run.lanes.length, 1);

  const laneInputs = run.inputs[0];
  const laneOutputs = run.outputs[0];
  assert.equal(laneInputs.length, 2);
  assert.equal(laneOutputs.length, 1);
  assert.equal(laneOutputs[0].rows.length, 6);

  // Before input EOF, nothing is returned and buffered rows accumulate.
  const afterFirstInput = lessonSnapshot(run, laneInputs[0].at);
  assert.equal(afterFirstInput.lanes[0].buffered.length, 3);
  assert.equal(afterFirstInput.lanes[0].returned, 0);
  assert.equal(afterFirstInput.lanes[0].inputEnded, false);

  const afterSecondInput = lessonSnapshot(run, laneInputs[1].at);
  assert.equal(afterSecondInput.lanes[0].buffered.length, 6);
  assert.equal(afterSecondInput.lanes[0].returned, 0);
  assert.equal(afterSecondInput.lanes[0].inputEnded, false);

  // Output arrives strictly after input EOF.
  const inputEndEvent = run.events.find(
    (e) => e.partition === 0 && e.kind === "input end",
  );
  assert.ok(inputEndEvent);
  assert.ok(laneOutputs[0].at > inputEndEvent.at);

  const final = lessonSnapshot(run, run.time);
  assert.equal(final.status, "complete");
  assert.equal(final.lanes[0].returned, 6);
  assert.equal(final.lanes[0].ended, true);
  assert.deepEqual(
    laneOutputs[0].rows.map((r) => [r.dept, r.winValue]),
    [
      ["A", "90"],
      ["A", "90"],
      ["A", "90"],
      ["A", "90"],
      ["B", "30"],
      ["B", "30"],
    ],
  );
});

test("WindowAggExec runs across two hash-partitioned lanes independently", () => {
  const run = buildWindowAggRun(runDataFusion, {
    mode: "full-sum-partition",
    partitions: 2,
  });
  assert.equal(run.operator, "WindowAggExec");
  assert.equal(run.lanes.length, 2);

  const allReturned = run.outputs
    .flatMap((batches) => batches.flatMap((b) => b.rows))
    .sort((a, b) => a.id - b.id);
  assert.deepEqual(
    allReturned.map((r) => [r.id, r.dept, r.winValue]),
    [
      [1, "A", "90"],
      [2, "B", "30"],
      [3, "A", "90"],
      [4, "A", "90"],
      [5, "B", "30"],
      [6, "A", "90"],
    ],
  );
  // Each physical partition emits at most one combined batch after its own input EOF.
  for (let p = 0; p < 2; p++) {
    assert.equal(run.outputs[p].length, 1);
    const inEnd = run.events.find(
      (e) => e.partition === p && e.kind === "input end",
    );
    assert.ok(inEnd);
    assert.ok(run.outputs[p][0].at > inEnd.at);
  }
});

test("all WindowAggExec and BoundedWindowAggExec modes validate against DataFusion 56", () => {
  for (const mode of WINDOW_MODES) {
    const partitionChoices = mode.id === "full-sum-all" ? [1] : [1, 2];
    for (const partitions of partitionChoices) {
      const run = buildWindowAggRun(runDataFusion, {
        mode: mode.id,
        partitions,
      });
      assert.equal(run.operator, mode.operator);
      assert.equal(run.lanes.length, partitions);
      const final = lessonSnapshot(run, run.time);
      assert.equal(final.status, "complete");
      const totalOut = final.lanes.reduce((sum, l) => sum + l.returned, 0);
      assert.equal(totalOut, 6);
    }
  }

  // Contrast: BoundedWindowAggExec emits its first batch before input EOF.
  const bounded = buildWindowAggRun(runDataFusion, {
    mode: "bounded-sum-running",
    partitions: 1,
  });
  assert.equal(bounded.operator, "BoundedWindowAggExec");
  assert.equal(bounded.outputs[0].length, 2);
  const inputEnd = bounded.events.find(
    (e) => e.partition === 0 && e.kind === "input end",
  );
  assert.ok(inputEnd);
  assert.ok(bounded.outputs[0][0].at < inputEnd.at);
});

test("empty input ends cleanly with zero output batches", () => {
  const run = buildWindowAggRun((sql, options) => {
    const base = windowAggQuery(DEFAULT_WINDOW_AGG);
    return runDataFusion(sql, {
      ...options,
      tables: {
        sales: {
          ...base.options.tables!.sales,
          partitions: [[]],
        },
      },
    });
  }, DEFAULT_WINDOW_AGG);
  assert.equal(run.outputs[0].length, 0);
  const final = lessonSnapshot(run, run.time);
  assert.equal(final.status, "complete");
  assert.equal(final.lanes[0].returned, 0);
  assert.equal(final.lanes[0].inputEnded, true);
  assert.equal(final.lanes[0].ended, true);
});

test("rejects plans missing WindowAggExec, wrong values, premature output, and truncated recordings", () => {
  const mutated = (mutate: (trace: ReturnType<typeof runDataFusion>) => void) =>
    buildWindowAggRun((sql, options) => {
      const trace = runDataFusion(sql, options);
      mutate(trace);
      return trace;
    }, DEFAULT_WINDOW_AGG);

  // Wrong engine version
  assert.throws(
    () =>
      mutated((trace) => {
        trace.engineVersion = "55.2.0";
      }),
    /56\.0\.0/,
  );

  // Plan does not contain WindowAggExec
  assert.throws(
    () =>
      mutated((trace) => {
        const w = trace.nodes.find((n) => n.name === "WindowAggExec")!;
        w.name = "BoundedWindowAggExec";
      }),
    /WindowAggExec/,
  );

  // Corrupted window output value
  assert.throws(
    () =>
      mutated((trace) => {
        const w = trace.nodes.find((n) => n.name === "WindowAggExec")!;
        for (const event of trace.events) {
          if (
            event.event === "poll" &&
            event.node === w.node &&
            event.rows?.length
          ) {
            const winCol = Object.keys(event.rows[0]).find(
              (k) => !["id", "dept", "amount"].includes(k),
            )!;
            event.rows[0][winCol] = "999";
          }
        }
      }),
    /Unexpected window output/i,
  );

  // Truncated recording missing output end
  assert.throws(
    () =>
      mutated((trace) => {
        const w = trace.nodes.find((n) => n.name === "WindowAggExec")!;
        trace.events = trace.events.filter(
          (e) =>
            !(e.event === "poll" && e.node === w.node && e.result === "end"),
        );
      }),
    /Incomplete/i,
  );

  // Premature WindowAggExec output before input EOF
  assert.throws(
    () =>
      mutated((trace) => {
        const w = trace.nodes.find((n) => n.name === "WindowAggExec")!;
        const child = w.children[0];
        const outIdx = trace.events.findIndex(
          (e) =>
            e.event === "poll" && e.node === w.node && e.result === "batch",
        );
        const inEndIdx = trace.events.findIndex(
          (e) => e.event === "poll" && e.node === child && e.result === "end",
        );
        const [outEvent] = trace.events.splice(outIdx, 1);
        trace.events.splice(inEndIdx, 0, outEvent);
      }),
    /before input end/i,
  );
});
