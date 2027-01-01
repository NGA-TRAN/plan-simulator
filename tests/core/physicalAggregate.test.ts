import assert from "node:assert/strict";
import test from "node:test";
import {
  completedPolls,
  type RecordedRow,
} from "../../src/core/datafusionRecording.ts";
import { executeAggregate } from "../../src/core/physical/aggregate.ts";
import {
  batchId,
  stride,
  transfer,
  workFor,
  type Aggregate,
  type Measure,
  type PhysicalNode,
  type Stage,
  type Value,
} from "../../src/core/physical/types.ts";

const schema = (types: string[]) =>
  types.map((type, i) => ({ name: `f${i}`, type, nullable: true }));

function source(types: string[], lanes: Value[][][][]): Stage {
  return {
    node: {
      id: "input",
      path: [0],
      schema: schema(types),
      partitions: lanes.length,
      op: { operator: "DataSourceExec", table: "t", partitions: [] },
      children: [],
    },
    children: [],
    batches: lanes.map((batches, partition) =>
      batches.map((rows, b) => ({
        id: `${partition}:${b}`,
        partition,
        at: 1 + b * stride,
        rows: rows.map((cells, r) => ({ id: `${partition}:${b}:${r}`, cells })),
      })),
    ),
    endAt: lanes.map((batches) => 1 + batches.length * stride),
    updates: [],
  };
}

const count: Measure = { fn: "COUNT", slot: null, states: [] };

function aggregate(
  child: Stage,
  types: string[],
  options: Partial<Aggregate> = {},
): PhysicalNode<Aggregate> {
  return {
    id: "aggregate",
    schema: schema(types),
    partitions: child.node.partitions,
    path: [],
    children: [child.node],
    op: {
      operator: "AggregateExec",
      keys: [0],
      mode: "Single",
      clustering: "None",
      measures: [count],
      ...options,
    },
  };
}

test("unordered updates keep only the current group values and flush at local EOF", () => {
  const large = 9007199254740993n;
  const child = source(
    ["Int64", "Utf8"],
    [
      [
        [
          [large, "a"],
          [null, "b"],
        ],
        [
          [-2n, "a"],
          [null, "a"],
        ],
      ],
      [],
    ],
  );
  const node = aggregate(child, ["Utf8", "Int64", "Int64", "Int64", "Int64"], {
    mode: "SinglePartitioned",
    keys: [1],
    measures: [
      count,
      { ...count, slot: 0 },
      { fn: "SUM", slot: 0, states: [] },
      { fn: "MAX", slot: 0, states: [] },
    ],
  });
  const run = executeAggregate(node, child, 1);
  const updates = run.updates.filter((u) => u.partition === 0);
  assert.equal(updates[0].input, child.batches[0][0]);
  assert.equal(updates[1].input, child.batches[0][1]);
  assert.deepEqual(
    updates.map((u) => [u.start, u.at]),
    [
      [2, 2.5],
      [3.5, 4],
      [5, 5],
    ],
  );
  assert.deepEqual(
    updates[0].groups!.map((r) => r.cells),
    [
      ["a", 1n, 1n, large, large],
      ["b", 1n, 0n, null, null],
    ],
  );
  assert.deepEqual(updates[1].groups![0].cells, [
    "a",
    3n,
    2n,
    large - 2n,
    large,
  ]);
  assert.equal(updates[0].groups![0].id, updates[1].groups![0].id);
  assert.deepEqual(updates[2].groups, []);
  assert.deepEqual(
    run.batches[0].map((b) => b.at),
    [5, 6.5],
  );
  assert.deepEqual(
    run.batches[0].flatMap((b) => b.rows),
    updates[1].groups,
  );
  assert.deepEqual(run.batches[1], []);
  assert.deepEqual(run.endAt, [8, 2]);
  assert.deepEqual(
    run.updates.map((u) => u.at),
    [2, 2.5, 4, 5],
  );
});

