import assert from "node:assert/strict";
import test from "node:test";
import { preparePhysicalPlan } from "../../src/core/physical/playback.ts";
import { projectValue } from "../../src/core/physical/projection.ts";
import type { Field, PhysicalNode } from "../../src/core/physical/types.ts";
import {
  Incompatible,
  type Distribution,
  type LocatedNode,
  type NodeMetadata,
} from "../../src/planImport/contract.ts";
import { bindOperation } from "../../src/planImport/physicalOperators.ts";

const span = { line: 3, start: 2, end: 20 };
const path = [1, 0];
const field = (name: string, type = "Int32", nullable = false) => ({
  name,
  type,
  nullable,
});
const unknown = (count: number): Distribution => ({ kind: "unknown", count });
function hash(...expressions: string[]): Distribution {
  return {
    kind: "hash",
    count: 2,
    expressions,
    keys: expressions.map((expression) => ({
      expression,
      outputIndex: Number(expression.split("@")[1]),
    })),
  };
}
function key(expression: string, outputIndex = 0) {
  return { expression, outputIndex, descending: false, nullsFirst: true };
}
function sorted(expression: string, cut = 3): Partial<NodeMetadata> {
  const keys = [key(expression)];
  return {
    partitioning: {
      kind: "range",
      count: 2,
      boundary: "equal-goes-right",
      keys,
      splitPoints: [[cut]],
    },
    ordering: { scope: "partition", keys },
  };
}
type Bound = { node: LocatedNode; meta: NodeMetadata; physical: PhysicalNode };
function plan(
  operator: string,
  options: Record<string, string>,
  children: Bound[],
  outputSchema: Field[],
  extra: Partial<NodeMetadata> = {},
) {
  const node: LocatedNode = {
    operator,
    children: children.map((c) => c.node),
    wrappers: [],
    span,
    path,
    metrics: null,
    properties: Object.entries(options).map(([name, rawValue]) => ({
      name: name || null,
      rawValue,
      span,
    })),
  };
  const meta: NodeMetadata = {
    operator,
    path,
    outputSchema,
    partitioning: unknown(2),
    ordering: null,
    ...extra,
  };
  return {
    node,
    meta,
    bind(): Bound {
      const inputs = children.map((c) => c.physical);
      const op: PhysicalNode["op"] =
        operator === "DataSourceExec"
          ? { operator, table: "t", partitions: [] }
          : bindOperation(
              node,
              meta,
              inputs,
              children.map((c) => c.meta),
            );
      return {
        node,
        meta,
        physical: {
          id: "n",
          path,
          schema: outputSchema,
          partitions: meta.partitioning.count,
          op,
          children: inputs,
        },
      };
    },
  };
}
const scan = (fields: Field[], extra?: Partial<NodeMetadata>) =>
  plan("DataSourceExec", {}, [], fields, extra).bind();
function rejects(p: ReturnType<typeof plan>, code?: string) {
  assert.throws(p.bind, (error) => {
    assert.ok(error instanceof Incompatible);
    assert.deepEqual(error.diagnostic.path, path);
    assert.deepEqual(error.diagnostic.span, span);
    if (code) assert.equal(error.diagnostic.code, code);
    return true;
  });
}

test("physical projections preserve slots and compute typed, nullable integer outputs per batch", () => {
  const source = scan([
    field("k"),
    field("n", "Int32", true),
    field("wide", "Int64"),
  ]);
  const rows = [
    { id: "a", cells: [3, 40, 9007199254740993n] },
    { id: "b", cells: [1, null, -7n] },
    { id: "c", cells: [1, 2147483647, 9223372036854775807n] },
  ];
  assert.equal(source.physical.op.operator, "DataSourceExec");
  source.physical.op.partitions = [
    [{ sourcePartition: 0, sourceBatch: 0, rows }],
    [],
  ];
  const project = plan(
    "ProjectionExec",
    {
      expr: "[k@0 as key, n@1 as n, CAST(n@1 AS Int64) as wide_n, CAST(n@1 AS Int64) * 2 as doubled, n@1 + k@0 as sum, 10 - wide@2 as diff, wide@2 / 2 as half, wide@2 + 1 as next]",
    },
    [source],
    [
      field("key"),
      field("n", "Int32", true),
      field("wide_n", "Int64", true),
      field("doubled", "Int64", true),
      field("sum", "Int32", true),
      field("diff", "Int64"),
      field("half", "Int64"),
      field("next", "Int64"),
    ],
  ).bind();
  const { root } = preparePhysicalPlan({
    root: project.physical,
    batchSize: 2,
  });
  assert.deepEqual(
    root.batches.map((lane) => lane.map((b) => b.rows.length)),
    [[2, 1], []],
  );
  assert.deepEqual(
    root.batches[0].flatMap((b) => b.rows),
    [
      {
        id: "a",
        cells: [
          3,
          40,
          40n,
          80n,
          43,
          -9007199254740983n,
          4503599627370496n,
          9007199254740994n,
        ],
      },
      { id: "b", cells: [1, null, null, null, null, 17n, -3n, -6n] },
      {
        id: "c",
        cells: [
          1,
          2147483647,
          2147483647n,
          4294967294n,
          -2147483648,
          -9223372036854775797n,
          4611686018427387903n,
          -9223372036854775808n,
        ],
      },
    ],
  );
});

