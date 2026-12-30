import assert from "node:assert/strict";
import test from "node:test";
import native from "../../fixtures/operators/datafusion-55.2.json" with { type: "json" };
import {
  BufferMachine,
  DEFAULT_BUFFER,
  bufferUsage,
} from "../../src/core/buffer.ts";
import { bufferFrame, prepareBuffer } from "../../src/core/bufferPlan.ts";
import { lessonSnapshot, runLesson } from "../../src/core/lessonTrace.ts";

const plan = { capacity: 10, partitions: 3 };
const row = (id: string) => ({
  id,
  cells: { value: null },
  lineage: [`src:${id}`],
});
const stream = () => ({
  batches: [
    [
      { id: "a", at: 1, bytes: 3, rows: [row("1"), row("2")] },
      { id: "b", at: 2, bytes: 7, rows: [row("3")] },
      { id: "c", at: 3, bytes: 14, rows: [] },
      { id: "d", start: 3, at: 4, bytes: 1, rows: [row("4")] },
    ],
    [{ id: "e", start: 1, at: 3, bytes: 10, rows: [row("5")] }],
    [],
  ],
  endAt: [5, 6, 2],
  demandAt: [[5, 7, 8, 10], [0, 4], [1]],
});

test("Buffer plan alone has no progress, demand or duration", () => {
  const prepared = prepareBuffer(plan);
  assert.equal(prepared.run, undefined);
  const frame = bufferFrame(prepared, 123);
  assert.deepEqual(frame.plan, plan);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);
  for (const capacity of [-1, 1.5, 2 ** 32])
    assert.throws(() => prepareBuffer({ ...plan, capacity }), /capacity/i);
  assert.throws(() => prepareBuffer({ ...plan, partitions: 0 }), /partition/i);
  assert.throws(() => bufferFrame(prepared, Infinity), /time/i);
});

test("Buffer holds one batch through multiple releases and drains independently on host demand", () => {
  const input = stream();
  const prepared = prepareBuffer(plan, input);
  input.batches[0][0].rows.length = 0;
  input.demandAt[0][0] = 0;
  const at = (time: number) => bufferFrame(prepared, time);
  assert.equal(prepared.run!.duration, 10);
  assert.deepEqual(
    at(1).working!.map((w) => w.batch.id),
    ["e"],
  );
  assert.deepEqual(at(1).snapshot!.consumerPending, [false, true, true]);
  assert.deepEqual(at(2).snapshot!.ended, [false, false, true]);
  assert.deepEqual(at(3).snapshot!.consumerPending, [false, false, false]);
  assert.deepEqual(at(3.5).working, []);
  const blocked = at(5).snapshot!;
  assert.deepEqual(blocked.consumerPending, [false, true, false]);
  assert.deepEqual(blocked.produced, [3, 1, 0]);
  assert.deepEqual(blocked.waiting, [true, false, false]);
  assert.deepEqual(blocked.inputEnded, [false, false, true]);
  assert.deepEqual(
    blocked.queues[0].map((b) => b.id),
    ["b"],
  );
  assert.equal(blocked.inFlight[0]?.id, "c");
  assert.deepEqual(blocked.usage[0], {
    queuedBytes: 7,
    heldBytes: 14,
    residentBytes: 21,
    charged: 7,
    free: 3,
    heldCost: 10,
  });
  assert.deepEqual(blocked.outputs[1], [
    { id: "e", at: 3, bytes: 10, rows: [row("5")] },
  ]);
  const resumed = at(7).snapshot!;
  assert.deepEqual(resumed.ended, [false, true, true]);
  assert.equal(resumed.usage[0].charged, 10);
  assert.equal(resumed.inFlight[0]?.id, "d");
  assert.equal(at(8).snapshot!.inputEnded[0], true);
  assert.equal(at(8).snapshot!.done, false);
  const final = at(10).snapshot!;
  assert.equal(final.done, true);
  assert.deepEqual(final.queues, [[], [], []]);
  assert.deepEqual(final.outputs[0], [
    { id: "a", at: 5, bytes: 3, rows: [row("1"), row("2")] },
    { id: "b", at: 7, bytes: 7, rows: [row("3")] },
    { id: "c", at: 8, bytes: 14, rows: [] },
    { id: "d", at: 10, bytes: 1, rows: [row("4")] },
  ]);
  assert.deepEqual(at(5).snapshot, blocked);
});

