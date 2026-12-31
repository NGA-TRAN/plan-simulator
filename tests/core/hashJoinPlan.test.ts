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

const stations: HashJoinPlan = {
  ...plan,
  keyType: "int32",
  build: { key: "station", columns: ["station", "name"] },
  probe: { key: "station", columns: ["station", "hour"] },
  projection: [3, 0, 1],
};

test("join projection addresses the unprojected physical schema, including same-name keys", () => {
  const frame = hashJoinFrame(prepareHashJoin(stations), 10);
  assert.deepEqual(frame.columns, ["hour", "station", "name"]);
  assert.equal(frame.snapshot, undefined);
  assert.deepEqual(
    prepareHashJoin({ ...stations, type: "right-semi", projection: [1] })
      .columns,
    ["hour"],
  );
  for (const projection of [[0, 2], [1, 1], [-1], [4], [1.5]])
    assert.throws(() => prepareHashJoin({ ...stations, projection }));
  assert.throws(() =>
    prepareHashJoin({ ...stations, keyType: "int64" as never }),
  );
});

const station = (id: string, station: number | null) => ({
  id,
  cells: { station, name: id },
});
const ride = (id: string, station: number | null, hour = 9) => ({
  id,
  cells: { station, hour },
});

test("early upstream arrivals wait for each table, and buffered pairs share a lane with its remainder", () => {
  const prepared = prepareHashJoin(stations, {
    build: {
      batches: [
        [{ id: "b0", at: 2, rows: [station("west", -2147483648)] }],
        [
          {
            id: "b1",
            at: 1,
            rows: [station("east", 2147483647), station("north", 0)],
          },
        ],
      ],
      endAt: [5, 1],
    },
    buildReadyAt: [6, 2],
    probeTiming: "availability",
    probe: {
      batches: [
        [{ id: "p0", start: 0, at: 1, rows: [ride("a", -2147483648)] }],
        [
          {
            id: "p1",
            start: 1,
            at: 3,
            rows: [ride("b", 2147483647), ride("c", 7, 10)],
          },
        ],
      ],
      endAt: [4, 5],
    },
    outputBatchSize: 4,
  });
  const at = (time: number) => hashJoinFrame(prepared, time);
  assert.deepEqual(at(1).working!.probe, []);
  assert.deepEqual(at(2).snapshot!.probeReady, [false, true]);
  assert.equal(at(2).working!.probe[0].partition, 1);
  const pending = at(3).snapshot!;
  assert.deepEqual(pending.probe[0], []);
  assert.deepEqual(pending.lookups[0], []);
  assert.deepEqual(pending.outputs, [[], []]);
  assert.deepEqual(
    pending.buffered[1].map((r) => r.cells),
    [
      { hour: 9, station: 2147483647, name: "east" },
      { hour: 10, station: null, name: null },
    ],
  );
  const early = at(5).snapshot!;
  assert.deepEqual(early.buildReady, [false, true]);
  assert.deepEqual(early.ended, [false, true]);
  assert.deepEqual(
    early.outputs[1].map((b) => b.rows.length),
    [3],
  );
  assert.deepEqual(early.outputs[1][0].rows[2].cells, {
    hour: null,
    station: 0,
    name: "north",
  });
  assert.equal(prepared.run!.duration, 6);
  const done = at(6).snapshot!;
  assert.ok(done.done);
  assert.deepEqual(done.buffered, [[], []]);
  assert.deepEqual(done.outputs[0][0].rows[0].lineage, ["west", "a"]);
  assert.deepEqual(at(3).snapshot, pending);
});

