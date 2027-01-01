import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { importPhysicalPlan } from "../../src/planImport/importPlan.ts";
import type {
  NodeMetadata,
  ParsedNode,
  StrictParser,
} from "../../src/planImport/contract.ts";
import {
  preparePhysicalPlan,
  physicalFrame,
} from "../../src/core/physical/playback.ts";
import type { PhysicalNode } from "../../src/core/physical/types.ts";

const span = { line: 1, start: 0, end: 10 };
function node(
  operator: string,
  props: [string | null, string][],
  ...children: ParsedNode[]
): ParsedNode {
  return {
    operator,
    children,
    span,
    metrics: null,
    wrappers: [],
    properties: props.map(([name, rawValue]) => ({ name, rawValue, span })),
  };
}
const parser =
  (root: ParsedNode): StrictParser =>
  (originalText) => ({ ok: true, originalText, root });
const field = (name: string, type = "Int32") => ({
  name,
  type,
  nullable: false,
});
const scan = node("DataSourceExec", [
  ["partitions", "2"],
  ["partition_sizes", "[1, 1]"],
]);
const text = "DataSourceExec: partitions=2, partition_sizes=[1, 1]";
const first = 9007199254740993n;
test("scan and filter pacing reflects rows examined and retained; project after testing the original slot", () => {
  const fields = [field("id"), field("v")];
  const source: PhysicalNode = {
    id: "1",
    path: [0],
    schema: fields,
    children: [],
    partitions: 3,
    op: {
      operator: "DataSourceExec",
      table: "t",
      partitions: [[0, 0, 1, 0], [1, 1, 1, 1], [1]].map((values, p) => [
        {
          sourcePartition: p,
          sourceBatch: 0,
          rows: values.map((v, i) => ({ id: `${p}:${i}`, cells: [i, v] })),
        },
      ]),
    },
  };
  const root: PhysicalNode = {
    id: "0",
    path: [],
    schema: [fields[0]],
    children: [source],
    partitions: 3,
    op: {
      operator: "FilterExec",
      predicates: [{ slot: 1, comparison: "=", threshold: 1 }],
      projection: [0],
    },
  };
  const run = preparePhysicalPlan({ root, batchSize: 4 });
  const [filter, scan] = run.stages;
  assert.ok(scan.batches[2][0].at < scan.batches[0][0].at);
  const duration = (p: number) => {
    const u = filter.updates.find((u) => u.partition === p && u.input)!;
    return u.at - u.start;
  };
  assert.ok(duration(2) < duration(0) && duration(0) < duration(1));
  assert.deepEqual(
    filter.batches[0][0].rows.map((r) => r.cells),
    [[2]],
  );
  assert.deepEqual(filter.updates.find((u) => u.partition === 0)?.mask, [
    "FALSE",
    "FALSE",
    "TRUE",
    "FALSE",
  ]);
  assert.deepEqual(
    filter.updates.find((u) => u.partition === 0)?.buffered?.[0].cells,
    [2],
  );
  assert.deepEqual(
    preparePhysicalPlan({ root, batchSize: 4 }).stops,
    run.stops,
  );
});

test("early emission affects only the chosen grouped Partial and leaves final values unchanged", () => {
  const schema = [field("key")];
  const source: PhysicalNode = {
    id: "2",
    path: [0, 0],
    schema,
    partitions: 1,
    children: [],
    op: {
      operator: "DataSourceExec",
      table: "t",
      partitions: [
        [1, 1, 1].map((v, i) => ({
          sourcePartition: 0,
          sourceBatch: i,
          rows: [{ id: String(i), cells: [v] }],
        })),
      ],
    },
  };
  const partial: PhysicalNode = {
    id: "1",
    path: [0],
    schema: [...schema, field("count", "Int64")],
    partitions: 1,
    children: [source],
    op: {
      operator: "AggregateExec",
      keys: [0],
      mode: "Partial",
      clustering: "None",
      measures: [{ fn: "COUNT", slot: null, states: [1] }],
    },
  };
  const root: PhysicalNode = {
    ...partial,
    id: "0",
    path: [],
    children: [partial],
    op: {
      operator: "AggregateExec",
      keys: [0],
      mode: "Final",
      clustering: "None",
      measures: [{ fn: "COUNT", slot: null, states: [1] }],
    },
  };
  const plan = { root, batchSize: 4 };
  const normal = preparePhysicalPlan(plan);
  const under = preparePhysicalPlan(plan, ["1"]);
  assert.equal(normal.stages[1].batches[0].length, 1);
  assert.equal(under.stages[1].batches[0].length, 3);
  assert.equal(
    under.stages[1].updates.filter((u) => u.phase === "Pressure flush").length,
    3,
  );
  assert.deepEqual(under.root.batches[0][0].rows[0].cells, [1, 3n]);
  assert.throws(() => preparePhysicalPlan(plan, ["0"]), /Partial/);
});