test("Buffer never invents demand, even past the end of the supplied schedule", () => {
  const input = stream();
  input.demandAt[0] = [];
  const blocked = bufferFrame(prepareBuffer(plan, input), 100).snapshot!;
  assert.equal(blocked.inFlight[0]?.id, "c");
  assert.equal(blocked.done, false);
  const full = bufferFrame(
    prepareBuffer({ ...plan, capacity: 0 }, input),
    100,
  ).snapshot!;
  assert.equal(full.usage[0].charged, 0);
  assert.equal(full.queues[0].length, 4);
  assert.equal(full.inputEnded[0], true);
  assert.equal(full.done, false);
  assert.deepEqual(full.outputs[0], []);
});

test("Buffer shared playback matches the standalone example at each supplied boundary", () => {
  const run = runLesson(new BufferMachine(DEFAULT_BUFFER));
  const prepared = prepareBuffer(
    { partitions: 1, capacity: 192 },
    {
      batches: [
        [1, 2, 3, 4, 7, 11].map((at, i) => ({
          id: `P0-B${i + 1}`,
          at,
          bytes: 64,
          rows: [row(`${i}:a`), row(`${i}:b`)],
        })),
      ],
      endAt: [11],
      demandAt: [[6, 10, 14, 18, 22, 26]],
    },
  );
  for (const time of new Set(run.events.map((event) => event.at))) {
    const state = lessonSnapshot(run, time);
    const frame = bufferFrame(prepared, time).snapshot!;
    assert.deepEqual(frame.usage[0], bufferUsage(state, DEFAULT_BUFFER, 0));
    assert.deepEqual(frame.produced, state.produced);
    assert.deepEqual(frame.inputEnded, state.inputEnded);
    assert.deepEqual(frame.waiting, state.waiting);
    assert.deepEqual(
      frame.outputs[0].map((b) => b.id),
      state.outputs[0].map((b) => b.id),
    );
    assert.equal(frame.done, state.status === "complete");
  }
});

test("Buffer rejects missing, inconsistent and ambiguous host events", () => {
  const input = stream();
  const prepare = () => prepareBuffer(plan, input);
  input.demandAt[0] = [1, 0];
  assert.throws(prepare, /demand/i);
  input.demandAt[0] = [NaN];
  assert.throws(prepare, /demand/i);
  delete input.demandAt[0];
  assert.throws(prepare, /demand/i);
  input.demandAt[0] = [];
  input.batches[0][3].bytes = -1;
  assert.throws(prepare, /bytes/i);
  input.batches[0][3].bytes = 1;
  input.batches[1][0].id = "a";
  assert.throws(prepare, /batch ID/i);
  input.batches[1][0].id = "e";
  input.endAt[0] = 3;
  assert.throws(prepare, /end/i);
});

test("Buffer matches native DataFusion 55.2 eager reads and FIFO for all three capacities", () => {
  assert.equal(native.buffer.length, 3);
  for (const c of native.buffer) {
    const batches = Array.from({ length: 6 }, (_, i) => ({
      id: `B${i + 1}`,
      at: 0,
      bytes: c.batchBytes,
      rows: [0, 1].map((j) => ({ id: `${i}:${j}`, cells: { id: i + 1 } })),
    }));
    const prepared = prepareBuffer(
      { partitions: 1, capacity: c.capacity },
      {
        batches: [batches],
        endAt: [0],
        demandAt: [[1, 1, 1, 1, 1, 1]],
      },
    );
    assert.equal(
      bufferFrame(prepared, 0).snapshot!.produced[0],
      c.sourceBatchesBeforeFirstPoll,
    );
    const final = bufferFrame(prepared, 1).snapshot!;
    assert.equal(final.done, true);
    assert.deepEqual(
      final.outputs[0].map((b) => b.rows[0].cells.id),
      c.output,
    );
  }
});