test("batch-sized work preserves lane order for simultaneous returns and EOF", () => {
  const child = source(["Int32"], [[[[1], [1], [1], [1]], [[1]], []]]);
  for (const batch of child.batches[0]) batch.at = 1;
  child.endAt[0] = 1;
  const run = executeAggregate(aggregate(child, ["Int32", "Int64"]), child, 4);
  const [full, short, empty, eof] = run.updates;
  assert.equal(full.at - full.start, workFor(4, 4));
  assert.equal(short.at - short.start, workFor(1, 4));
  assert.equal(empty.at - empty.start, workFor(0, 4));
  assert.ok(short.start >= full.at && empty.start >= short.at);
  assert.equal(eof.at, empty.at);
  assert.deepEqual(run.batches[0][0].rows[0].cells, [1, 5n]);
});

test("unordered Partial pressure shows the table before each clear and rebuilds per lane", () => {
  const child = source(
    ["Utf8"],
    [[[["a"], ["a"]], [["a"]], []], [[["a"]]], []],
  );
  const node = aggregate(child, ["Utf8", "Int64"], {
    mode: "Partial",
    measures: [{ ...count, states: [1] }],
  });
  const ample = executeAggregate(node, child, 4);
  assert.deepEqual(ample.batches[0][0].rows[0].cells, ["a", 3n]);
  assert.equal(ample.batches[0][0].at, 6.5);

  const run = executeAggregate(node, child, 4, true);
  const lane = run.updates.filter((u) => u.partition === 0);
  assert.deepEqual(
    lane.map((u) => [u.phase, u.at, u.groups?.map((r) => r.cells)]),
    [
      ["Update groups", 2.375, [["a", 2n]]],
      ["Pressure flush", 2.875, []],
      ["Update groups", 3.8125, [["a", 1n]]],
      ["Pressure flush", 4.3125, []],
      ["Update groups", 5.25, []],
      ["End of input", 6.5, []],
    ],
  );
  assert.deepEqual(
    lane.flatMap((u) => u.input ?? []),
    child.batches[0],
  );
  assert.notEqual(lane[0].groups![0].id, lane[2].groups![0].id);
  assert.deepEqual(
    run.batches.map((part) => part.map((b) => b.at)),
    [[2.875, 4.375], [2.8125], []],
  );
  assert.deepEqual(run.batches[0][0].rows, lane[0].groups);
  assert.deepEqual(run.batches[0][1].rows, lane[2].groups);
  assert.deepEqual(run.endAt, [6.5, 4.3125, 2]);
  assert.deepEqual(executeAggregate(node, child, 4, false), ample);
});

test("pressure drains slices before tied input and EOF; Final merges repeated states", () => {
  const child = source(
    ["Int32", "Int32"],
    [
      [
        [
          [1, 2],
          [1, 4],
          [2, null],
        ],
        [
          [1, 9],
          [2, -3],
        ],
      ],
    ],
  );
  child.batches[0][1].at = child.endAt[0] = 1;
  const measures: Measure[] = [
    { ...count, states: [1] },
    { fn: "AVG", slot: 1, states: [2, 3] },
    { fn: "SUM", slot: 1, states: [4] },
    { fn: "MAX", slot: 1, states: [5] },
  ];
  const node = aggregate(
    child,
    ["Int32", "Int64", "UInt64", "Float64", "Int64", "Int32"],
    { mode: "Partial", measures },
  );
  const partial = executeAggregate(node, child, 1, true);
  const [first, flush, second, again, eof] = partial.updates;
  const batches = partial.batches[0];
  assert.deepEqual(
    batches.map((b) => b.rows.length),
    [1, 1, 1, 1],
  );
  assert.deepEqual(
    batches.flatMap((b) => b.rows),
    [...first.groups!, ...second.groups!],
  );
  assert.equal(batches[0].at, flush.at);
  assert.ok(batches[1].at < second.start);
  assert.equal(batches[2].at, again.at);
  assert.ok(batches[3].at < eof.at);
  assert.ok(partial.endAt[0] >= batches[3].at + stride);
  const states = { ...partial, node, children: [child] };
  const final = aggregate(
    states,
    ["Int32", "Int64", "Float64", "Int64", "Int32"],
    {
      mode: "Final",
      measures: measures.map((m) => ({ ...m, slot: null })),
    },
  );
  assert.deepEqual(
    executeAggregate(final, states, 4).batches[0][0].rows.map((r) => r.cells),
    [
      [1, 3n, 5, 15n, 9],
      [2, 2n, -3, -3n, -3],
    ],
  );
});