test("a direct probe waits for its index; an exchange can prepare but cannot return early", () => {
  const schema = [field("key")];
  function source(id: string, values: number[]): PhysicalNode {
    return {
      id,
      path: [],
      schema,
      children: [],
      partitions: 1,
      op: {
        operator: "DataSourceExec",
        table: id,
        partitions: [
          values.map((value, i) => ({
            sourcePartition: 0,
            sourceBatch: i,
            rows: [{ id: `${id}-${i}`, cells: [value] }],
          })),
        ],
      },
    };
  }
  const build = source("build", [1, 2, 3, 4, 5]);
  const direct = source("probe", [3, 2, 1]);
  const exchange: PhysicalNode = {
    id: "exchange",
    path: [1],
    schema,
    children: [direct],
    partitions: 1,
    op: { operator: "RepartitionExec", mode: "RoundRobinBatch", keys: [] },
  };
  for (const probe of [direct, exchange]) {
    const root: PhysicalNode = {
      id: "join",
      path: [],
      schema,
      children: [build, probe],
      partitions: 1,
      op: {
        operator: "HashJoinExec",
        type: "Inner",
        mode: "CollectLeft",
        buildKey: 0,
        probeKey: 0,
        projection: [0],
      },
    };
    const run = preparePhysicalPlan({ root, batchSize: 2 });
    const ready = run.root.readyAt![0];
    const edge = run.root.children[1];
    if (probe === direct) assert.equal(edge.updates[0].start, ready);
    else {
      assert.equal(edge.children[0].updates[0].start, 0);
      assert.ok(edge.updates.some((u) => u.routes && u.at < ready));
    }
    assert.ok(edge.batches[0].every((b) => b.at >= ready));
    assert.equal(physicalFrame(run, ready).results[0].length, 0);
    assert.deepEqual(
      physicalFrame(run, run.duration).results[0].flatMap((b) =>
        b.rows.map((r) => r.cells[0]),
      ),
      [3, 2, 1],
    );
  }
});

test("gather forwards whole ready batches, and only committed filter outputs reach the projection", () => {
  const schema = [field("v")];
  const source: PhysicalNode = {
    id: "3",
    path: [0, 0, 0],
    schema,
    children: [],
    partitions: 2,
    op: {
      operator: "DataSourceExec",
      table: "t",
      partitions: [
        [1, 3, 7],
        [8, 2],
      ].map((vs, p) => [
        {
          sourcePartition: p,
          sourceBatch: 0,
          rows: vs.map((v) => ({ id: String(v), cells: [v] })),
        },
      ]),
    },
  };
  const gather: PhysicalNode = {
    id: "2",
    path: [0, 0],
    schema,
    children: [source],
    partitions: 1,
    op: { operator: "CoalescePartitionsExec" },
  };
  const filter: PhysicalNode = {
    id: "1",
    path: [0],
    schema,
    children: [gather],
    partitions: 1,
    op: {
      operator: "FilterExec",
      predicates: [{ slot: 0, comparison: ">", threshold: 6 }],
    },
  };
  const root: PhysicalNode = {
    id: "0",
    path: [],
    schema,
    children: [filter],
    partitions: 1,
    op: { operator: "ProjectionExec", slots: [0] },
  };
  const run = preparePhysicalPlan({ root, batchSize: 4 });
  const [output, matched, merged] = run.stages;
  // The smaller slice finishes first; gather preserves arrival order.
  assert.deepEqual(
    merged.batches[0].map((b) => b.rows.length),
    [2, 3],
  );
  assert.equal(matched.updates[0].buffered?.length, 1);
  assert.equal(output.updates[0].input, matched.batches[0][0]);
  assert.ok(output.updates[0].start > matched.updates[1].at);
  assert.deepEqual(
    output.batches[0][0].rows.map((r) => r.cells[0]),
    [8, 7],
  );
});
function fixture() {
  const partitioning = { kind: "unknown" as const, count: 2 };
  const fields = [field("key", "Int64"), field("value")];
  const dataset = { id: "isolated", version: "1" };
  const settings = { targetPartitions: 2, batchSize: 2, rangeLayout: false };
  const request = {
    version: 1,
    id: "v2",
    simulationInputs: { version: 2 },
    settings,
    dataset,
    action: "explain",
  };
  const batches: (number | bigint | null)[][][] = [
    [
      [first, 1],
      [first + 1n, 2],
      [first + 2n, 3],
    ],
    [[first + 3n, 4]],
  ];
  const tables = [{ name: "items", fields, partitions: [{ batches }] }];
  const nodes: NodeMetadata[] = [
    {
      operator: "DataSourceExec",
      path: [],
      outputSchema: fields,
      partitioning,
      ordering: null,
    },
  ];
  const scans = [
    {
      operator: "DataSourceExec",
      path: [] as number[],
      partitioning,
      ordering: null,
      table: "items",
      fetch: null,
      outputSchema: fields.map((f, sourceIndex) => ({ ...f, sourceIndex })),
      partitions: batches.map((rows, index) => ({
        index,
        batches: [
          { sourcePartition: 0, sourceBatch: index, rowCount: rows.length },
        ],
      })),
    },
  ];
  const input = {
    status: "available" as const,
    version: 2,
    request,
    physicalPlan: text,
    planFingerprint: createHash("sha256").update(text).digest("hex"),
    packageVersion: "test",
    wasmFingerprint: "wasm",
    bindingId: "test",
    dataset: { ...dataset, layout: "default", fingerprint: "sample" },
    engineVersion: "56.0.0",
    effectiveSettings: settings,
    nodes,
    scans,
    tables,
  };
  function run() {
    const { physicalPlan, request, engineVersion, ...manifest } = input;
    return {
      request,
      physicalPlan,
      engineVersion,
      status: "ok",
      simulationInputs: structuredClone({ ...manifest, tables: undefined }),
    };
  }
  return { input, run };
}

