import assert from "node:assert/strict";
import test from "node:test";
import {
  coalescePartitionsFrame,
  prepareCoalescePartitions,
} from "../../src/core/coalescePartitionsPlan.ts";
import {
  buildCoalesceRun,
  coalesceQuery,
} from "../../src/core/coalescePartitionsRecording.ts";
import native from "../../fixtures/coalescePartitions/datafusion-56.0.json" with { type: "json" };
import { runDataFusion } from "./dataFusion.ts";

const plan = { partitions: 3, fetch: null };
const row = (id: string) => ({
  id,
  cells: { key: 7, label: `item ${id}`, missing: null },
  lineage: [`left:${id}`, `right:${id}`],
});
const stream = () => ({
  batches: [
    [
      { id: "a", start: 1, at: 2, rows: [row("1"), row("2")] },
      { id: "b", at: 2, rows: [row("3")] },
    ],
    [
      { id: "c", at: 2, rows: [row("4")] },
      { id: "d", start: 2, at: 4, rows: [] },
    ],
    [],
  ],
  order: ["c", "a", "b", "d"],
  endAt: [3, 6, 1],
});

test("gather plan has no execution; ambiguous or impossible orders are rejected", () => {
  const frame = coalescePartitionsFrame(prepareCoalescePartitions(plan), 0);
  assert.deepEqual(frame.plan, plan);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);
  assert.throws(
    () => prepareCoalescePartitions({ ...plan, partitions: 0 }),
    /partition/i,
  );
  assert.throws(
    () => prepareCoalescePartitions({ ...plan, fetch: -1 }),
    /fetch/i,
  );
  for (const order of [
    undefined,
    ["a"],
    ["a", "a", "c", "d"],
    ["c", "b", "a", "d"],
    ["c", "d", "a", "b"],
    ["a", "b", "x", "d"],
  ])
    assert.throws(
      () => prepareCoalescePartitions(plan, { ...stream(), order }),
      /order/i,
    );
  assert.throws(
    () => coalescePartitionsFrame(prepareCoalescePartitions(plan), -1),
    /time/i,
  );
});

test("host orders simultaneous batches; gather retains source, lineage, empty batches and independent ends", () => {
  const input = stream();
  const prepared = prepareCoalescePartitions(plan, input);
  input.batches[0][0].rows[0].cells.key = 8;
  const at = (time: number) => coalescePartitionsFrame(prepared, time);
  assert.equal(at(1).working![0].batch.id, "a");
  assert.deepEqual(at(1).snapshot!.outputs, [[]]);
  const early = at(2).snapshot!;
  assert.deepEqual(early.inputEnded, [false, false, true]);
  assert.deepEqual(
    early.outputs[0].map((b) => [b.source, b.id]),
    [
      [1, "c"],
      [0, "a"],
      [0, "b"],
    ],
  );
  assert.deepEqual(early.outputs[0][1].rows, [row("1"), row("2")]);
  assert.equal(at(4).snapshot!.done, false);
  assert.deepEqual(at(4).snapshot!.outputs[0][3].rows, []);
  assert.equal(at(6).snapshot!.done, true);
  assert.deepEqual(at(2).snapshot, early);
});

test("gather releases a sliced batch immediately; an exact fetch can read once more only if ready", () => {
  for (const fetch of [1, 2, 3]) {
    const prep = prepareCoalescePartitions({ ...plan, fetch }, stream());
    assert.equal(prep.run!.duration, 2);
    const frame = coalescePartitionsFrame(prep, 5);
    const end = frame.snapshot!;
    assert.equal(end.done, true);
    assert.deepEqual(end.inputEnded, [false, false, true]);
    assert.deepEqual(
      end.reads.map((l) => l.map((b) => b.id)),
      [fetch === 3 ? ["a", "b"] : ["a"], ["c"], []],
    );
    assert.deepEqual(
      end.outputs[0].flatMap((b) => b.rows),
      [row("4"), row("1"), row("2")].slice(0, fetch),
    );
    assert.deepEqual(coalescePartitionsFrame(prep, 3).working, []);
  }
  const input = {
    batches: [
      [
        { id: "x", at: 0, rows: [row("1")] },
        { id: "y", at: 2, rows: [row("2")] },
      ],
    ],
    endAt: [4],
  };
  for (const fetch of [0, 1]) {
    const prep = prepareCoalescePartitions({ partitions: 1, fetch }, input);
    const end = coalescePartitionsFrame(prep, 0).snapshot!;
    assert.equal(end.done, true);
    assert.equal(end.reads[0].length, 1);
    assert.equal(end.outputs[0].length, fetch);
    assert.deepEqual(end.inputEnded, [false]);
  }
});

test("DF56 gather matches WASM slices in its supplied order and native multisets without fetch", () => {
  for (const { partitions, fetch, batches: expected } of native) {
    assert.ok(fetch === null || fetch === 4 || fetch === 5);
    const config = { partitions, fetch } as const;
    const run = buildCoalesceRun(runDataFusion, config);
    const batches = coalesceQuery(config).inputs.map((part, p) =>
      part.map((batch, i) => ({
        id: `${p}:${i + 1}`,
        at: 0,
        rows: batch.map((r) => row(String(r.id))),
      })),
    );
    const order = run.inputs
      .flat()
      .sort((a, b) => a.at - b.at)
      .map((b) => `${b.source}:${b.number}`);
    for (const { id } of batches.flat())
      if (!order.includes(id)) order.push(id);
    const prepared = prepareCoalescePartitions(config, {
      batches,
      order,
      endAt: batches.map(() => 1),
    });
    const end = coalescePartitionsFrame(
      prepared,
      prepared.run!.duration,
    ).snapshot!;
    const actual = end.outputs[0].map((b) => b.rows.map((r) => Number(r.id)));
    assert.deepEqual(
      actual,
      run.outputs.map((b) => b.ids.map(Number)),
    );
    assert.deepEqual(
      end.reads.map((l) => l.length),
      run.inputs.map((l) => l.length),
    );
    if (fetch === null)
      assert.deepEqual(actual.flat().sort(), expected.flat().sort());
  }
});