test("pressure rejects other modes and clustering and counts every returned slice", () => {
  const rows = Array.from({ length: 5001 }, (_, i) => [i]);
  const child = source(["Int32"], [[rows, rows]]);
  const types = ["Int32", "Int64"];
  const partial = aggregate(child, types, {
    mode: "Partial",
    measures: [{ ...count, states: [1] }],
  });
  const clustered = aggregate(child, types, {
    ...partial.op,
    clustering: "Full",
  });
  for (const node of [aggregate(child, types), clustered])
    assert.throws(
      () => executeAggregate(node, child, 1, true),
      /unordered Partial/i,
    );
  assert.throws(
    () => executeAggregate(partial, child, 1, true),
    /output batch budget/i,
  );
});

test("Full closes a tuple at the first boundary, scheduling slices before the EOF tail", () => {
  const child = source(
    ["Int32", "Int32"],
    [
      [
        [[2, 1]],
        [
          [2, 1],
          [2, 2],
          [3, 1],
          [3, 2],
        ],
      ],
    ],
  );
  const node = aggregate(child, ["Int32", "Int32", "Int64"], {
    keys: [0, 1],
    clustering: "Full",
  });
  const run = executeAggregate(node, child, 1);
  assert.deepEqual(
    run.updates[1].groups!.map((r) => r.cells),
    [[3, 2, 1n]],
  );
  assert.deepEqual(
    run.batches[0].map((b, i) => {
      assert.equal(b.id, batchId(node, 0, i));
      return [b.at, b.rows[0].cells];
    }),
    [
      [4, [2, 1, 2n]],
      [5.5, [2, 2, 1n]],
      [7, [3, 1, 1n]],
      [8.5, [3, 2, 1n]],
    ],
  );
  assert.deepEqual(run.endAt, [10]);
  assert.equal(new Set(run.batches[0].map((b) => b.rows[0].id)).size, 4);
  assert.deepEqual(executeAggregate(node, child, 1), run);
});

test("Partial([0]) uses the first grouping slot, keeping interleaved hours open across empty batches", () => {
  const child = source(
    ["Int32", "Int32"],
    [
      [
        [
          [9, 1],
          [10, 1],
          [9, 1],
        ],
        [],
        [
          [10, 1],
          [9, 2],
        ],
      ],
    ],
  );
  const node = aggregate(child, ["Int32", "Int32", "Int64"], {
    mode: "Partial",
    keys: [1, 0],
    clustering: "Partial([0])",
    measures: [{ ...count, states: [2] }],
  });
  const run = executeAggregate(node, child, 4);
  assert.deepEqual(
    run.updates[1].groups!.map((r) => r.cells),
    [
      [1, 9, 2n],
      [1, 10, 1n],
    ],
  );
  assert.deepEqual(
    run.updates[2].groups!.map((r) => r.cells),
    [[2, 9, 1n]],
  );
  assert.deepEqual(
    run.batches[0].map((b) => [b.at, b.rows.map((r) => r.cells)]),
    [
      [
        5.375,
        [
          [1, 9, 2n],
          [1, 10, 2n],
        ],
      ],
      [6.875, [[2, 9, 1n]]],
    ],
  );
});

const integer = (v: string | null) => (v === null ? null : BigInt(v));
const number = (v: string | null) => (v === null ? null : Number(v));
const recordedStates = (r: RecordedRow) => [
  integer(r["count(Int64(1))[count]"]),
  integer(r["count(t.val)[count]"]),
  integer(r["sum(t.val)[sum]"]),
  number(r["max(t.val)[value]"]),
  integer(r["avg(t.val)[count]"]),
  number(r["avg(t.val)[sum]"]),
];
const recordedValues = ({ n, nz, s, m, a }: RecordedRow) => [
  integer(n),
  integer(nz),
  integer(s),
  number(m),
  number(a),
];

const scalarStates = ["Int64", "Int64", "Int64", "Int32", "UInt64", "Float64"];
const scalarValues = ["Int64", "Int64", "Int64", "Int32", "Float64"];
const scalarMeasures: Measure[] = [
  { ...count, states: [0] },
  { ...count, slot: 0, states: [1] },
  { fn: "SUM", slot: 0, states: [2] },
  { fn: "MAX", slot: 0, states: [3] },
  { fn: "AVG", slot: 0, states: [4, 5] },
];