test("Run accepts only the original completed V2 submission, never a substitute plan", async () => {
  const { input, run } = fixture();
  input.request.action = "run";
  const completed = run();
  const parse = parser(scan);
  const result = await importPhysicalPlan(completed, input, parse);
  assert.equal(result.status, "ready");
  for (const changed of [
    { status: "cancelled" },
    { status: "error" },
    { physicalPlan: undefined },
    { physicalPlan: text + ", fetch=1" },
    { request: { ...completed.request, action: "explain" } },
    { request: { ...completed.request, sql: "SELECT 1" } },
  ]) {
    const rejected = await importPhysicalPlan(
      { ...completed, ...changed },
      input,
      parse,
    );
    assert.equal(rejected.status, "unsupported");
    assert.equal(rejected.diagnostics[0].code, "BINDING_MISMATCH");
  }
});

test("physical width, not target, governs playback and the partition-limit diagnostic", async () => {
  for (const count of [6, 8, 9]) {
    const { input, run } = fixture();
    const sizes = `[1, 1${", 0".repeat(count - 2)}]`;
    input.nodes[0].partitioning.count = count;
    for (let index = 2; index < count; index++)
      input.scans[0].partitions.push({ index, batches: [] });
    input.physicalPlan = `DataSourceExec: partitions=${count}, partition_sizes=${sizes}`;
    input.planFingerprint = createHash("sha256")
      .update(input.physicalPlan)
      .digest("hex");
    const result = await importPhysicalPlan(
      run(),
      input,
      parser(
        node("DataSourceExec", [
          ["partitions", String(count)],
          ["partition_sizes", sizes],
        ]),
      ),
    );
    if (count > 8) {
      assert.equal(result.status, "unsupported");
      assert.equal(result.diagnostics[0].code, "PARTITION_LIMIT");
      assert.match(result.diagnostics[0].message, /9.*8/);
      assert.equal(result.tree.length, 1);
    } else {
      assert.equal(result.status, "ready");
      const sim = preparePhysicalPlan(result.plan);
      assert.equal(sim.root.batches.length, count);
      assert.ok(physicalFrame(sim, sim.duration).ended.every(Boolean));
    }
  }
});

