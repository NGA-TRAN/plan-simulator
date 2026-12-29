import assert from "node:assert/strict";
import test from "node:test";
import {
  BufferMachine,
  DEFAULT_BUFFER,
  bufferUsage,
} from "../../src/core/buffer.ts";
import { lessonSnapshot, runLesson } from "../../src/core/lessonTrace.ts";
import { bufferActivity } from "../../src/ui/lessons/buffer/bufferPresentation.ts";

test("Buffer usage separates permits, queued bytes and the extra fetched batch per partition", () => {
  const config = { ...DEFAULT_BUFFER, partitions: 3 };
  const run = runLesson(new BufferMachine(config));
  const original = structuredClone(run.events);
  for (let p = 0; p < 3; p++) {
    bufferActivity(run, 6.2, p);
    bufferActivity(run, 4, p);
    assert.deepEqual(bufferUsage(lessonSnapshot(run, 4), config, p), {
      queuedBytes: 192,
      heldBytes: 64,
      residentBytes: 256,
      charged: 192,
      free: 0,
      heldCost: 64,
    });
  }
  assert.deepEqual(run.events, original);
});

test("Buffer usage caps oversized permit cost and treats zero capacity as unthrottled", () => {
  const config = { ...DEFAULT_BUFFER, capacity: 32, batchBytes: 256 };
  const run = runLesson(new BufferMachine(config));
  assert.deepEqual(bufferUsage(lessonSnapshot(run, 4), config, 0), {
    queuedBytes: 256,
    heldBytes: 256,
    residentBytes: 512,
    charged: 32,
    free: 0,
    heldCost: 32,
  });
  const zero = { ...DEFAULT_BUFFER, capacity: 0 };
  const unthrottled = runLesson(new BufferMachine(zero));
  const usage = bufferUsage(lessonSnapshot(unthrottled, 5), zero, 0);
  assert.equal(usage.queuedBytes, 320);
  assert.equal(usage.charged, 0);
  assert.equal(usage.heldBytes, 0);
  assert.equal(lessonSnapshot(unthrottled, 5).produced[0], 5);
});

test("Buffer activity shows the actual dequeue releasing permits and admitting the waiting batch", () => {
  const run = runLesson(new BufferMachine(DEFAULT_BUFFER));
  assert.equal(bufferActivity(run, 5.9, 0).returned, undefined);
  const activity = bufferActivity(run, 6.2, 0);
  assert.equal(activity.returned?.batch.id, "P0-B1");
  assert.equal(activity.returned?.released, 64);
  assert.equal(activity.queued?.batch.id, "P0-B4");
  assert.deepEqual(
    activity.transition?.before.map((b) => b.id),
    ["P0-B1", "P0-B2", "P0-B3"],
  );
  assert.deepEqual(
    lessonSnapshot(run, 6.2).queues[0].map((b) => b.id),
    ["P0-B2", "P0-B3", "P0-B4"],
  );
  assert.equal(lessonSnapshot(run, 6.2).produced[0], 4);
  assert.equal(bufferActivity(run, 7.2, 0).returned, undefined);
  assert.equal(lessonSnapshot(run, 7.2).inFlight[0]?.id, "P0-B5");
});

test("Buffer input EOF is distinct from draining and activity clears on stop", () => {
  const run = runLesson(new BufferMachine(DEFAULT_BUFFER));
  const draining = lessonSnapshot(run, 14.2);
  assert.equal(draining.inputEnded[0], true);
  assert.equal(draining.outputs[0].length, 3);
  assert.equal(draining.queues[0].length, 3);
  assert.equal(draining.status, "running");
  assert.equal(lessonSnapshot(run, 26).status, "complete");
  assert.equal(
    bufferUsage(lessonSnapshot(run, 26), DEFAULT_BUFFER, 0).residentBytes,
    0,
  );
  for (const stop of ["cancel", "fail"] as const) {
    const interrupted = new BufferMachine(DEFAULT_BUFFER);
    interrupted.advanceTo(4);
    if (stop === "cancel") interrupted.cancel();
    else interrupted.fail("test failure");
    assert.equal(
      bufferUsage(interrupted.state, DEFAULT_BUFFER, 0).residentBytes,
      0,
    );
    assert.equal(bufferActivity(interrupted, 4.1, 0).queued, undefined);
    assert.equal(bufferActivity(interrupted, 4.1, 0).transition, undefined);
  }
});

test("An early consumer waits for data and receives the first batch without a new poll", () => {
  const config = { ...DEFAULT_BUFFER, producerDelay: 4, consumerStart: 0 };
  const run = runLesson(new BufferMachine(config));
  assert.equal(bufferActivity(run, 3.9, 0).consumerPending, true);
  assert.equal(lessonSnapshot(run, 3.9).outputs[0].length, 0);
  const arrived = bufferActivity(run, 4.2, 0);
  assert.equal(arrived.consumerPending, false);
  assert.equal(arrived.returned?.batch.id, "P0-B1");
  assert.equal(lessonSnapshot(run, 4.2).queues[0].length, 0);
});