function scalarNode(child: Stage, mode: "Partial" | "Single" | "Final") {
  return aggregate(child, mode === "Partial" ? scalarStates : scalarValues, {
    mode,
    keys: [],
    measures: scalarMeasures.map((m) => {
      if (mode === "Single") return { ...m, states: [] };
      if (mode === "Final") return { ...m, slot: null };
      return m;
    }),
  });
}

test("global Partial emits one state per lane at EOF, including empty and all-null lanes", () => {
  const child = source(
    ["Int32"],
    [[], [[]], [[[null]]], [[[4]], [[-4], [null]]]],
  );
  const run = executeAggregate(scalarNode(child, "Partial"), child, 4);
  assert.deepEqual(
    run.batches.map(([batch], p) => {
      assert.equal(run.batches[p].length, 1);
      assert.equal(batch.at, child.endAt[p] + transfer);
      assert.equal(run.endAt[p], batch.at + stride);
      return batch.rows.map((r) => r.cells);
    }),
    [
      [[0n, 0n, null, null, null, null]],
      [[0n, 0n, null, null, null, null]],
      [[1n, 0n, null, null, null, null]],
      [[3n, 2n, 0n, 4, 2n, 0]],
    ],
  );
  const lane = run.updates.filter((u) => u.partition === 3);
  assert.deepEqual(lane[0].groups![0].cells, [1n, 1n, 4n, 4, 1n, 4]);
  assert.equal(lane[0].groups![0].id, lane[1].groups![0].id);
  assert.deepEqual(lane[1].groups, run.batches[3][0].rows);
  assert.deepEqual(lane[2].groups, []);
});

test("global Single and Final always return a row, even without an input batch", () => {
  for (const mode of ["Single", "Final"] as const) {
    const child = source(mode === "Single" ? ["Int32"] : scalarStates, [[]]);
    const run = executeAggregate(scalarNode(child, mode), child, 1);
    assert.deepEqual(
      run.batches[0].flatMap((b) => b.rows.map((r) => r.cells)),
      [[0n, 0n, null, null, null]],
    );
  }
});

test("global aggregates reject pressure, clustering and partitioned final results", () => {
  const child = source(["Int32"], [[], []]);
  const partial = aggregate(child, ["Int64"], {
    mode: "Partial",
    keys: [],
    measures: [{ ...count, states: [0] }],
  });
  assert.throws(() => executeAggregate(partial, child, 4, true), /pressure/i);
  for (const clustering of ["Full", "Partial([0])"] as const) {
    const node = aggregate(child, ["Int64"], { ...partial.op, clustering });
    assert.throws(() => executeAggregate(node, child, 4), /cluster/i);
  }
  for (const mode of [
    "Single",
    "Final",
    "SinglePartitioned",
    "FinalPartitioned",
  ] as const) {
    const node = aggregate(child, ["Int64"], { keys: [], mode });
    assert.throws(() => executeAggregate(node, child, 4), /partition|global/i);
  }
});