test("signed division truncates toward zero, propagates NULL and stops on invalid results", () => {
  const divide = {
    type: "Int64",
    left: { slot: 0 },
    binary: { op: "/", right: { slot: 1 } },
  } as const;
  assert.equal(projectValue(divide, [-7n, 2n]), -3n);
  assert.equal(projectValue(divide, [null, 0n]), null);
  assert.equal(projectValue(divide, [7n, null]), null);
  assert.throws(() => projectValue(divide, [7n, 0n]), /division by zero/);
  assert.throws(() => projectValue(divide, [-(1n << 63n), -1n]), /overflow/);
});

test("computed projections check operand types, aliases, ranges and distribution", () => {
  const source = scan([
    field("id"),
    field("v", "Int64"),
    field("label", "Utf8"),
  ]);
  const projection = (expr: string, type = "Int64") =>
    plan(
      "ProjectionExec",
      { expr: `[${expr} as result]` },
      [source],
      [field("result", type)],
    );
  for (const expr of [
    "TRY_CAST(id@0 AS Int64)",
    "CAST(label@2 AS Int64)",
    "CAST(v@1 AS Int32)",
    "v@1 * 9223372036854775808",
    "v@1 + id@0",
    "label@2 * 2",
    "v@1 + 2 * 3",
    "v@1 * 2.5",
    "v@1 || 1",
    "v@1 * 2 as hidden",
    "CAST(id@3 AS Int64) * 2",
  ])
    rejects(projection(expr));
  rejects(projection("id@0 * 2147483648", "Int32"));
  rejects(projection("CAST(id@0 AS Int64) * 2", "Int32"), "INVALID_SCHEMA");
  rejects(
    plan(
      "ProjectionExec",
      { expr: "[id@0 * 2 as id]" },
      [scan([field("id")], { partitioning: hash("id@0") })],
      [field("id")],
      { partitioning: hash("id@0") },
    ),
  );
});

test("slot-based unary expressions reject unsupported syntax, schema drift, wrappers and extra options", () => {
  const source = scan([field("id"), field("id", "Int32", true)]);
  const projection = (expr: string) =>
    plan("ProjectionExec", { expr }, [source], [field("b", "Int32", true)]);
  assert.deepEqual(projection("[id@1 as b]").bind().physical.op, {
    operator: "ProjectionExec",
    slots: [1],
  });
  for (const expr of [
    "[id@0 as b]",
    "[id@2 as b]",
    "[x@1 as b]",
    "[id@1 as c]",
    "[CAST(id@1 AS Int32) as b]",
    "[id@1 + 1.5 as b]",
  ])
    rejects(projection(expr));
  const wrapped = projection("[id@1 as b]");
  wrapped.node.wrappers = [{ operator: "BufferExec", span }];
  rejects(wrapped, "UNSUPPORTED_WRAPPER");
  const filter = (predicate: string) =>
    plan("FilterExec", { "": predicate }, [source], source.physical.schema);
  assert.deepEqual(filter("id@1 >= -1").bind().physical.op, {
    operator: "FilterExec",
    predicates: [{ slot: 1, comparison: ">=", threshold: -1 }],
  });
  assert.deepEqual(filter("id@1 IS NULL").bind().physical.op, {
    operator: "FilterExec",
    predicates: [{ slot: 1, comparison: "IS NULL" }],
  });
  rejects(filter("id@1 > 0 AND id@0 <= 2147483648"));
  rejects(filter("id@1 > 0 AND id@2 = 1"), "INVALID_COLUMN");
  rejects(filter("id@1 > 0 AND id@0 < 3 OR id@0 = 4"));
  rejects(filter("id@0 <= 0 AND "));
  rejects(filter(Array(17).fill("id@1 = 1").join(" AND ")));
  rejects(filter("id@1 > 2147483648"));
  rejects(filter("id@1 = 0 OR id@0 = 1"));
  rejects(
    plan(
      "FilterExec",
      { "": "id@1 = 0", fetch: "1" },
      [source],
      source.physical.schema,
    ),
  );
  rejects(
    plan("ProjectionExec", { expr: "[id@0 as id]" }, [], [field("id")]),
    "INVALID_ARITY",
  );
  rejects(
    plan("FutureExec", {}, [source], source.physical.schema),
    "UNSUPPORTED_OPERATOR",
  );
});

