import assert from "node:assert/strict";
import test from "node:test";
import {
  createRepartitionComparison,
  DEFAULT_REPARTITION,
  RepartitionMachine,
  repartitionSnapshot,
} from "../../src/core/repartition.ts";
import { repartitionActivity } from "../../src/ui/lessons/repartition/repartitionActivity.ts";

test("Repartition route cues follow each input's actual cycle without future sends", () => {
  const comparison = createRepartitionComparison({
    ...DEFAULT_REPARTITION,
    inputs: 2,
  });
  const run = comparison.runs[0];
  const original = structuredClone(run);
  assert.ok(repartitionActivity(run, 1.9, 2).inputs.every((r) => !r.length));
  const routing = repartitionActivity(run, 2.3, 2);
  assert.deepEqual(
    routing.inputs.map((r) => r.map((e) => e.output)),
    [[0], [1]],
  );
  assert.ok(routing.outputs.every((o) => o === undefined));
  const sent = repartitionActivity(run, 3, 2);
  assert.equal(sent.outputs[0]?.kind, "whole");
  assert.equal(sent.outputs[0]?.event.rows?.length, 6);
  assert.deepEqual(
    repartitionActivity(run, 4.3, 2).inputs.map((r) => r.map((e) => e.output)),
    [[1], [2]],
  );
  assert.deepEqual(run, original);
  assert.throws(
    () => repartitionActivity({ ...run, preserveOrder: true }, 3, 2),
    /standalone unordered profile/,
  );
});

test("Hash assembly explains held pieces and a batch combined from three batches", () => {
  const run = createRepartitionComparison(DEFAULT_REPARTITION).runs[1];
  assert.equal(repartitionActivity(run, 3.5, 1).outputs[0], undefined);
  assert.equal(repartitionSnapshot(run, 2.8).outputs[0].buffered.length, 2);
  const sent = repartitionActivity(run, 6.9, 1).outputs[0]!;
  assert.equal(sent.kind, "assembled");
  assert.equal(sent.event.rows?.length, 6);
  assert.equal(new Set(sent.event.rows?.map((r) => r.batchId)).size, 3);
});

test("EOF explanation waits for all inputs, including an empty delayed sender", () => {
  const machine = new RepartitionMachine(
    [
      [
        {
          id: "only",
          input: 0,
          index: 0,
          readyAt: 2,
          rows: [1, 2].map((n) => ({ id: `R${n}`, key: "A", batchId: "only" })),
        },
      ],
      [],
    ],
    "hash",
    3,
    6,
    [2.1, 8],
  );
  machine.start();
  machine.advanceTo(Infinity);
  const run = {
    mode: "hash" as const,
    events: machine.events,
    outputCount: 3,
    duration: 8,
  };
  const waiting = repartitionActivity(run, 3.1, 2);
  assert.equal(waiting.endedInputs, 1);
  assert.equal(waiting.outputs[0], undefined);
  const done = repartitionActivity(run, 8.9, 2);
  assert.equal(done.endedInputs, 2);
  assert.equal(done.outputs[0]?.kind, "tail");
  assert.equal(done.outputs[0]?.event.rows?.length, 2);
  assert.equal(done.outputs[1], undefined);
});

test("Whole-piece cue preserves a five-row hot fragment below the six-row target", () => {
  const run = createRepartitionComparison({
    ...DEFAULT_REPARTITION,
    distribution: "mostly-a",
  }).runs[1];
  const cue = repartitionActivity(run, 2.9, 1);
  assert.equal(cue.outputs[0]?.kind, "whole");
  assert.equal(cue.outputs[0]?.event.rows?.length, 5);
  assert.deepEqual(
    cue.inputs[0].map((e) => e.output),
    [0, 1],
  );
  assert.equal(cue.outputs[1], undefined);
});
