import assert from "node:assert/strict";
import test from "node:test";
import {
  AggregateMachine,
  DEFAULT_AGGREGATE,
  type AggregateRow,
} from "../../src/core/aggregate.ts";
import {
  aggregateFrame,
  prepareAggregate,
  type AggregatePlan,
} from "../../src/core/aggregatePlan.ts";

const count: AggregatePlan = {
  fn: "COUNT",
  mode: "SinglePartitioned",
  partitions: 4,
  keys: ["station", "hour"],
  order: "clustered",
};
const raw = (
  id: string,
  key: string,
  value: number,
  multiplicity?: number,
): AggregateRow => ({
  kind: "raw",
  id,
  key,
  value,
  multiplicity,
  lineage: [id],
});

test("a plan without batches has no implied input, zero totals or invented execution", () => {
  const plan = prepareAggregate(count);
  assert.deepEqual(plan.plan, count);
  assert.equal(aggregateFrame(plan, 12).snapshot, undefined);
  assert.equal(aggregateFrame(plan, 12).working, undefined);
  assert.throws(
    () => prepareAggregate({ ...count, mode: "Single" }),
    /partition/i,
  );
  assert.throws(() => prepareAggregate({ ...count, keys: [] }), /key/i);
  assert.throws(
    () => prepareAggregate({ ...count, mode: "PartialReduce" as never }),
    /mode/i,
  );
});

const byStation: AggregatePlan = {
  ...count,
  groupClusteringMode: "Partial([0])",
};

test("Partial([0]) requires a clustered composite key and no execution is implied", () => {
  assert.equal(
    aggregateFrame(prepareAggregate(byStation), 10).snapshot,
    undefined,
  );
  assert.throws(
    () => prepareAggregate({ ...byStation, keys: ["station"] }),
    /composite/i,
  );
  assert.throws(
    () => prepareAggregate({ ...byStation, order: "unordered" }),
    /cluster/i,
  );
  assert.throws(
    () =>
      prepareAggregate({
        ...byStation,
        groupClusteringMode: "Partial([1])" as never,
      }),
    /cluster/i,
  );
});

const grouped = (id: string, key: string, clusterKey: string, n = 1) => ({
  ...raw(id, key, 1, n),
  clusterKey,
});

test("Partial([0]) leaves all hours open, closes earlier stations together and ends locally", () => {
  const prepared = prepareAggregate(byStation, {
    outputBatchSize: 2,
    batches: [
      [
        {
          id: "a",
          partition: 0,
          at: 1,
          rows: [grouped("a", "x", "9", 5), grouped("b", "y", "9")],
        },
        { id: "empty", partition: 0, at: 2, rows: [] },
        {
          id: "b",
          partition: 0,
          at: 3,
          rows: [
            grouped("c", "x", "9", 3),
            grouped("d", "z", "2"),
            grouped("e", "v", "1"),
            grouped("f", "w", "1"),
          ],
        },
      ],
      [{ id: "other", partition: 1, at: 1, rows: [grouped("g", "u", "9")] }],
      [],
      [],
    ],
    endAt: [5, 2, 1, 1],
  });
  const at = (t: number) => aggregateFrame(prepared, t).snapshot!;
  const initial = at(2);
  assert.deepEqual(initial.ended, [false, true, true, true]);
  assert.deepEqual(
    initial.groups[0].map((g) => g.key),
    ["x", "y"],
  );
  assert.deepEqual(initial.outputs[0], []);
  assert.deepEqual(
    at(3).groups[0].map((g) => g.key),
    ["v", "w"],
  );
  assert.deepEqual(
    at(3).outputs[0].map((r) => [
      r.key,
      r.kind === "value" && r.value,
      r.lineage,
    ]),
    [
      ["x", 8, ["a", "c"]],
      ["y", 1, ["b"]],
      ["z", 1, ["d"]],
    ],
  );
  assert.deepEqual(
    prepared
      .run!.events.filter((e) => e.partition === 0 && e.kind === "output")
      .map((e) => [e.reason, e.rows!.length]),
    [
      ["boundary", 2],
      ["boundary", 1],
      ["eof", 2],
    ],
  );
  assert.ok(at(5).done);
  assert.deepEqual(at(2), initial);
});

test("partial clustering is independent of aggregation stage and rejects false prefix declarations", () => {
  const stream = (rows: AggregateRow[]) => ({
    outputBatchSize: 4,
    batches: [[{ id: "i", partition: 0, at: 1, rows }]],
    endAt: [2],
  });
  const plan = { ...byStation, partitions: 1, mode: "Partial" as const };
  const a = grouped("a", "x", "s", 7);
  const b = grouped("b", "y", "t");
  const partial = prepareAggregate(plan, stream([a, b]));
  const states = aggregateFrame(partial, 2).snapshot!.outputs[0];
  assert.deepEqual(
    states.map((r) => [r.kind, r.clusterKey]),
    [
      ["state", "s"],
      ["state", "t"],
    ],
  );
  const final = prepareAggregate({ ...plan, mode: "Final" }, stream(states));
  const first = aggregateFrame(final, 1).snapshot!.outputs[0][0];
  assert.equal(first.kind === "value" && first.value, 7);
  for (const rows of [
    [raw("a", "x", 1)],
    [a, b, grouped("c", "z", "s")],
    [a, grouped("b", "x", "t")],
  ])
    assert.throws(() => prepareAggregate(plan, stream(rows)), /cluster/i);
});

