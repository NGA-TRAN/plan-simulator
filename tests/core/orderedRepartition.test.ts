import test from "node:test";
import assert from "node:assert/strict";
import { RepartitionMachine } from "../../src/core/repartition.ts";
import type { InputBatch } from "../../src/core/repartition.ts";

function batch(
  input: number,
  index: number,
  readyAt: number,
  keys: string,
): InputBatch {
  const id = `I${input}B${index}`;
  return {
    id,
    input,
    index,
    readyAt,
    rows: [...keys].map((key, i) => ({ id: `${id}R${i}`, key, batchId: id })),
  };
}

test("ordered hash exchange waits for every stream head and merges only arrived states", () => {
  const inputs = [
    [batch(0, 0, 1, "ADG")],
    [batch(1, 0, 5, "A"), batch(1, 1, 7, "DG")],
  ];
  const machine = new RepartitionMachine(inputs, "hash", 3, 2, [10, 12], true);
  machine.start();
  machine.advanceTo(4);
  assert.equal(
    machine.events.filter((e) => e.kind === "output").length,
    0,
    "A later input may still contribute an earlier key",
  );
  machine.advanceTo(5);
  assert.deepEqual(
    machine.events
      .filter((e) => e.kind === "output")
      .flatMap((e) => e.rows!.map((r) => r.key)),
    ["A", "A"],
  );
  machine.advanceTo(7);
  assert.deepEqual(
    machine.events
      .filter((e) => e.kind === "output")
      .flatMap((e) => e.rows!.map((r) => r.key)),
    ["A", "A", "D", "D"],
  );
  machine.advanceTo(Infinity);
  assert.equal(machine.status, "complete");
  const output = machine.events.filter((e) => e.kind === "output");
  assert.deepEqual(
    output.flatMap((e) => e.rows!.map((r) => r.key)),
    [..."AADDGG"],
  );
  assert.ok(output.every((e) => e.output === 0));
  assert.deepEqual(
    output.flatMap((e) => e.rows!.map((r) => r.id)).sort(),
    inputs
      .flat()
      .flatMap((b) => b.rows.map((r) => r.id))
      .sort(),
  );
  assert.ok(
    machine.events
      .filter((e) => e.kind === "output-end")
      .every((e) => e.at >= 12),
  );
  assert.ok(
    output.some((e) => e.at < 10),
    "merge emits before upstream EOF",
  );
});

test("ordered exchange handles empty inputs, partial batches, one input, and cancellation", () => {
  for (const target of [1, 2, 4]) {
    const machine = new RepartitionMachine(
      [[batch(0, 0, 1, "ADG")], []],
      "hash",
      3,
      target,
      [4, 6],
      true,
    );
    machine.start();
    machine.advanceTo(5);
    assert.equal(machine.events.filter((e) => e.kind === "output").length, 0);
    machine.advanceTo(Infinity);
    assert.equal(machine.status, "complete");
    const outputs = machine.events.filter((e) => e.kind === "output");
    assert.deepEqual(
      outputs.flatMap((e) => e.rows!.map((r) => r.key)),
      [..."ADG"],
    );
    assert.ok(outputs.every((e) => e.rows!.length <= target));
    const single = new RepartitionMachine(
      [[batch(0, 0, 1, "ABCDEFGHI")]],
      "hash",
      3,
      target,
      [4],
      true,
    );
    single.start();
    single.advanceTo(Infinity);
    assert.equal(single.status, "complete");
    assert.equal(
      single.events.filter((e) => e.kind === "output").flatMap((e) => e.rows!)
        .length,
      9,
    );
  }
  assert.throws(
    () =>
      new RepartitionMachine([[batch(0, 0, 1, "DA")]], "hash", 3, 2, [4], true),
    /sorted/i,
  );
  const cancelled = new RepartitionMachine(
    [[batch(0, 0, 1, "AD")], []],
    "hash",
    3,
    2,
    [4, 6],
    true,
  );
  cancelled.start();
  cancelled.advanceTo(2);
  cancelled.cancel();
  const count = cancelled.events.length;
  cancelled.advanceTo(Infinity);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.events.length, count);
  assert.equal(cancelled.events.filter((e) => e.kind === "output").length, 0);
});