test("CollectLeft gates every probe, splits duplicate fanout and projects selected-side rows", () => {
  const shared = {
    ...stations,
    mode: "collect-left" as const,
    nullsEqual: true,
  };
  const input = {
    build: {
      batches: [
        [
          {
            id: "b",
            at: 1,
            rows: Array.from({ length: 5 }, (_, i) => station(`l${i}`, null)),
          },
        ],
      ],
      endAt: [2],
    },
    probe: {
      batches: [[{ id: "p", at: 3, rows: [ride("r", null)] }], []],
      endAt: [4, 5],
    },
    outputBatchSize: 4,
  };
  const joined = prepareHashJoin(shared, input);
  assert.deepEqual(hashJoinFrame(joined, 2).snapshot!.probeReady, [true, true]);
  assert.deepEqual(
    hashJoinFrame(joined, 3).snapshot!.outputs[0].map((b) => b.rows.length),
    [4],
  );
  assert.deepEqual(
    hashJoinFrame(joined, 4).snapshot!.outputs[0].map((b) => b.rows.length),
    [4, 1],
  );
  const semi = prepareHashJoin(
    { ...shared, type: "left-semi", projection: [1] },
    input,
  );
  assert.deepEqual(hashJoinFrame(semi, 4).snapshot!.outputs, [[], []]);
  const rows = hashJoinFrame(semi, 5).snapshot!.outputs[1].flatMap(
    (b) => b.rows,
  );
  assert.deepEqual(
    rows,
    input.build.batches[0][0].rows.map(({ id }) => ({
      id,
      cells: { name: id },
    })),
  );
  const rightSemi = prepareHashJoin(
    { ...shared, type: "right-semi", projection: [] },
    input,
  );
  assert.deepEqual(hashJoinFrame(rightSemi, 4).snapshot!.outputs[0][0].rows, [
    { id: "r", cells: {} },
  ]);
  for (const station of ["1", 2.5, 2147483648, -2147483649]) {
    Object.assign(input.probe.batches[0][0].rows[0].cells, { station });
    assert.throws(() => prepareHashJoin(shared, input), /Int32/);
  }
  for (const buildReadyAt of [[], [1], [NaN], [2, 2]])
    assert.throws(
      () => prepareHashJoin(shared, { ...input, buildReadyAt }),
      /build/i,
    );
  assert.throws(
    () => prepareHashJoin(shared, { ...input, outputBatchSize: 0 }),
    /batch/i,
  );
});

test("Int32 embedded projection, coalescing, bypass and EOF tail agree with DataFusion 56", () => {
  const build = [
    { k: 1, city: 12 },
    { k: 2, city: 22 },
  ];
  const probe = [[1], [1, 2], [2], [1, 2, 1], [2]].map((keys) =>
    keys.map((fk) => ({ fk, qty: fk * 10 })),
  );
  const prepared = prepareHashJoin(
    {
      ...plan,
      partitions: 1,
      mode: "collect-left",
      type: "inner",
      keyType: "int32",
      projection: [3, 0, 1],
    },
    {
      outputBatchSize: 4,
      build: {
        batches: [
          [
            {
              id: "b",
              at: 0,
              rows: build.map((cells, i) => ({ id: `l${i}`, cells })),
            },
          ],
        ],
        endAt: [0],
      },
      probe: {
        batches: [
          probe.map((batch, i) => ({
            id: `p${i}`,
            at: i + 1,
            rows: batch.map((cells, j) => ({ id: `r${i}:${j}`, cells })),
          })),
        ],
        endAt: [6],
      },
    },
  );
  const at = (time: number) => hashJoinFrame(prepared, time).snapshot!;
  assert.deepEqual(at(2).outputs, [[]]);
  assert.equal(at(2).buffered[0].length, 3);
  assert.equal(at(5).buffered[0].length, 1);
  const output = at(6).outputs[0];
  assert.deepEqual(
    output.map((b) => [b.at, b.rows.length]),
    [
      [3, 4],
      [4, 3],
      [6, 1],
    ],
  );
  const recording = runDataFusion(
    "SELECT qty, k, city FROM l JOIN r ON k = fk",
    {
      targetPartitions: 1,
      batchSize: 4,
      tables: {
        l: {
          columns: [
            { name: "k", type: "int32" },
            { name: "city", type: "int32" },
          ],
          batches: [build],
        },
        r: {
          columns: [
            { name: "fk", type: "int32" },
            { name: "qty", type: "int32" },
          ],
          batches: probe,
        },
      },
    },
  );
  const join = nodeNamed(recording, "HashJoinExec");
  assert.match(
    recording.nodes[join].display,
    /projection=\[qty@3, k@0, city@1\]/,
  );
  const batches = completedPolls(recording).filter(
    (e) => e.node === join && e.result === "batch",
  );
  assert.deepEqual(
    output.map((b) => b.rows.length),
    batches.map((b) => b.rows!.length),
  );
  assert.deepEqual(
    output
      .flatMap((b) =>
        b.rows.map(({ cells }) =>
          prepared.columns.map((c) => String(cells[c])),
        ),
      )
      .sort(),
    batches
      .flatMap((b) => b.rows!.map((row) => prepared.columns.map((c) => row[c])))
      .sort(),
  );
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
          { ...input, outputBatchSize: 3 },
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