test("FilterExec binds its predicate before the exact, unaliased projection", () => {
  const id = field("id"),
    amount = field("amount");
  const input = scan([id, amount]);
  const filter = (projection: string, output = [id]) =>
    plan("FilterExec", { "": "amount@1 > 50", projection }, [input], output);
  assert.deepEqual(filter("[id@0]").bind().physical.op, {
    operator: "FilterExec",
    predicates: [{ slot: 1, comparison: ">", threshold: 50 }],
    projection: [0],
  });
  rejects(filter("[]"), "INVALID_SCHEMA");
  for (const expr of ["[id]", "[id@0 as id]", "[id@0 + 1]", "[id@0,]"])
    rejects(filter(expr), "UNSUPPORTED_EXPRESSION");
  for (const expr of ["[id@1]", "[id@2]"])
    rejects(filter(expr), "INVALID_COLUMN");
  for (const output of [
    [amount],
    [id, amount],
    [field("id", "Int64")],
    [{ ...id, nullable: true }],
  ])
    rejects(filter("[id@0]", output), "INVALID_SCHEMA");
});

test("FilterExec remaps hash slots and keeps only the surviving sort prefix", () => {
  const id = field("id"),
    amount = field("amount", "Int32", true);
  const filter = (
    projection: string,
    output: Field[],
    partitioning: Distribution,
  ) =>
    plan(
      "FilterExec",
      { "": "amount@1 IS NULL", projection },
      [
        scan([id, amount], {
          partitioning,
          ordering: {
            scope: "partition",
            keys: [key("id@0"), key("amount@1", 1)],
          },
        }),
      ],
      output,
    );
  const reordered = filter("[amount@1, id@0]", [amount, id], hash("id@0"));
  reordered.meta.partitioning = hash("id@1");
  reordered.meta.ordering = {
    scope: "partition",
    keys: [key("id@1", 1), key("amount@0")],
  };
  assert.deepEqual(reordered.bind().physical.op, {
    operator: "FilterExec",
    predicates: [{ slot: 1, comparison: "IS NULL" }],
    projection: [1, 0],
  });
  reordered.meta.partitioning = hash("amount@0");
  rejects(reordered, "INVALID_DISTRIBUTION");
  const range = sorted("id@0").partitioning!;
  const prefix = filter("[id@0]", [id], range);
  prefix.meta.partitioning = range;
  rejects(prefix, "INVALID_DISTRIBUTION");
  prefix.meta.ordering = { scope: "partition", keys: [key("id@0")] };
  assert.doesNotThrow(prefix.bind);
  const suffix = filter("[amount@1]", [amount], range);
  assert.doesNotThrow(suffix.bind);
  suffix.meta.ordering = { scope: "partition", keys: [key("amount@0")] };
  rejects(suffix, "INVALID_DISTRIBUTION");
});