test("inclusive AND uses SQL three-valued logic before projection and flushes surviving rows", async () => {
  const { input, run } = fixture();
  const expr = "hour@0 >= 6 AND hour@0 <= 8 AND duration@1 >= 80";
  const fields = [field("hour"), field("duration")].map((f) => ({
    ...f,
    nullable: true,
  }));
  input.tables[0].fields = fields;
  input.tables[0].partitions[0].batches = [
    [
      [6, 80],
      [8, 81],
      [9, 80],
    ],
    [
      [7, 79],
      [5, 90],
      [7, null],
      [null, 1],
      [null, null],
    ],
  ];
  const binding = input.scans[0];
  binding.outputSchema = fields.map((f, sourceIndex) => ({
    ...f,
    sourceIndex,
  }));
  binding.path = [0];
  binding.partitions[1].batches[0].rowCount = 5;
  input.nodes[0].path = [0];
  input.nodes[0].outputSchema = fields;
  input.nodes.unshift({
    ...input.nodes[0],
    operator: "FilterExec",
    path: [],
    outputSchema: [fields[1]],
  });
  input.physicalPlan = `FilterExec: ${expr}, projection=[duration@1]\n  ${text}`;
  input.planFingerprint = createHash("sha256")
    .update(input.physicalPlan)
    .digest("hex");
  const result = await importPhysicalPlan(
    run(),
    input,
    parser(
      node(
        "FilterExec",
        [
          [null, expr],
          ["projection", "[duration@1]"],
        ],
        scan,
      ),
    ),
  );
  assert.equal(result.status, "ready");
  const { root } = preparePhysicalPlan(result.plan);
  const mask = (p: number) =>
    root.updates.filter((u) => u.partition === p).flatMap((u) => u.mask ?? []);
  assert.deepEqual(mask(0), ["TRUE", "TRUE", "FALSE"]);
  assert.deepEqual(mask(1), ["FALSE", "FALSE", "UNKNOWN", "FALSE", "UNKNOWN"]);
  assert.deepEqual(
    root.batches.flat().flatMap((b) => b.rows.map((r) => r.cells)),
    [[80], [81]],
  );
});

test("memory fetch requires matching text and binding and leaves original batches intact", async () => {
  const { input, run } = fixture();
  input.physicalPlan += ", fetch=1";
  input.planFingerprint = createHash("sha256")
    .update(input.physicalPlan)
    .digest("hex");
  const parse = parser(
    node("DataSourceExec", [
      ["partitions", "2"],
      ["partition_sizes", "[1, 1]"],
      ["fetch", "1"],
    ]),
  );
  for (const fetch of [null, 2, 1]) {
    Object.assign(input.scans[0], { fetch });
    const result = await importPhysicalPlan(run(), input, parse);
    if (fetch !== 1) {
      assert.equal(result.status, "unsupported");
      continue;
    }
    assert.equal(result.status, "ready");
    if (result.status === "ready") {
      assert.deepEqual(
        preparePhysicalPlan(result.plan).root.batches.map(
          (l) => l.flatMap((b) => b.rows).length,
        ),
        [1, 1],
      );
      assert.equal(input.tables[0].partitions[0].batches[0].length, 3);
    }
  }
});

test("a projected filter can carry row counts but no columns into a global COUNT", async () => {
  const { input, run } = fixture();
  Object.assign(input.request, {
    sql: "SELECT COUNT(*) FROM items WHERE value > 1",
  });
  const filtered = node(
    "FilterExec",
    [
      [null, "value@1 > 1"],
      ["projection", "[]"],
    ],
    scan,
  );
  const root = node(
    "AggregateExec",
    [
      ["mode", "Partial"],
      ["gby", "[]"],
      ["aggr", "[count(Int64(1))]"],
    ],
    filtered,
  );
  input.physicalPlan = `AggregateExec: mode=Partial, gby=[], aggr=[count(Int64(1))]\n  FilterExec: value@1 > 1, projection=[]\n    ${text}`;
  input.planFingerprint = createHash("sha256")
    .update(input.physicalPlan)
    .digest("hex");
  input.nodes[0].path = [0, 0];
  input.scans[0].path = [0, 0];
  const { partitioning } = input.nodes[0];
  input.nodes.unshift(
    {
      operator: "AggregateExec",
      path: [],
      aggregateMode: "Partial",
      outputSchema: [field("count(Int64(1))[count]", "Int64")],
      partitioning,
      ordering: null,
      stateFieldIndices: [[0]],
    },
    {
      operator: "FilterExec",
      path: [0],
      outputSchema: [],
      partitioning,
      ordering: null,
    },
  );
  const result = await importPhysicalPlan(run(), input, parser(root));
  if (result.status !== "ready")
    assert.fail(JSON.stringify(result.diagnostics));
  const playback = preparePhysicalPlan(result.plan);
  assert.deepEqual(
    playback.stages[1].batches
      .flat()
      .flatMap((b) => b.rows.map((r) => r.cells)),
    [[], [], []],
  );
  assert.deepEqual(
    playback.root.batches.flat().map((b) => b.rows[0].cells),
    [[2n], [1n]],
  );
});