test("four partitions use only host times, including uneven batches, a spanning group and rewind", () => {
  const stream = {
    outputBatchSize: 1024,
    batches: [
      [
        {
          partition: 0,
          id: "first",
          start: 0.25,
          at: 1.5,
          rows: [raw("a", "7:09", 0, 256)],
        },
        {
          partition: 0,
          id: "tail",
          start: 2,
          at: 3.25,
          rows: [raw("b", "7:09", 0, 18), raw("c", "7:10", 0, 3)],
        },
      ],
      [],
      [],
      [],
    ],
    endAt: [5, 1, 2, 3],
  };
  const prepared = prepareAggregate(count, stream);
  const before = aggregateFrame(prepared, 1);
  assert.equal(before.working![0].id, "first");
  assert.equal(before.snapshot!.consumed, 0);
  const first = aggregateFrame(prepared, 1.5);
  assert.equal(first.working!.length, 0);
  assert.equal(first.snapshot!.groups[0][0].count, 256);
  assert.equal(first.snapshot!.outputs.flat().length, 0);
  const second = aggregateFrame(prepared, 3.25).snapshot!;
  assert.equal(second.consumed, 277);
  assert.deepEqual(
    second.outputs[0].map((r) => r.kind === "value" && r.value),
    [274],
  );
  assert.equal(second.groups[0][0].count, 3);
  assert.equal(second.done, false);
  assert.equal(aggregateFrame(prepared, 5).snapshot!.done, true);
  assert.deepEqual(aggregateFrame(prepared, 1.5), first);
  assert.throws(() => aggregateFrame(prepared, -1), /time/i);
  assert.throws(
    () => prepareAggregate(count, { ...stream, endAt: [2, 1, 2, 3] }),
    /end/i,
  );
  stream.batches[0][0].start = 2;
  assert.throws(() => prepareAggregate(count, stream), /schedule/i);
});

test("COUNT never infers multiplicity from lineage or a shared value", () => {
  const row = { ...raw("x", "k", 400), lineage: ["r1", "r2"] };
  const batch = { id: "B", partition: 0, at: 1, rows: [row] };
  const plan = {
    ...count,
    mode: "Partial" as const,
    order: "unordered" as const,
  };
  const stream = {
    batches: [[batch], [], [], []],
    endAt: [2, 2, 2, 2],
    outputBatchSize: 10,
  };
  const prepared = prepareAggregate(plan, stream);
  assert.equal(aggregateFrame(prepared, 1).snapshot!.groups[0][0].count, 1);
  assert.deepEqual(
    aggregateFrame(prepared, 2).snapshot!.outputs[0][0].lineage,
    ["r1", "r2"],
  );
  const pressure = {
    ...stream,
    batches: [[{ ...batch, pressureAt: 1.2 }], [], [], []],
  };
  assert.throws(() => prepareAggregate(count, pressure), /pressure/i);
  assert.throws(
    () => prepareAggregate(plan, { ...pressure, endAt: [1.1, 2, 2, 2] }),
    /end/i,
  );
});

test("explicit Partial pressure returns mergeable COUNT states; Final adds counts, not state rows", () => {
  const prepared = prepareAggregate(
    { ...count, mode: "Partial", order: "unordered" },
    {
      outputBatchSize: 1024,
      endAt: [4, 4, 4, 4],
      batches: [
        [
          {
            partition: 0,
            id: "A",
            at: 1,
            pressureAt: 1.3,
            rows: [raw("a", "1:00", 9, 9)],
          },
          { partition: 0, id: "B", at: 2, rows: [raw("b", "1:00", 0)] },
        ],
        [],
        [],
        [],
      ],
    },
  );
  assert.equal(
    aggregateFrame(prepared, 1.1).snapshot!.pendingPressure[0],
    true,
  );
  assert.equal(aggregateFrame(prepared, 1.3).snapshot!.groups[0].length, 0);
  const states = aggregateFrame(prepared, 4).snapshot!.outputs[0];
  assert.deepEqual(
    states.map((r) => r.kind === "state" && r.fn === "COUNT" && r.count),
    [9, 1],
  );
  const final = prepareAggregate(
    { ...count, mode: "FinalPartitioned", order: "unordered" },
    {
      outputBatchSize: 1024,
      endAt: [7, 7, 7, 7],
      batches: [
        [{ partition: 0, id: "merged", at: 6, rows: states }],
        [],
        [],
        [],
      ],
    },
  );
  const result = aggregateFrame(final, 7).snapshot!.outputs[0][0];
  assert.equal(result.kind === "value" && result.value, 10);
});

test("MAX never seeds a group with zero and merges only matching partial states", () => {
  const partial = new AggregateMachine(
    { ...DEFAULT_AGGREGATE, mode: "partial", fn: "MAX", partitions: 2 },
    "unordered",
    [[raw("x", "A", -8), raw("y", "A", -3)], [raw("z", "A", -5)]],
  );
  partial.start();
  partial.advanceTo(Infinity);
  const states = partial.events.flatMap((e) =>
    e.kind === "output" ? e.rows! : [],
  );
  assert.deepEqual(
    states.map((r) => r.kind === "state" && r.fn === "MAX" && r.max),
    [-3, -5],
  );
  const config = {
    ...DEFAULT_AGGREGATE,
    mode: "final" as const,
    fn: "MAX" as const,
  };
  const final = new AggregateMachine(config, "unordered", [states]);
  final.start();
  final.advanceTo(Infinity);
  const result = final.events.find((e) => e.kind === "output")!.rows![0];
  assert.equal(result.kind === "value" && result.value, -3);
  assert.throws(
    () =>
      new AggregateMachine({ ...config, fn: "COUNT" }, "unordered", [states]),
    /state/i,
  );
  assert.throws(
    () =>
      new AggregateMachine({ ...DEFAULT_AGGREGATE, fn: "COUNT" }, "unordered", [
        [raw("bad", "A", 0, 0)],
      ]),
    /multiplicity/i,
  );
});