test("global Partial and Final bind zero-based states through gather and a count(*) alias", () => {
  const amount = field("amount");
  const four = { partitioning: unknown(4) },
    one = { partitioning: unknown(1) };
  const input = plan(
    "FilterExec",
    { "": "amount@0 > 9999" },
    [scan([amount], four)],
    [amount],
    four,
  ).bind();
  const options = {
    gby: "[]",
    aggr: "[sum(orders.amount), max(orders.amount), avg(orders.amount), count(Int64(1))]",
  };
  const states = [
    field("sum(orders.amount)[sum]", "Int64", true),
    field("max(orders.amount)[value]", "Int32", true),
    field("avg(orders.amount)[count]", "UInt64", true),
    field("avg(orders.amount)[sum]", "Float64", true),
    field("count(Int64(1))[count]", "Int64"),
  ];
  const indices = [[0], [1], [2, 3], [4]];
  const column = (inputIndex: number) => ({
    kind: "column" as const,
    inputIndex,
  });
  const partial = plan(
    "AggregateExec",
    { ...options, mode: "Partial" },
    [input],
    states,
    {
      ...four,
      aggregateMode: "Partial",
      stateFieldIndices: indices,
      aggregateArguments: [
        [{ kind: "cast", type: "Int64", input: column(0) }],
        [column(0)],
        [{ kind: "cast", type: "Float64", input: column(0) }],
        [{ kind: "literal", type: "Int64", value: 1n }],
      ],
    },
  );
  const bound = partial.bind();
  const measures = ["SUM", "MAX", "AVG", "COUNT"].map((fn, i) => ({
    fn,
    slot: fn === "COUNT" ? null : 0,
    states: indices[i],
  }));
  const base = { operator: "AggregateExec", keys: [], clustering: "None" };
  assert.deepEqual(bound.physical.op, { ...base, mode: "Partial", measures });
  const gathered = plan(
    "CoalescePartitionsExec",
    {},
    [bound],
    states,
    one,
  ).bind();
  const schema = [
    field("sum(orders.amount)", "Int64", true),
    field("max(orders.amount)", "Int32", true),
    field("avg(orders.amount)", "Float64", true),
    field("count(Int64(1))", "Int64"),
  ];
  const final = (child: Bound) =>
    plan("AggregateExec", { ...options, mode: "Final" }, [child], schema, {
      ...one,
      aggregateMode: "Final",
      aggregateArguments: indices.map((slots) => slots.map(column)),
    });
  rejects(final(bound), "INVALID_DISTRIBUTION");
  rejects(final(scan(states, one)), "INVALID_AGGREGATE_STATE");
  const swapped = final(gathered);
  swapped.meta.aggregateArguments = [
    [column(0)],
    [column(1)],
    [column(3), column(2)],
    [column(4)],
  ];
  rejects(swapped, "INVALID_AGGREGATE_ARGUMENT");
  const result = final(gathered).bind();
  assert.deepEqual(result.physical.op, {
    ...base,
    mode: "Final",
    measures: measures.map((m) => ({ ...m, slot: null })),
  });
  const project = plan(
    "ProjectionExec",
    {
      expr: "[sum(orders.amount)@0 as sum(orders.amount), max(orders.amount)@1 as max(orders.amount), avg(orders.amount)@2 as avg(orders.amount), count(Int64(1))@3 as count(*)]",
    },
    [result],
    [...schema.slice(0, 3), field("count(*)", "Int64")],
    one,
  );
  assert.deepEqual(project.bind().physical.op, {
    operator: "ProjectionExec",
    slots: [0, 1, 2, 3],
  });
  partial.meta.outputSchema = states.map((f, i) =>
    i === 2 ? { ...f, type: "Int64" } : f,
  );
  rejects(partial, "INVALID_SCHEMA");
  partial.meta.outputSchema = states;
  partial.meta.stateFieldIndices = [[0], [1], [3, 2], [4]];
  rejects(partial, "INVALID_AGGREGATE_STATE");
});

test("global aggregates require unclustered measures and a single final partition", () => {
  const one = { partitioning: unknown(1) };
  const id = field("id");
  const input = scan([id], one);
  const single = (child: Bound, options: Record<string, string> = {}) =>
    plan(
      "AggregateExec",
      { mode: "Single", gby: "[]", aggr: "[max(o.id)]", ...options },
      [child],
      [field("max(o.id)", "Int32", true)],
      { ...one, aggregateMode: options.mode ?? "Single" },
    );
  assert.deepEqual(single(input).bind().physical.op, {
    operator: "AggregateExec",
    mode: "Single",
    keys: [],
    clustering: "None",
    measures: [{ fn: "MAX", slot: 0, states: [] }],
  });
  rejects(single(scan([id])), "INVALID_DISTRIBUTION");
  rejects(single(scan([id, id], one)), "AMBIGUOUS_COLUMN");
  rejects(single(input, { aggr: "[]" }), "UNSUPPORTED_EXPRESSION");
  for (const group_clustering_mode of ["Full", "Partial([0])"])
    rejects(single(input, { group_clustering_mode }), "UNSUPPORTED_CLUSTERING");
  for (const mode of ["FinalPartitioned", "SinglePartitioned"])
    rejects(single(input, { mode }), "INVALID_AGGREGATE_MODE");
  const partial = plan(
    "AggregateExec",
    { mode: "Partial", gby: "[]", aggr: "[max(o.id)]" },
    [scan([id], sorted("id@0"))],
    [field("max(o.id)[value]", "Int32", true)],
    { aggregateMode: "Partial", stateFieldIndices: [[0]] },
  );
  assert.doesNotThrow(partial.bind);
  partial.meta.partitioning = unknown(1);
  rejects(partial, "INVALID_DISTRIBUTION");
});