test("V2 refuses hidden aggregate casts on Explain and Analyze, retaining the tree", async () => {
  const { input, run } = fixture();
  const root = node(
    "AggregateExec",
    [
      ["mode", "Partial"],
      ["gby", "[key@0 as key]"],
      ["aggr", "[count(items.value)]"],
    ],
    scan,
  );
  input.physicalPlan = `AggregateExec: mode=Partial, gby=[key@0 as key], aggr=[count(items.value)]\n  ${text}`;
  input.planFingerprint = createHash("sha256")
    .update(input.physicalPlan)
    .digest("hex");
  input.nodes[0].path = [0];
  input.scans[0].path = [0];
  input.nodes.unshift({
    operator: "AggregateExec",
    path: [],
    aggregateMode: "Partial",
    stateFieldIndices: [[1]],
    partitioning: { kind: "unknown", count: 2 },
    ordering: null,
    outputSchema: [
      field("key", "Int64"),
      field("count(items.value)[count]", "Int64"),
    ],
  });
  for (const action of ["explain", "analyze"]) {
    for (const arg of [
      "value",
      "TRY_CAST(value AS TINYINT)",
      "cast /* note */ (value AS INT)",
      "value::INT",
      undefined,
    ]) {
      const sql = arg && `SELECT key, COUNT(${arg}) FROM items GROUP BY key`;
      Object.assign(input.request, { action, sql });
      const result = await importPhysicalPlan(run(), input, parser(root));
      if (arg === "value") assert.equal(result.status, "ready");
      else {
        assert.equal(result.status, "unsupported");
        assert.equal(
          result.diagnostics[0].code,
          "UNVERIFIED_AGGREGATE_ARGUMENT",
        );
        assert.equal(result.tree.length, 2);
      }
    }
  }
});

test("v2 preserves bigint and uneven source assignments; rewind restores the actual delivered prefix", async () => {
  const { input, run } = fixture();
  const result = await importPhysicalPlan(run(), input, parser(scan));
  assert.equal(result.status, "ready");
  const playback = preparePhysicalPlan(result.plan);
  assert.deepEqual(
    playback.root.batches.map((part) => part.map((b) => b.rows.length)),
    [[2, 1], [1]],
  );
  const frames = playback.stops.map((at) => physicalFrame(playback, at));
  assert.deepEqual(frames[0].results, [[], []]);
  assert.equal(frames.at(-1)!.results[0][0].rows[0].cells[0], first);
  assert.equal(frames.at(-1)!.done, true);
  for (const [i, at] of [...playback.stops.entries()].reverse())
    assert.deepEqual(physicalFrame(playback, at), frames[i]);
});
test("v2 rejects stale node metadata, wrong paths, omitted batches and rounded Int64 values", async () => {
  const { input, run } = fixture();
  const completed = run();
  input.nodes[0].path = [1];
  assert.equal(
    (await importPhysicalPlan(completed, input, parser(scan))).status,
    "unsupported",
  );
  assert.equal(
    (await importPhysicalPlan(run(), input, parser(scan))).status,
    "unsupported",
  );
  input.nodes[0].path = [];
  input.tables[0].partitions[0].batches[0][0][0] = Number(first);
  assert.equal(
    (await importPhysicalPlan(run(), input, parser(scan))).status,
    "unsupported",
  );
  input.tables[0].partitions[0].batches[0][0][0] = first;
  input.tables[0].partitions[0].batches.push([[first + 4n, 5]]);
  assert.equal(
    (await importPhysicalPlan(run(), input, parser(scan))).status,
    "unsupported",
  );
});
test("a typed range cut belongs to the right partition; ordering must hold across all rows", async () => {
  const { input, run } = fixture();
  const keys = [
    {
      expression: "key@0",
      outputIndex: 0,
      descending: false,
      nullsFirst: true,
    },
  ];
  const splitPoints = [[first + 3n]];
  const partitioning = {
    kind: "range" as const,
    count: 2,
    boundary: "equal-goes-right" as const,
    keys,
    splitPoints,
  };
  Object.assign(input.scans[0], { ordering: keys, partitioning });
  Object.assign(input.nodes[0], {
    ordering: { keys, scope: "partition" },
    partitioning,
  });
  const ordered = parser(
    node("DataSourceExec", [
      ["partitions", "2"],
      ["partition_sizes", "[1, 1]"],
      ["output_ordering", "key@0 ASC"],
    ]),
  );
  assert.equal(
    (await importPhysicalPlan(run(), input, ordered)).status,
    "ready",
  );
  splitPoints[0][0] = first + 2n;
  assert.equal(
    (await importPhysicalPlan(run(), input, ordered)).status,
    "unsupported",
  );
  splitPoints[0][0] = first + 3n;
  input.tables[0].partitions[0].batches[0].reverse();
  assert.equal(
    (await importPhysicalPlan(run(), input, ordered)).status,
    "unsupported",
  );
});