test("global Partial, Final and Single match DataFusion 56 scalar states and values", async () => {
  const { runDataFusion } = await import("./dataFusion.ts");
  for (const lanes of [
    [[], [[null]], [[-8, -4]], [[-3]]],
    [[], [[null]]],
    [[]],
    [[[null], [2, 4]]],
  ]) {
    const recording = runDataFusion(
      "SELECT COUNT(*) AS n, COUNT(val) AS nz, SUM(val) AS s, MAX(val) AS m, AVG(val) AS a FROM t",
      {
        targetPartitions: lanes.length,
        batchSize: 1024,
        tables: {
          t: {
            columns: [{ name: "val", type: "int32", nullable: true }],
            partitions: lanes.map((lane) =>
              lane.map((rows) => rows.map((val) => ({ val }))),
            ),
          },
        },
      },
    );
    assert.equal(recording.engineVersion, "56.0.0");
    const polls = completedPolls(recording);
    const single = lanes.length === 1;
    const mode = single ? "Single" : "Final";
    assert.ok(
      recording.nodes.some((n) => n.aggregate?.mode === mode.toLowerCase()),
    );
    let child = source(
      ["Int32"],
      lanes.map((lane) => lane.map((rows) => rows.map((val) => [val]))),
    );
    if (!single) {
      const partialNode = recording.nodes.find(
        (n) => n.aggregate?.mode === "partial",
      )!;
      const partial = executeAggregate(
        scalarNode(child, "Partial"),
        child,
        1024,
      );
      const gathered = partial.batches.map((batches, partition) => {
        const rows = batches.flatMap((b) => b.rows.map((r) => r.cells));
        const expected = polls
          .filter(
            (p) => p.node === partialNode.node && p.partition === partition,
          )
          .flatMap((p) => p.rows ?? [])
          .map(recordedStates);
        assert.deepEqual(rows, expected);
        return rows;
      });
      child = source(scalarStates, [gathered]);
    }
    const run = executeAggregate(scalarNode(child, mode), child, 1024);
    const expected = polls
      .filter((p) => p.node === recording.nodes.at(-1)!.node)
      .flatMap((p) => p.rows ?? [])
      .map(recordedValues);
    assert.deepEqual(
      run.batches[0].flatMap((b) => b.rows.map((r) => r.cells)),
      expected,
    );
  }
});

test("Partial states and FinalPartitioned values match grouped DataFusion 56 with nulls and unequal AVG weights", async () => {
  const lanes = [
    [
      [
        { key: "a", val: -8 },
        { key: "a", val: -4 },
        { key: "b", val: null },
      ],
    ],
    [
      [
        { key: "a", val: -3 },
        { key: "b", val: null },
      ],
    ],
  ];
  const child = source(
    ["Utf8", "Int32"],
    lanes.map((lane) =>
      lane.map((rows) => rows.map(({ key, val }) => [key, val])),
    ),
  );
  const states = [
    "Utf8",
    "Int64",
    "Int64",
    "Int64",
    "Int32",
    "UInt64",
    "Float64",
  ];
  const measures: Measure[] = [
    { ...count, states: [1] },
    { ...count, slot: 1, states: [2] },
    { fn: "SUM", slot: 1, states: [3] },
    { fn: "MAX", slot: 1, states: [4] },
    { fn: "AVG", slot: 1, states: [5, 6] },
  ];
  const partial = executeAggregate(
    aggregate(child, states, { mode: "Partial", measures }),
    child,
    1024,
  );
  const rows = partial.batches
    .flat()
    .flatMap((b) => b.rows.map((r) => r.cells));
  const exchange = source(
    states,
    ["a", "b"].map((key) => [rows.filter((r) => r[0] === key)]),
  );
  const node = aggregate(
    exchange,
    ["Utf8", "Int64", "Int64", "Int64", "Int32", "Float64"],
    {
      mode: "FinalPartitioned",
      measures: measures.map((m) => ({ ...m, slot: null })),
    },
  );
  const final = executeAggregate(node, exchange, 1024);
  const { runDataFusion } = await import("./dataFusion.ts");
  const recording = runDataFusion(
    "SELECT key, COUNT(*) AS n, COUNT(val) AS nz, SUM(val) AS s, MAX(val) AS m, AVG(val) AS a FROM t GROUP BY key",
    {
      targetPartitions: 2,
      batchSize: 1024,
      tables: {
        t: {
          columns: [
            { name: "key", type: "utf8", nullable: false },
            { name: "val", type: "int32", nullable: true },
          ],
          partitions: lanes,
        },
      },
    },
  );
  assert.equal(recording.engineVersion, "56.0.0");
  const polls = completedPolls(recording);
  const partialNode = recording.nodes.find(
    (n) => n.aggregate?.mode === "partial",
  )!;
  for (const [partition, batches] of partial.batches.entries()) {
    const expected = polls
      .filter((p) => p.node === partialNode.node && p.partition === partition)
      .flatMap((p) => p.rows ?? [])
      .map((r) => [r.key, ...recordedStates(r)]);
    assert.deepEqual(
      batches.flatMap((b) => b.rows.map((r) => r.cells)).sort(),
      expected.sort(),
    );
  }
  const expected = polls
    .filter((p) => p.node === recording.nodes.at(-1)!.node)
    .flatMap((p) => p.rows ?? [])
    .map((r) => [r.key, ...recordedValues(r)]);
  assert.deepEqual(
    final.batches
      .flat()
      .flatMap((b) => b.rows.map((r) => r.cells))
      .sort(),
    expected.sort(),
  );
});

