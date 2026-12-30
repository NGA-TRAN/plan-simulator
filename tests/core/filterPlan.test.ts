import test from "node:test";
import assert from "node:assert/strict";
import {
  filterFrame,
  prepareFilter,
  type FilterPlan,
} from "../../src/core/filterPlan.ts";
import { buildFilterRun, DEFAULT_FILTER } from "../../src/core/filter.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

const plan: FilterPlan = {
  partitions: 2,
  column: "amount",
  comparison: ">=",
  threshold: 20,
};
const row = (id: string, amount: number | null) => ({
  id,
  cells: { amount, label: `item ${id}` },
  lineage: [`original:${id}`],
});
const stream = () => ({
  outputBatchSize: 3,
  batches: [
    [
      { id: "a", start: 1, at: 2, rows: [row("1", 20), row("2", null)] },
      { id: "b", start: 2, at: 3, rows: [row("3", 10)] },
      {
        id: "c",
        start: 3,
        at: 4,
        rows: [row("4", 25), row("5", 30), row("6", 30)],
      },
    ],
    [],
  ],
  endAt: [6, 1],
});

test("Filter plan alone has no decisions or progress", () => {
  const frame = filterFrame(prepareFilter(plan), 0);
  assert.deepEqual(frame.plan, plan);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);
  assert.throws(() => prepareFilter({ ...plan, threshold: NaN }), /threshold/i);
  assert.throws(
    () => prepareFilter({ ...plan, comparison: "LIKE" as never }),
    /comparison/i,
  );
});

test("Filter preserves lineage, handles empty partitions and drains pending matches across a rejected batch", () => {
  const input = stream();
  const prepared = prepareFilter(plan, input);
  input.batches[0][0].rows[0].cells.amount = 0;
  const at = (time: number) => filterFrame(prepared, time);
  assert.deepEqual(
    at(1).working!.map((w) => w.batch.id),
    ["a"],
  );
  assert.deepEqual(at(1).snapshot!.ended, [false, true]);
  assert.deepEqual(at(1).snapshot!.decisions, [[], []]);
  const rejected = at(3).snapshot!;
  assert.deepEqual(rejected.decisions[0], [["TRUE", "UNKNOWN"], ["FALSE"]]);
  assert.deepEqual(rejected.buffered[0], [row("1", 20)]);
  assert.deepEqual(rejected.outputs, [[], []]);
  assert.deepEqual(at(4).snapshot!.outputs[0][0].rows, [
    row("1", 20),
    row("4", 25),
    row("5", 30),
  ]);
  assert.deepEqual(at(4).snapshot!.buffered[0], [row("6", 30)]);
  const final = at(6).snapshot!;
  assert.equal(final.done, true);
  assert.deepEqual(final.outputs[0][1].rows, [row("6", 30)]);
  assert.deepEqual(final.buffered, [[], []]);
  assert.deepEqual(at(3).snapshot, rejected);
});

test("missing cells, duplicate IDs and inconsistent schedules are not empty input or SQL NULL", () => {
  const input = stream();
  const check = () => prepareFilter(plan, input);
  delete input.batches[1];
  assert.throws(check, /partition/i);
  input.batches[1] = [];
  input.endAt[0] = 3;
  assert.throws(check, /end/i);
  input.endAt[0] = 6;
  input.batches[0][1].start = 1;
  assert.throws(check, /schedule/i);
  input.batches[0][1].start = 2;
  input.batches[0][1].id = "a";
  assert.throws(check, /batch ID/i);
  input.batches[0][1].id = "b";
  input.batches[0][1].rows[0].id = "1";
  assert.throws(check, /row ID/i);
  input.batches[0][1].rows[0].id = "3";
  Reflect.deleteProperty(input.batches[0][1].rows[0].cells, "amount");
  assert.throws(check, /amount/);
  assert.throws(() => filterFrame(prepareFilter(plan), NaN), /time/i);
});

test("Filter model matches DataFusion 56 returns per partition, including NULL and no matches", () => {
  for (const partitions of [1, 2]) {
    for (const [comparison, threshold] of [
      [">=", 20],
      [">", 20],
      ["=", 20],
      ["<", 20],
      ["IS NULL", 20],
      [">=", 60],
    ] as const) {
      const run = buildFilterRun(runDataFusion, {
        ...DEFAULT_FILTER,
        partitions,
        comparison,
        threshold,
      });
      const predicate =
        comparison === "IS NULL" ? { comparison } : { comparison, threshold };
      const prepared = prepareFilter(
        { partitions, column: "amount", ...predicate },
        {
          outputBatchSize: 3,
          batches: run.inputs.map((part, p) =>
            part.map((batch, i) => ({
              at: i,
              id: `${p}:${i}`,
              rows: batch.map((r) => row(String(r.id), r.amount)),
            })),
          ),
          endAt: run.inputs.map((part) => part.length),
        },
      );
      const final = filterFrame(prepared, prepared.run!.duration).snapshot!;
      assert.deepEqual(
        final.outputs.map((part) => part.map((b) => b.rows.map((r) => r.id))),
        lessonSnapshot(run, run.time).lanes.map((l) =>
          l.output.map((b) => b.map((r) => String(r.id))),
        ),
      );
    }
  }
});