test("Partial and FinalPartitioned agree on ordered Arrow states through an exchange", () => {
  const region = field("region", "Utf8");
  const input = scan([field("amount"), region]);
  const expressions = [
    "count(Int64(1))",
    "avg(o.amount)",
    "sum(o.amount)",
    "max(o.amount)",
  ];
  const aggr = `[${expressions.join(", ")}]`;
  const states = [
    region,
    field("count(Int64(1))[count]", "Int64"),
    field("avg(o.amount)[count]", "UInt64", true),
    field("avg(o.amount)[sum]", "Float64", true),
    field("sum(o.amount)[sum]", "Int64", true),
    field("max(o.amount)[value]", "Int32", true),
  ];
  const indices = [[1], [2, 3], [4], [5]];
  const partial = (stateFieldIndices = indices) =>
    plan(
      "AggregateExec",
      { mode: "Partial", gby: "[region@1 as region]", aggr },
      [input],
      states,
      { aggregateMode: "Partial", stateFieldIndices },
    );
  rejects(partial([[1], [3, 2], [4], [5]]));
  const bound = partial().bind();
  const measures = expressions.map((expr, i) => ({
    fn: expr.split("(")[0].toUpperCase(),
    slot: i === 0 ? null : 0,
    states: indices[i],
  }));
  assert.deepEqual(bound.physical.op, {
    operator: "AggregateExec",
    mode: "Partial",
    keys: [1],
    clustering: "None",
    measures,
  });
  const partitioning = hash("region@0");
  const exchange = (input_partitions: string) =>
    plan(
      "RepartitionExec",
      { partitioning: "Hash([region@0], 2)", input_partitions },
      [bound],
      states,
      { partitioning },
    );
  rejects(exchange("1"));
  const wide = plan(
    "RepartitionExec",
    { partitioning: "Hash([region@0], 6)", input_partitions: "2" },
    [bound],
    states,
    { partitioning: { ...partitioning, count: 6 } },
  );
  assert.equal(wide.bind().physical.partitions, 6);
  wide.meta.partitioning = partitioning;
  rejects(wide, "UNSUPPORTED_EXPRESSION");
  const shuffled = exchange("2").bind();
  const schema = [
    region,
    field(expressions[0], "Int64"),
    field(expressions[1], "Float64", true),
    field(expressions[2], "Int64", true),
    field(expressions[3], "Int32", true),
  ];
  const final = (child: Bound, list = aggr) =>
    plan(
      "AggregateExec",
      { mode: "FinalPartitioned", gby: "[region@0 as region]", aggr: list },
      [child],
      schema,
      { aggregateMode: "FinalPartitioned", partitioning },
    );
  assert.deepEqual(final(shuffled).bind().physical.op, {
    operator: "AggregateExec",
    mode: "FinalPartitioned",
    keys: [0],
    clustering: "None",
    measures: measures.map((m) => ({ ...m, slot: null })),
  });
  rejects(final(bound));
  rejects(final(shuffled, aggr.replace("avg(o.amount)", "avg(o.other)")));
  rejects(final(scan(states, { partitioning })));
  const project = plan(
    "ProjectionExec",
    { expr: "[avg(o.amount)@2 as mean, region@0 as r]" },
    [final(shuffled).bind()],
    [field("mean", "Float64", true), field("r", "Utf8")],
    { partitioning: hash("r@1") },
  );
  assert.deepEqual(project.bind().physical.op, {
    operator: "ProjectionExec",
    slots: [2, 0],
  });
  project.meta.partitioning = hash("r@0");
  rejects(project);
});

