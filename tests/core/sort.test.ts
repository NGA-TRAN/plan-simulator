import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_SORT,
  SortMachine,
  compareSortKeys,
  sortFixture,
} from "../../src/core/sort.ts";
import type { SortConfig, SortRow } from "../../src/core/sort.ts";
import { lessonSnapshot, runLesson } from "../../src/core/lessonTrace.ts";

type NativeRow = { k: number | null; v: string };
type NativeSortReference = {
  commit: string;
  cases: {
    direction: SortConfig["direction"];
    inputBatches: number;
    rowsPerBatch: number;
    plan: string;
    outputs: {
      inputBatchesConsumed: number;
      inputEnded: boolean;
      rows: NativeRow[];
    }[];
  }[];
};

const native: NativeSortReference = JSON.parse(
  readFileSync(
    new URL("../../fixtures/sort/datafusion-55.2.json", import.meta.url),
    "utf8",
  ),
);

const run = (config: Partial<SortConfig> = {}) =>
  runLesson(new SortMachine({ ...DEFAULT_SORT, ...config }));
const outputRows = (machine: SortMachine) =>
  machine.state.outputs.flatMap((batch) => batch.rows);
const keys = (rows: { k: number | null }[]) => rows.map((row) => row.k);

/** Groups row values by key, so tied rows compare as multisets. */
function tieGroups(rows: { k: number | null; v: string }[]) {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const key = String(row.k);
    groups.set(key, [...(groups.get(key) ?? []), row.v]);
  }
  return [...groups].map(([key, values]) => [key, values.sort()]);
}

test("default full sort orders keys ascending with NULL last in batch_size chunks", () => {
  const machine = run();
  assert.equal(machine.state.status, "complete");
  assert.deepEqual(keys(outputRows(machine)), [
    1,
    2,
    3,
    3,
    4,
    5,
    5,
    6,
    7,
    8,
    9,
    null,
  ]);
  assert.deepEqual(
    machine.state.outputs.map((batch) => batch.rows.length),
    [4, 4, 4],
  );
  assert.deepEqual(tieGroups(outputRows(machine)).slice(2, 3), [
    ["3", ["b", "k"]],
  ]);
});

test("descending sort places NULL first", () => {
  assert.deepEqual(keys(outputRows(run({ direction: "desc" }))), [
    null,
    9,
    8,
    7,
    6,
    5,
    5,
    4,
    3,
    3,
    2,
    1,
  ]);
});

test("sort key comparison follows nulls_max for both directions", () => {
  const sorted = (direction: SortConfig["direction"]) =>
    [3, null, 1].sort((a, b) => compareSortKeys(a, b, direction));
  assert.deepEqual(sorted("asc"), [1, 3, null]);
  assert.deepEqual(sorted("desc"), [null, 3, 1]);
});

test("no output is emitted until every input batch has arrived and input ended", () => {
  const machine = run({ inputBatches: 5, rowsPerBatch: 3 });
  const firstOutput = machine.events.find((event) => event.kind === "output")!;
  const lastInput = machine.events.filter((e) => e.kind === "input").at(-1)!;
  const inputEnd = machine.events.find((event) => event.kind === "input-end")!;
  assert.ok(lastInput.sequence < inputEnd.sequence);
  assert.ok(inputEnd.sequence < firstOutput.sequence);
  for (const event of machine.events.filter((e) => e.kind === "input")) {
    assert.equal(event.state.outputs.length, 0);
  }
  assert.equal(firstOutput.state.consumedBatches, 5);
  assert.equal(firstOutput.state.inputEnded, true);
});

test("buffered rows grow with each input and are released as sorted chunks leave", () => {
  const machine = run();
  const buffered = (kind: string) =>
    machine.events
      .filter((event) => event.kind === kind)
      .map((event) => event.state.bufferedRows.length);
  assert.deepEqual(buffered("input"), [4, 8, 12]);
  assert.deepEqual(buffered("output"), [8, 4, 0]);
  const sortEvent = machine.events.find((event) => event.kind === "sort")!;
  assert.deepEqual(keys(sortEvent.state.bufferedRows), [
    1,
    2,
    3,
    3,
    4,
    5,
    5,
    6,
    7,
    8,
    9,
    null,
  ]);
  assert.equal(sortEvent.state.sorted, true);
});