test("Final consumes the bound state slots, including zero and large counts", () => {
  const child = source(
    ["Int64", "Int64", "Int64"],
    [
      [
        [[9007199254740993n, null, null]],
        [
          [0n, null, -3n],
          [1n, null, -5n],
        ],
      ],
    ],
  );
  const node = aggregate(child, ["Int64", "Int64", "Int64"], {
    mode: "Final",
    keys: [1],
    measures: [
      { fn: "MAX", slot: null, states: [2] },
      { ...count, states: [0] },
    ],
  });
  const run = executeAggregate(node, child, 4);
  assert.deepEqual(run.updates[0].groups![0].cells, [
    null,
    null,
    9007199254740993n,
  ]);
  assert.deepEqual(run.batches[0][0].rows[0].cells, [
    null,
    -3n,
    9007199254740994n,
  ]);
});

test("Partial writes exact 64-bit states by output slot, including grouped SUM wraparound", () => {
  const largest = (1n << 64n) - 1n;
  const child = source(
    ["UInt64", "UInt64"],
    [
      [
        [
          [largest, largest],
          [largest, 1n],
          [largest - 1n, 2n],
        ],
      ],
    ],
  );
  const node = aggregate(child, ["UInt64", "UInt64", "Int64", "UInt64"], {
    mode: "Partial",
    measures: [
      { ...count, states: [2] },
      { fn: "SUM", slot: 1, states: [3] },
      { fn: "MAX", slot: 1, states: [1] },
    ],
  });
  const run = executeAggregate(node, child, 4);
  assert.deepEqual(
    run.updates[0].groups!.map((r) => r.cells),
    [
      [largest, largest, 2n, 0n],
      [largest - 1n, 2n, 1n, 2n],
    ],
  );
});

test("declared clustering and final ownership cannot be violated", () => {
  const types = ["Int32", "Int32", "Int64"];
  for (const clustering of ["Full", "Partial([0])"] as const) {
    const child = source(
      ["Int32", "Int32"],
      [
        [
          [
            [1, 1],
            [2, 1],
          ],
          [[1, 1]],
        ],
      ],
    );
    const node = aggregate(child, types, { keys: [0, 1], clustering });
    assert.throws(() => executeAggregate(node, child, 4), /cluster/i);
  }
  const split = source(["Int32"], [[[[1]]], [[[1]]]]);
  const node = aggregate(split, ["Int32", "Int64"], {
    mode: "SinglePartitioned",
  });
  assert.throws(() => executeAggregate(node, split, 4), /partition/i);
});

test("invalid state layouts, lossy integers and excessive snapshot history fail explicitly", () => {
  const child = source(["Int32", "Int64"], [[[[1, 9007199254740992]]]]);
  const types = ["Int32", "Int64"];
  const bad = (measure: Measure) =>
    executeAggregate(
      aggregate(child, types, { mode: "Final", measures: [measure] }),
      child,
      4,
    );
  assert.throws(() => bad(count), /state/i);
  assert.throws(() => bad({ ...count, states: [2] }), /slot|state/i);
  assert.throws(() => bad({ ...count, states: [1] }), /Int64|bigint/i);
  const many = source(
    ["Int32"],
    [Array.from({ length: 3000 }, (_, i) => [[i]])],
  );
  assert.throws(
    () => executeAggregate(aggregate(many, types), many, 1),
    /budget|limit/i,
  );
  const wide = source(["Utf8"], [[[["x".repeat(4097)]]]]);
  assert.throws(
    () => executeAggregate(aggregate(wide, ["Utf8", "Int64"]), wide, 1),
    /key/i,
  );
  const expanded = source(
    ["Int32"],
    [[Array.from({ length: 10_001 }, (_, i) => [i])]],
  );
  assert.throws(
    () => executeAggregate(aggregate(expanded, types), expanded, 1),
    /budget|limit/i,
  );
});