test("Left join projection uses concatenated offsets, but a qualified aggregate name cannot disambiguate slots", () => {
  const id = field("id");
  const left = scan([id], { partitioning: unknown(1) });
  const right = scan([id, field("user_id")]);
  const join = (projection: string) =>
    plan(
      "HashJoinExec",
      {
        mode: "CollectLeft",
        join_type: "Left",
        on: "[(id@0, user_id@1)]",
        projection,
      },
      [left, right],
      [id, field("id", "Int32", true)],
    );
  rejects(join("[id@0, id@0]"));
  const joined = join("[id@0, id@1]").bind();
  assert.deepEqual(joined.physical.op, {
    operator: "HashJoinExec",
    mode: "CollectLeft",
    type: "Left",
    buildKey: 0,
    probeKey: 1,
    projection: [0, 1],
  });
  const partial = (expr: string) =>
    plan(
      "AggregateExec",
      { mode: "Partial", gby: "[id@0 as id]", aggr: `[${expr}]` },
      [joined],
      [id, field(`${expr}[count]`, "Int64")],
      { aggregateMode: "Partial", stateFieldIndices: [[1]] },
    );
  rejects(partial("count(o.id)"), "AMBIGUOUS_COLUMN");
  const bySlot = partial("count(o.id)");
  bySlot.meta.aggregateArguments = [[{ kind: "column", inputIndex: 1 }]];
  assert.deepEqual(bySlot.bind().physical.op, {
    operator: "AggregateExec",
    mode: "Partial",
    clustering: "None",
    keys: [0],
    measures: [{ fn: "COUNT", slot: 1, states: [1] }],
  });
  for (const bad of [
    [],
    [[]],
    [[{ kind: "column", inputIndex: 2 }]],
    [[{ kind: "literal", type: "Int64", value: 1n }]],
    [
      [
        {
          kind: "cast",
          type: "Int8",
          input: { kind: "column", inputIndex: 1 },
        },
      ],
    ],
    [[{ kind: "expression", expression: "o.id", children: [] }]],
  ] as const) {
    bySlot.meta.aggregateArguments = bad;
    rejects(bySlot, "INVALID_AGGREGATE_ARGUMENT");
  }
  rejects(partial("count(CAST(o.id AS Int64))"));
  rejects(partial("count(DISTINCT o.id)"));
});

test("Partitioned joins require exact, co-located keys; a removed hash key is not a distribution proof", () => {
  const build = scan([field("id"), field("tier", "Utf8")], {
    partitioning: hash("id@0"),
  });
  const probe = (partitioning: Distribution) =>
    scan([field("uid"), field("v")], { partitioning });
  const join = (right: Bound) =>
    plan(
      "HashJoinExec",
      {
        mode: "Partitioned",
        join_type: "Inner",
        on: "[(id@0, uid@0)]",
        projection: "[v@3, tier@1]",
      },
      [build, right],
      [field("v"), field("tier", "Utf8")],
      {
        partitioning: {
          kind: "hash",
          count: 2,
          expressions: ["uid@2"],
          keys: [{ expression: "uid@2", outputIndex: null }],
        },
      },
    );
  rejects(join(probe(unknown(2))));
  rejects(join(probe(hash("v@1"))));
  rejects(join(probe(hash("uid@0", "v@1"))));
  const result = join(probe(hash("uid@0"))).bind();
  rejects(
    plan(
      "AggregateExec",
      {
        mode: "SinglePartitioned",
        gby: "[tier@1 as tier]",
        aggr: "[sum(o.v)]",
      },
      [result],
      [field("tier", "Utf8"), field("sum(o.v)", "Int64", true)],
      { partitioning: hash("tier@0"), aggregateMode: "SinglePartitioned" },
    ),
  );
});

test("a join projecting away both range keys keeps probe width but loses its range and order", () => {
  const id = field("id"),
    payload = field("payload");
  const join = plan(
    "HashJoinExec",
    {
      mode: "CollectLeft",
      join_type: "Inner",
      on: "[(id@0, id@0)]",
      projection: "[payload@2]",
    },
    [
      scan([id], { partitioning: unknown(1) }),
      scan([id, payload], sorted("id@0")),
    ],
    [payload],
  );
  assert.doesNotThrow(join.bind);
  join.meta.partitioning = unknown(1);
  rejects(join, "INVALID_DISTRIBUTION");
  join.meta.partitioning = sorted("payload@0").partitioning!;
  rejects(join, "INVALID_DISTRIBUTION");
  join.meta.partitioning = unknown(2);
  join.meta.ordering = { scope: "partition", keys: [key("payload@0")] };
  rejects(join, "INVALID_DISTRIBUTION");
});

