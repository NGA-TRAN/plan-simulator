import assert from "node:assert/strict";
import test from "node:test";
import type {
  Aggregate,
  Row,
  Stage,
  Update,
  Value,
} from "../../src/core/physical/types.ts";
import {
  aggregateExample,
  contributingRows,
} from "../../src/ui/customPlans/aggregateExample.ts";

const op: Aggregate = {
  operator: "AggregateExec",
  keys: [1],
  clustering: "None",
  mode: "Partial",
  measures: [{ fn: "COUNT", slot: null, states: [1] }],
};
function row(id: string, ...cells: Value[]): Row {
  return { id, cells };
}
function update(at: number, rows: Row[], groups: Row[]): Update {
  return {
    partition: 0,
    phase: "Update groups",
    start: at - 1,
    at,
    groups,
    input: { partition: 0, id: `b${at}`, at: at - 2, rows },
  };
}
function lane(
  updates: Update[],
  emitted: Row[] = [],
): Pick<Stage, "updates" | "batches"> {
  return {
    updates,
    batches: [
      emitted.length ? [{ partition: 0, id: "out", at: 4, rows: emitted }] : [],
    ],
  };
}

test("one key through lookup and commit, even outside the sample and with repeated inputs", () => {
  const groups = Array.from({ length: 9 }, (_, i) => row(`g${i}`, i, 1n));
  const input = [row("a", 3, 8), row("b", 5, 8), row("c", 10, 0)];
  const stage = lane([
    update(
      2,
      groups.map((_, i) => row(`r${i}`, 0, i)),
      groups,
    ),
    update(4, input, [
      row("g0", 0, 2n),
      ...groups.slice(1, 8),
      row("g8", 8, 3n),
    ]),
  ]);
  for (const t of [3, 3.5, 4, 5]) {
    const ex = aggregateExample(stage, op, 0, t);
    assert.equal(ex.key, "8");
    assert.equal(
      ex.sample.find((g) => g.id === "g8")?.cells[1],
      t < 4 ? 1n : 3n,
    );
    assert.equal(ex.sample.length, 5);
    assert.deepEqual(ex.matching, input.slice(0, 2));
    assert.equal(ex.lines[0], t < 4 ? "COUNT 1 + 2" : "COUNT 1 + 2 = 3");
    assert.equal(contributingRows(stage, op, 0, t, "8").length, t < 4 ? 1 : 3);
  }
});

test("pressure starts a new lifetime; no preceding return masquerades as the next update", () => {
  const stage = lane(
    [
      update(2, [row("old", 0, 1)], [row("g1", 1, 1n)]),
      { partition: 0, start: 2, at: 4, groups: [], phase: "Pressure flush" },
      update(6, [row("new", 0, 1)], [row("g2", 1, 1n)]),
    ],
    [row("g1", 1, 1n)],
  );
  assert.equal(aggregateExample(stage, op, 0, 4).returned?.id, "g1");
  assert.equal(aggregateExample(stage, op, 0, 5).before, undefined);
  assert.equal(aggregateExample(stage, op, 0, 5).returned, undefined);
  assert.deepEqual(
    contributingRows(stage, op, 0, 6, "1").map((r) => r.id),
    ["new"],
  );
});

test("a sorted key can close on commit while another group remains open", () => {
  const stage = lane(
    [
      update(2, [row("a", 0, 1)], [row("g", 1, 1n)]),
      update(4, [row("b", 0, 1), row("c", 0, 2)], [row("h", 2, 1n)]),
    ],
    [row("g", 1, 2n)],
  );
  const ex = aggregateExample(stage, { ...op, clustering: "Full" }, 0, 4);
  assert.equal(ex.key, "1");
  assert.equal(ex.returned?.id, "g");
  assert.equal(ex.lines[0], "COUNT 1 + 1 = 2");
  assert.deepEqual(
    ex.sample.map((g) => g.id),
    ["h"],
  );
});

test("merge reads actual state slots and scalar MAX shows losing candidates", () => {
  const stage = lane([
    update(
      4,
      [49n, 49n, 49n, 48n].map((n, i) => row(`s${i}`, 0, 11, n)),
      [row("g", 11, 195n)],
    ),
  ]);
  const merge: Aggregate = {
    ...op,
    mode: "FinalPartitioned",
    measures: [{ fn: "COUNT", states: [2], slot: null }],
  };
  assert.equal(
    aggregateExample(stage, merge, 0, 4).lines[0],
    "COUNT 49 + 49 + 49 + 48 = 195",
  );
  const scalar: Aggregate = {
    ...op,
    keys: [],
    mode: "Single",
    measures: [{ fn: "MAX", slot: 0, states: [] }],
  };
  const max = lane([
    update(2, [row("a", 1366n)], [row("g", 1366n)]),
    update(4, [row("b", 683n), row("c", 683n)], [row("g", 1366n)]),
  ]);
  assert.equal(
    aggregateExample(max, scalar, 0, 4).lines[0],
    "MAX(1366, 683, 683) = 1366",
  );
});

test("SUM and AVG distinguish NULL from zero, preserve state pairs and lossless integers", () => {
  const sum: Aggregate = {
    ...op,
    measures: [{ fn: "SUM", slot: 0, states: [1] }],
  };
  const stage = lane([
    update(2, [row("a", null, "NULL")], [row("a", "NULL", null)]),
    update(
      4,
      [row("b", 9007199254740993n, "NULL"), row("c", 3n, null)],
      [row("a", "NULL", 9007199254740993n), row("c", null, 3n)],
    ),
  ]);
  const ex = aggregateExample(stage, sum, 0, 4);
  assert.equal(ex.key, '"NULL"');
  assert.equal(ex.matching.length, 1);
  assert.match(ex.lines[0], /9007199254740993/);
  const avg: Aggregate = {
    ...op,
    mode: "Final",
    keys: [],
    measures: [{ fn: "AVG", states: [2, 0], slot: null }],
  };
  const merged = aggregateExample(
    lane([update(2, [row("a", 12, 0, 3n), row("b", 8, 0, 1n)], [row("g", 5)])]),
    avg,
    0,
    2,
  );
  assert.match(merged.lines[0], /AVG.*5/);
  assert.match(merged.contribution, /n=3.*Σ=12/);
});
