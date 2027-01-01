import test from "node:test";
import assert from "node:assert/strict";
import {
  boundedWindowAggFrame,
  prepareBoundedWindowAgg,
  type BoundedWindowAggPlan,
} from "../../src/core/boundedWindowAggPlan.ts";
import {
  buildBoundedWindowRun,
  WINDOW_FRAMES,
} from "../../src/core/boundedWindowAggRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

const plan: BoundedWindowAggPlan = {
  partitions: 2,
  partitionColumn: "grp",
  orderColumn: "ts",
  valueColumn: "val",
  outputColumn: "win_sum",
  frame: "1-following",
};

const row = (id: string, grp: string, ts: number, val: number | null) => ({
  id,
  cells: { grp, ts, val, tag: `row:${id}` },
  lineage: [`src:${id}`],
});

const stream = () => ({
  batches: [
    [
      {
        id: "b1",
        start: 1,
        at: 2,
        rows: [
          row("A1", "A", 1, 10),
          row("A2", "A", 2, 20),
          row("A3", "A", 3, 30),
        ],
      },
      {
        id: "b2",
        start: 3,
        at: 4,
        rows: [row("A4", "A", 4, 40), row("B1", "B", 1, null)],
      },
    ],
    [],
  ],
  endAt: [6, 1],
});

test("BoundedWindowAgg plan alone has no outputs or progress and rejects invalid plans", () => {
  const frame = boundedWindowAggFrame(prepareBoundedWindowAgg(plan), 0);
  assert.deepEqual(frame.plan, plan);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);
  assert.throws(
    () => prepareBoundedWindowAgg({ ...plan, frame: "range" as never }),
    /frame/i,
  );
  assert.throws(
    () => prepareBoundedWindowAgg({ ...plan, outputColumn: "val" }),
    /collides/i,
  );
  assert.throws(
    () =>
      prepareBoundedWindowAgg({
        ...plan,
        extra: true,
      } as BoundedWindowAggPlan),
    /Unsupported/i,
  );
});

test("BoundedWindowAgg preserves lineage, handles empty partitions, and flushes closed groups before EOF", () => {
  const input = stream();
  const prepared = prepareBoundedWindowAgg(plan, input);
  input.batches[0][0].rows[0].cells.val = 999;

  const at = (time: number) => boundedWindowAggFrame(prepared, time);
  assert.deepEqual(
    at(1).working!.map((w) => w.batch.id),
    ["b1"],
  );
  assert.deepEqual(at(1).snapshot!.ended, [false, true]);
  assert.deepEqual(at(1).snapshot!.outputs, [[], []]);

  const afterFirst = at(2).snapshot!;
  assert.equal(afterFirst.outputs[0].length, 1);
  assert.deepEqual(
    afterFirst.outputs[0][0].rows.map((r) => [
      r.id,
      r.cells.win_sum,
      r.frameIds,
      r.lineage,
    ]),
    [["A1", 30, ["A1", "A2"], ["src:A1"]]],
  );
  assert.deepEqual(
    afterFirst.buffered[0].map((r) => r.id),
    ["A2", "A3"],
  );
  assert.deepEqual(afterFirst.closedGroups[0], []);

  const afterSecond = at(4).snapshot!;
  assert.equal(afterSecond.outputs[0].length, 2);
  assert.deepEqual(
    afterSecond.outputs[0][1].rows.map((r) => [
      r.id,
      r.cells.win_sum,
      r.frameIds,
    ]),
    [
      ["A2", 60, ["A1", "A2", "A3"]],
      ["A3", 90, ["A2", "A3", "A4"]],
      ["A4", 70, ["A3", "A4"]],
    ],
  );
  assert.deepEqual(afterSecond.closedGroups[0], ["A"]);
  assert.deepEqual(
    afterSecond.buffered[0].map((r) => r.id),
    ["B1"],
  );

  const final = at(6).snapshot!;
  assert.equal(final.done, true);
  assert.deepEqual(final.closedGroups[0], ["A", "B"]);
  assert.deepEqual(final.buffered, [[], []]);
  assert.deepEqual(final.retained, [{ kind: "empty" }, { kind: "empty" }]);
  assert.deepEqual(
    final.outputs[0][2].rows.map((r) => [r.id, r.cells.win_sum, r.frameIds]),
    [["B1", null, ["B1"]]],
  );
  assert.deepEqual(at(2).snapshot, afterFirst);
});

test("missing cells, unsorted rows, duplicate IDs, and invalid schedules are rejected", () => {
  const input = stream();
  const check = () => prepareBoundedWindowAgg(plan, input);
  delete input.batches[1];
  assert.throws(check, /partition/i);
  input.batches[1] = [];
  input.endAt[0] = 3;
  assert.throws(check, /end/i);
  input.endAt[0] = 6;
  input.batches[0][1].id = "b1";
  assert.throws(check, /batch ID/i);
  input.batches[0][1].id = "b2";
  input.batches[0][1].rows[0].id = "A1";
  assert.throws(check, /row ID/i);
  input.batches[0][1].rows[0].id = "A4";
  Reflect.deleteProperty(input.batches[0][1].rows[0].cells, "val");
  assert.throws(check, /val/);
  input.batches[0][1].rows[0].cells.val = 40;
  input.batches[0][1].rows[0].cells.ts = 1;
  assert.throws(check, /sorted/i);
  assert.throws(
    () => boundedWindowAggFrame(prepareBoundedWindowAgg(plan), NaN),
    /time/i,
  );
});

test("BoundedWindowAgg model matches DataFusion 56 recorded batches and sums across all 6 configurations", () => {
  for (const partitions of [1, 2] as const) {
    for (const frame of WINDOW_FRAMES) {
      const run = buildBoundedWindowRun(runDataFusion, { frame, partitions });
      const prepared = prepareBoundedWindowAgg(
        {
          partitions,
          partitionColumn: "grp",
          orderColumn: "ts",
          valueColumn: "val",
          outputColumn: "win_sum",
          frame,
        },
        {
          batches: run.inputs.map((part, p) =>
            part.map((batch, i) => ({
              id: `${p}:${i}`,
              at: i + 1,
              rows: batch.map((r) => row(r.id, r.grp, r.ts, r.val)),
            })),
          ),
          endAt: run.inputs.map((part) => part.length + 1),
        },
      );
      const final = boundedWindowAggFrame(
        prepared,
        prepared.run!.duration,
      ).snapshot!;
      const recorded = lessonSnapshot(run, run.time);
      assert.deepEqual(
        final.outputs.map((part) =>
          part.map((batch) =>
            batch.rows.map((r) => ({
              id: r.id,
              winSum: r.cells.win_sum,
              frameIds: r.frameIds,
            })),
          ),
        ),
        recorded.lanes.map((lane) =>
          lane.output.map((batch) =>
            batch.map((r) => ({
              id: r.id,
              winSum: r.winSum,
              frameIds: r.frameIds,
            })),
          ),
        ),
        `Mismatch for partitions=${partitions}, frame=${frame}`,
      );
    }
  }
});