test("range subset grouping, inner key equivalence and clustering require proof on the input", () => {
  const id = field("id"),
    name = field("name", "Utf8"),
    trips = field("trips", "Int64");
  const build = scan([id, name], sorted("id@0"));
  const probe = (cut: number) =>
    scan([field("station_id"), trips], sorted("station_id@0", cut));
  const join = (cut: number) =>
    plan(
      "HashJoinExec",
      {
        mode: "Partitioned",
        join_type: "Inner",
        on: "[(id@0, station_id@0)]",
        projection: "[id@0, name@1, trips@3]",
      },
      [build, probe(cut)],
      [id, name, trips],
      sorted("id@0"),
    );
  rejects(join(4));
  const joined = join(3).bind();
  const aggregate = (group_clustering_mode: string) =>
    plan(
      "AggregateExec",
      {
        mode: "SinglePartitioned",
        gby: "[id@0 as id, name@1 as name]",
        aggr: "[max(h.trips)]",
        group_clustering_mode,
      },
      [joined],
      [id, name, field("max(h.trips)", "Int64", true)],
      { ...sorted("id@0"), aggregateMode: "SinglePartitioned" },
    );
  assert.deepEqual(aggregate("Partial([0])").bind().physical.op, {
    operator: "AggregateExec",
    mode: "SinglePartitioned",
    keys: [0, 1],
    clustering: "Partial([0])",
    measures: [{ fn: "MAX", slot: 2, states: [] }],
  });
  rejects(aggregate("Full"));
  rejects(aggregate("Partial([1])"));
  const coalesced = plan("CoalescePartitionsExec", {}, [build], [id, name], {
    partitioning: unknown(1),
  }).bind();
  assert.deepEqual(coalesced.physical.op, {
    operator: "CoalescePartitionsExec",
  });
  assert.doesNotThrow(
    plan(
      "HashJoinExec",
      {
        mode: "CollectLeft",
        join_type: "Inner",
        on: "[(id@0, station_id@0)]",
        projection: "[id@0, name@1, trips@3]",
      },
      [coalesced, probe(3)],
      [id, name, trips],
      sorted("id@0"),
    ).bind,
  );
});

test("Single and partitioned modes check input counts, state types and ownership", () => {
  const group = field("k");
  const count = field("n", "Int64");
  const schema = [group, field("sum(t.n)", "Int64", true)];
  const options = { mode: "Single", gby: "[k@0 as k]", aggr: "[sum(t.n)]" };
  const source = scan([group, count], { partitioning: unknown(1) });
  const extra = { partitioning: unknown(1), aggregateMode: "Single" };
  const single = plan("AggregateExec", options, [source], schema, extra);
  assert.deepEqual(single.bind().physical.op, {
    operator: "AggregateExec",
    mode: "Single",
    keys: [0],
    clustering: "None",
    measures: [{ fn: "SUM", slot: 1, states: [] }],
  });
  rejects(
    plan("AggregateExec", options, [source], schema, {
      ...extra,
      aggregateMode: "PartialReduce",
    }),
  );
  rejects(
    plan("AggregateExec", options, [source], schema, {
      ...extra,
      stateFieldIndices: [[1]],
    }),
  );
  rejects(
    plan(
      "AggregateExec",
      options,
      [source],
      [group, field("sum(t.n)", "Float64", true)],
      extra,
    ),
  );
  const partitioning = { ...hash("k@0"), count: 1 };
  const bad = scan([group, count], { partitioning });
  rejects(
    plan(
      "AggregateExec",
      { ...options, mode: "SinglePartitioned" },
      [bad],
      schema,
      { partitioning, aggregateMode: "SinglePartitioned" },
    ),
    "INVALID_DISTRIBUTION",
  );
  const rr = plan(
    "RepartitionExec",
    { partitioning: "RoundRobinBatch(2)", input_partitions: "1" },
    [source],
    [group, count],
    { partitioning: { kind: "roundRobin", count: 2 } },
  );
  assert.deepEqual(rr.bind().physical.op, {
    operator: "RepartitionExec",
    mode: "RoundRobinBatch",
    keys: [],
  });
  rejects(plan("AggregateExec", options, [rr.bind()], schema, extra));
});

