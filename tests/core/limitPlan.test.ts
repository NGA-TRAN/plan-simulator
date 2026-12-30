import assert from "node:assert/strict";
import test from "node:test";
import {
  limitFrame,
  prepareLimit,
  type LimitPlan,
} from "../../src/core/limitPlan.ts";
import { buildLimitRun } from "../../src/core/limitRecording.ts";
import native from "../../fixtures/limit/datafusion-56.0.json" with { type: "json" };
import { runDataFusion } from "./dataFusion.ts";

const local: LimitPlan = { kind: "local", partitions: 3, skip: 0, fetch: 2 };
const global: LimitPlan = { kind: "global", partitions: 1, skip: 1, fetch: 3 };
const row = (id: string) => ({
  id,
  cells: { amount: null, value: 42, label: "same" },
  lineage: [`source:${id}`],
});
const part = () => [
  { id: "first", start: 1, at: 2, rows: [row("1"), row("2")] },
  { id: "second", start: 2, at: 4, rows: [row("3"), row("4"), row("5")] },
  { id: "third", start: 4, at: 5, rows: [row("6")] },
];

test("limit plans require valid physical settings; no supplied stream is not EOF", () => {
  for (const plan of [local, global]) {
    const frame = limitFrame(prepareLimit(plan), 0);
    assert.equal(frame.snapshot, undefined);
    assert.equal(frame.working, undefined);
    assert.deepEqual(frame.plan, plan);
  }
  assert.throws(() => prepareLimit({ ...local, skip: 1 }), /skip/i);
  assert.throws(() => prepareLimit({ ...local, fetch: null }), /fetch/i);
  assert.throws(() => prepareLimit({ ...global, partitions: 2 }), /partition/i);
  assert.throws(() => prepareLimit({ ...global, skip: -1 }), /skip/i);
  assert.throws(() => prepareLimit({ ...global, fetch: 1.5 }), /fetch/i);
  assert.throws(
    () => prepareLimit(global, { batches: [part()], endAt: [4] }),
    /end/i,
  );
  assert.throws(() => limitFrame(prepareLimit(global), NaN), /time/i);
});

test("local stops exactly at a batch boundary while short and empty partitions wait for their own EOF", () => {
  const input = {
    batches: [part(), [{ id: "short", at: 1, rows: [row("7")] }], []],
    endAt: [9, 4, 1],
  };
  const prepared = prepareLimit(local, input);
  assert.equal(prepared.run!.duration, 4);
  const at = (time: number) => limitFrame(prepared, time);
  assert.deepEqual(
    at(1).working!.map((w) => w.batch.id),
    ["first"],
  );
  const early = at(2).snapshot!;
  assert.deepEqual(early.ended, [true, false, true]);
  assert.deepEqual(early.inputEnded, [false, false, true]);
  assert.deepEqual(at(3).working, []);
  const end = at(10).snapshot!;
  assert.equal(end.done, true);
  assert.deepEqual(end.inputEnded, [false, true, true]);
  assert.deepEqual(
    end.reads.map((l) => l.length),
    [1, 1, 0],
  );
  assert.deepEqual(
    end.outputs.map((l) => l.flatMap((b) => b.rows)),
    [[row("1"), row("2")], [row("7")], []],
  );
  assert.deepEqual(at(2).snapshot, early);
});

test("global keeps batch and row identities across both slices and never requests the next batch", () => {
  const batches = [part()];
  const prepared = prepareLimit(global, { batches, endAt: [6] });
  batches[0][0].rows[1].cells.value = 0;
  const end = limitFrame(prepared, 4).snapshot!;
  assert.deepEqual(end.outputs, [
    [
      { id: "first", at: 2, rows: [row("2")] },
      { id: "second", at: 4, rows: [row("3"), row("4")] },
    ],
  ]);
  assert.deepEqual(
    end.reads[0].map((b) => b.rows.length),
    [2, 3],
  );
  assert.deepEqual(end.skipped, [1]);
  assert.deepEqual(end.inputEnded, [false]);
  assert.equal(end.done, true);
});

test("skip spans reads even with zero fetch; empty batches behave differently inside poll_and_skip", () => {
  const empty = { id: "empty", at: 2, rows: [] };
  const [first, second, third] = part();
  const input = { batches: [[first, empty, second, third]], endAt: [7] };
  const at = (skip: number, fetch: number | null) =>
    limitFrame(prepareLimit({ ...global, skip, fetch }, input), 7).snapshot!;
  assert.deepEqual(
    at(0, null).outputs[0].map((b) => b.id),
    ["first", "empty", "second", "third"],
  );
  assert.deepEqual(
    at(2, null).outputs[0].map((b) => b.id),
    ["second", "third"],
  );
  assert.equal(at(3, 0).reads[0].length, 3);
  assert.deepEqual(at(3, 0).outputs, [[]]);
  assert.deepEqual(at(3, 0).inputEnded, [false]);
  assert.deepEqual(at(8, 0).inputEnded, [true]);
  assert.deepEqual(at(8, 0).skipped, [6]);
  empty.at = 3;
  second.start = 3;
  assert.deepEqual(
    at(2, null).outputs[0].map((b) => b.id),
    ["empty", "second", "third"],
  );
});

test("DF56 model agrees with WASM and native limit reads, ends and returned slices per partition", () => {
  for (const { lanes, kind, ...settings } of native.limits) {
    assert.ok(kind === "global" || kind === "local");
    const plan: LimitPlan = { kind, ...settings };
    const run = buildLimitRun(runDataFusion, plan);
    const batches = run.supplied.map((part, p) =>
      part.map((batch, i) => ({
        id: `${p}:${i}`,
        at: i,
        rows: batch.map((id) => row(String(id))),
      })),
    );
    const prep = prepareLimit(plan, {
      batches,
      endAt: batches.map((l) => l.length),
    });
    const end = limitFrame(prep, prep.run!.duration).snapshot!;
    const actual = end.outputs.map((part, p) => ({
      read: end.reads[p].length,
      inputEnded: end.inputEnded[p],
      batches: part.map((b) => b.rows.map((r) => Number(r.id))),
    }));
    assert.deepEqual(actual, lanes);
    assert.deepEqual(
      actual,
      run.events.at(-1)!.state.lanes.map(({ read, inputEnded }, p) => ({
        read,
        inputEnded,
        batches: run.outputs[p].map((b) => b.ids.map(Number)),
      })),
    );
  }
});