test("full sort conserves every input row exactly once", () => {
  for (const direction of ["asc", "desc"] as const) {
    for (let rowsPerBatch = 1; rowsPerBatch <= 4; rowsPerBatch++) {
      for (let inputBatches = 0; inputBatches <= 6; inputBatches++) {
        const machine = run({ direction, rowsPerBatch, inputBatches });
        const input = machine.inputs.flat().map((row) => row.id);
        const output = outputRows(machine).map((row) => row.id);
        assert.deepEqual([...output].sort(), [...input].sort());
        assert.equal(new Set(output).size, output.length);
      }
    }
  }
});

test("empty input ends without sorting or emitting", () => {
  const machine = run({ inputBatches: 0 });
  assert.equal(machine.state.status, "complete");
  assert.deepEqual(machine.state.outputs, []);
  assert.deepEqual(
    machine.events.map((event) => event.kind),
    ["input-end", "complete"],
  );
});

test("fixture repeats the key sequence with distinct row values", () => {
  const rows = sortFixture(6, 4).flat();
  assert.equal(rows.length, 24);
  assert.deepEqual(keys(rows.slice(12)), keys(rows.slice(0, 12)));
  assert.equal(new Set(rows.map((row: SortRow) => row.v)).size, 24);
  assert.equal(rows[12].v, "a2");
});

test("runs are deterministic and snapshots follow the event clock", () => {
  const first = run({ inputBatches: 4, rowsPerBatch: 2 });
  const second = run({ inputBatches: 4, rowsPerBatch: 2 });
  assert.deepEqual(first.events, second.events);
  assert.equal(lessonSnapshot(first, 0).bufferedRows.length, 0);
  assert.equal(lessonSnapshot(first, 2).bufferedRows.length, 2);
});

test("cancellation stops pending work and invalid settings are rejected", () => {
  const machine = new SortMachine(DEFAULT_SORT);
  machine.advanceTo(4);
  machine.cancel();
  machine.advanceTo(Infinity);
  assert.equal(machine.state.status, "cancelled");
  assert.equal(machine.state.outputs.length, 0);
  assert.throws(() => new SortMachine({ ...DEFAULT_SORT, rowsPerBatch: 5 }));
  assert.throws(() => new SortMachine({ ...DEFAULT_SORT, inputBatches: 7 }));
  assert.throws(
    () =>
      new SortMachine({
        ...DEFAULT_SORT,
        direction: "sideways" as SortConfig["direction"],
      }),
  );
});

test("matches pinned native SortExec results, chunks and input progress", () => {
  assert.equal(native.commit, "500744d5c25499055e3b2ca46b022bc425989203");
  assert.equal(native.cases.length, 56);
  for (const c of native.cases) {
    const machine = run({
      direction: c.direction,
      inputBatches: c.inputBatches,
      rowsPerBatch: c.rowsPerBatch,
    });
    const label = `${c.direction} ${c.inputBatches}x${c.rowsPerBatch}`;
    const nativeRows = c.outputs.flatMap((output) => output.rows);
    assert.deepEqual(keys(outputRows(machine)), keys(nativeRows), label);
    assert.deepEqual(
      tieGroups(outputRows(machine)),
      tieGroups(nativeRows),
      label,
    );
    assert.deepEqual(
      machine.state.outputs.map((batch) => batch.rows.length),
      c.outputs.map((output) => output.rows.length),
      label,
    );
    for (const output of c.outputs) {
      assert.equal(output.inputBatchesConsumed, c.inputBatches, label);
      assert.equal(output.inputEnded, true, label);
    }
  }
});