test("Full clustering keeps an ordered tuple only with its matching sorted prefix", () => {
  const fields = [field("station_id"), field("start_hour")];
  const layout: Partial<NodeMetadata> = {
    ...sorted("station_id@0"),
    ordering: {
      scope: "partition",
      keys: [key("station_id@0"), key("start_hour@1", 1)],
    },
  };
  const aggr = (input: Bound) =>
    plan(
      "AggregateExec",
      {
        mode: "SinglePartitioned",
        gby: "[station_id@0 as station_id, start_hour@1 as start_hour]",
        aggr: "[count(Int64(1))]",
        group_clustering_mode: "Full",
      },
      [input],
      [...fields, field("count(Int64(1))", "Int64")],
      { ...layout, aggregateMode: "SinglePartitioned" },
    );
  assert.doesNotThrow(aggr(scan(fields, layout)).bind);
  rejects(aggr(scan(fields, sorted("station_id@0"))));
  rejects(aggr(scan(fields, { ...layout, partitioning: unknown(2) })));
  rejects(aggr(scan(fields, { ...layout, ordering: null })));
});

test("sort and merge validate every ordered column, direction, null placement and partition", () => {
  const fields = [field("code"), field("amount", "Int64", true)];
  const keys = [
    { ...key("amount@1", 1), descending: true },
    { ...key("code@0"), nullsFirst: false },
  ];
  const expr = "[amount@1 DESC, code@0 ASC NULLS LAST]";
  const sort = (options = {}) =>
    plan(
      "SortExec",
      { expr, preserve_partitioning: "[true]", ...options },
      [scan(fields)],
      fields,
      {
        ordering: { keys, scope: "partition" },
      },
    );
  const bound = sort().bind();
  assert.deepEqual(bound.physical.op, {
    operator: "SortExec",
    keys: [
      { slot: 1, descending: true, nullsFirst: true },
      { slot: 0, descending: false, nullsFirst: false },
    ],
    preservePartitioning: true,
    inputOrdered: false,
  });
  rejects(sort({ expr: "[amount@1 DESC, code@0 ASC]" }));
  rejects(sort({ expr: "[amount@1 ASC, code@0 ASC NULLS LAST]" }));
  rejects(sort({ preserve_partitioning: "[false]" }));
  rejects(sort({ "": "TopK(fetch=3) trailing" }));
  const merge = (child: Bound) =>
    plan("SortPreservingMergeExec", { "": expr }, [child], fields, {
      ordering: { keys, scope: "global" },
      partitioning: unknown(1),
    });
  assert.equal(merge(bound).bind().physical.partitions, 1);
  rejects(merge(scan(fields)), "INVALID_DISTRIBUTION");
  const conflict = merge(bound);
  conflict.meta.ordering = { scope: "partition", keys };
  rejects(conflict, "INVALID_DISTRIBUTION");
});

test("limits preserve local lanes, require a single global input and parse bounded fetch exactly", () => {
  const fields = [field("id")];
  const source = scan(fields);
  const local = plan("LocalLimitExec", { fetch: "7" }, [source], fields).bind();
  assert.deepEqual(local.physical.op, {
    operator: "LocalLimitExec",
    fetch: 7,
    skip: 0,
  });
  const one = { partitioning: unknown(1) };
  const gather = plan(
    "CoalescePartitionsExec",
    { fetch: "7" },
    [local],
    fields,
    one,
  ).bind();
  assert.deepEqual(gather.physical.op, {
    operator: "CoalescePartitionsExec",
    fetch: 7,
  });
  const global = (fetch: string, child = gather) =>
    plan("GlobalLimitExec", { skip: "2", fetch }, [child], fields, one);
  assert.deepEqual(global("5").bind().physical.op, {
    operator: "GlobalLimitExec",
    skip: 2,
    fetch: 5,
  });
  assert.deepEqual(global("None").bind().physical.op, {
    operator: "GlobalLimitExec",
    skip: 2,
    fetch: null,
  });
  rejects(global("5", local), "INVALID_DISTRIBUTION");
  for (const value of ["-1", "3.5", "4 trailing", "9007199254740992"])
    rejects(global(value));
  rejects(plan("LocalLimitExec", { skip: "3", fetch: "4" }, [source], fields));
});
