import assert from "node:assert/strict";
import test from "node:test";
import {
  completedPolls,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";
import { JOIN_TYPES } from "../../src/core/hashJoin.ts";
import {
  hashJoinFrame,
  prepareHashJoin,
  type HashJoinPlan,
} from "../../src/core/hashJoinPlan.ts";
import { partitionedJoinOptions } from "../../src/core/planJoin.ts";
import { runDataFusion } from "./dataFusion.ts";

const plan: HashJoinPlan = {
  partitions: 2,
  mode: "partitioned",
  type: "full",
  nullsEqual: false,
  build: { key: "k", columns: ["k", "city"] },
  probe: { key: "fk", columns: ["fk", "qty"] },
};

const left = (id: string, k: string | null) => ({
  id,
  cells: { k, city: id },
  lineage: [`source:${id}`],
});
const right = (id: string, fk: string | null, qty: number) => ({
  id,
  cells: { fk, qty },
});
const stream = () => ({
  build: {
    batches: [
      [{ id: "b0", start: 3, at: 4, rows: [left("l", "B"), left("ln", null)] }],
      [
        { id: "b1", start: 0, at: 1, rows: [left("a|b", "A")] },
        { id: "b2", at: 2, rows: [left("a", "A"), left("u", "X")] },
      ],
    ],
    endAt: [5, 2],
  },
  probe: {
    batches: [
      [
        {
          id: "p0",
          start: 5,
          at: 6,
          rows: [right("n", null, 4), right("y", "Y", 5)],
        },
      ],
      [
        {
          id: "p1",
          start: 2,
          at: 3,
          rows: [right("c", "A", 1), right("b|c", "A", 2)],
        },
      ],
    ],
    endAt: [7, 4],
  },
});

test("HashJoin plan exposes schema but no execution, and rejects unsupported physical variants", () => {
  const frame = hashJoinFrame(prepareHashJoin(plan), 20);
  assert.deepEqual(frame.plan, plan);
  assert.deepEqual(frame.columns, ["k", "city", "fk", "qty"]);
  assert.equal(frame.working, undefined);
  assert.equal(frame.snapshot, undefined);
  assert.deepEqual(prepareHashJoin({ ...plan, type: "right-anti" }).columns, [
    "fk",
    "qty",
  ]);
  for (const change of [
    { partitions: 0 },
    { mode: "auto" },
    { type: "mark" },
    { nullsEqual: undefined },
    { nullAware: true },
    { joinFilter: "qty > 1" },
    { fetch: 1 },
    { build: { key: "unknown", columns: ["k"] } },
    { probe: { key: "fk", columns: ["fk", "fk"] } },
    { probe: { key: "k", columns: ["k"] } },
  ])
    assert.throws(() =>
      prepareHashJoin({ ...plan, ...change } as HashJoinPlan),
    );
  assert.throws(() => hashJoinFrame(prepareHashJoin(plan), -1), /time/i);
});

test("partitioned joins respect supplied lanes, preview and rewind without leaking matches", () => {
  const input = stream();
  const join = prepareHashJoin(plan, input);
  input.build.batches[1][0].rows[0].cells.k = "changed";
  const at = (time: number) => hashJoinFrame(join, time);
  assert.equal(join.run!.duration, 7);
  assert.equal(at(0).working!.build[0].batch.id, "b1");
  assert.deepEqual(
    at(1).snapshot!.build[1].map((b) => b.id),
    ["b1"],
  );
  const ready = at(2);
  assert.deepEqual(ready.snapshot!.buildReady, [false, true]);
  assert.equal(ready.working!.probe[0].batch.id, "p1");
  assert.deepEqual(ready.snapshot!.outputs, [[], []]);
  const early = at(3).snapshot!;
  assert.deepEqual(early.outputs[0], []);
  const pairs = early.outputs[1][0].rows;
  assert.equal(new Set(pairs.map((r) => r.id)).size, 4);
  assert.deepEqual(pairs[0].cells, { k: "A", city: "a|b", fk: "A", qty: 1 });
  assert.deepEqual(pairs[0].lineage, ["source:a|b", "c"]);
  assert.deepEqual(early.lookups[1][0], {
    batchId: "p1",
    matches: [
      { probeId: "c", buildIds: ["a|b", "a"] },
      { probeId: "b|c", buildIds: ["a|b", "a"] },
    ],
  });
  const partial = at(4).snapshot!;
  assert.deepEqual(partial.ended, [false, true]);
  assert.deepEqual(partial.outputs[1][1].rows[0].cells, {
    k: "X",
    city: "u",
    fk: null,
    qty: null,
  });
  const final = at(7).snapshot!;
  assert.ok(final.done);
  assert.deepEqual(
    final.outputs[0].map((b) => b.rows.length),
    [2, 2],
  );
  assert.deepEqual(final.outputs[0][0].rows[0].cells, {
    k: null,
    city: null,
    fk: null,
    qty: 4,
  });
  assert.deepEqual(at(2), ready);
});

test("CollectLeft finalizes shared visits once on the last EOF, including ties and empty probe lanes", () => {
  const build = {
    batches: [
      [{ id: "b", at: 1, rows: [left("one", null), left("two", "A")] }],
    ],
    endAt: [1],
  };
  const probe = {
    batches: [
      [
        {
          id: "p",
          at: 2,
          rows: [right("one", null, 3), right("two", null, 4)],
        },
      ],
      [],
    ],
    endAt: [3, 5],
  };
  for (const endAt of [
    [3, 5],
    [5, 5],
    [5, 3],
  ]) {
    const join = prepareHashJoin(
      { ...plan, mode: "collect-left", type: "left-semi", nullsEqual: true },
      { build, probe: { ...probe, endAt } },
    );
    assert.deepEqual(hashJoinFrame(join, 4).snapshot!.outputs, [[], []]);
    const outputs = hashJoinFrame(join, 5).snapshot!.outputs;
    assert.deepEqual(
      outputs.flatMap((part) => part.flatMap((b) => b.rows)),
      [left("one", null)],
    );
    assert.equal(outputs[endAt[1] === 5 ? 1 : 0].length, 1);
  }
});

test("empty and NULL-only build shortcuts do not consume probe batches; full still probes", () => {
  const input = stream();
  input.build.batches[1] = [];
  input.build.batches[0][0].rows = [left("ln", null)];
  const inner = prepareHashJoin({ ...plan, type: "inner" }, input);
  assert.equal(inner.run!.duration, 5);
  assert.deepEqual(hashJoinFrame(inner, 2).working!.probe, []);
  const done = hashJoinFrame(inner, 5).snapshot!;
  assert.deepEqual(done.skippedProbe, [true, true]);
  assert.deepEqual(done.lookups, [[], []]);
  assert.ok(done.done);
  const full = hashJoinFrame(prepareHashJoin(plan, input), 7).snapshot!;
  assert.deepEqual(full.skippedProbe, [false, false]);
  assert.equal(full.outputs[1][0].rows.length, 2);
});

test("reject incomplete edges, early polls, conflicting key placement and malformed cells", () => {
  const input = stream();
  const check = () => prepareHashJoin(plan, input);
  assert.throws(
    () => prepareHashJoin({ ...plan, mode: "collect-left" }, input),
    /partition/i,
  );
  input.probe.batches[1][0].start = 1;
  assert.throws(check, /build/i);
  input.probe.batches[1][0].start = 2;
  input.probe.batches[0][0].rows[0].cells.fk = "A";
  assert.throws(check, /partition/i);
  input.probe.batches[0][0].rows[0].cells.fk = null;
  input.build.batches[0][0].rows[0].id = "a";
  assert.throws(check, /row ID/i);
  input.build.batches[0][0].rows[0].id = "l";
  Object.assign(input.build.batches[0][0].rows[0].cells, { k: 2 });
  assert.throws(check, /Utf8/);
  Reflect.deleteProperty(input.build.batches[0][0].rows[0].cells, "k");
  assert.throws(check, /column/i);
});

test("both layouts, all join types and both NULL policies agree with DataFusion 56 result multisets", () => {
  for (const mode of ["partitioned", "collect-left"] as const) {
    const input = stream();
    if (mode === "collect-left") {
      input.build = {
        batches: [
          input.build.batches.flat().map((b) => ({ ...b, start: 0, at: 0 })),
        ],
        endAt: [1],
      };
    }
    for (const type of JOIN_TYPES)
      for (const nullsEqual of [false, true]) {
        const join = prepareHashJoin(
          { ...plan, mode, type, nullsEqual },
          input,
        );
        const result = hashJoinFrame(join, 7)
          .snapshot!.outputs.flat()
          .flatMap((b) => b.rows);
        const sql = `SELECT * FROM l ${type.replace("-", " ")} JOIN r ON k ${nullsEqual ? "IS NOT DISTINCT FROM" : "="} fk`;
        const recording = runDataFusion(sql, {
          targetPartitions: 2,
          batchSize: 3,
          config: mode === "partitioned" ? partitionedJoinOptions : undefined,
          tables: {
            l: {
              columns: [
                { name: "k", type: "utf8" },
                { name: "city", type: "utf8" },
              ],
              batches: input.build.batches
                .flat()
                .map((b) => b.rows.map((r) => r.cells)),
            },
            r: {
              columns: [
                { name: "fk", type: "utf8" },
                { name: "qty", type: "int32" },
              ],
              batches: input.probe.batches
                .flat()
                .map((b) => b.rows.map((r) => r.cells)),
            },
          },
        });
        assert.equal(recording.engineVersion, "56.0.0");
        assert.equal(
          recording.nodes[nodeNamed(recording, "HashJoinExec")].hashJoin?.mode,
          mode === "partitioned" ? "Partitioned" : "CollectLeft",
          sql,
        );
        const root = recording.nodes.at(-1)!.node;
        const rows = completedPolls(recording)
          .filter((p) => p.node === root && p.result === "batch")
          .flatMap((p) => p.rows!);
        const encode = (cells: Record<string, string | number | null>) =>
          JSON.stringify(
            join.columns.map((column) =>
              cells[column] === null ? null : String(cells[column]),
            ),
          );
        assert.deepEqual(
          result.map((r) => encode(r.cells)).sort(),
          rows.map(encode).sort(),
          sql,
        );
      }
  }
});
