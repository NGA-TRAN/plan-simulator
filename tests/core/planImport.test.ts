import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { prepareUnaryPlan, unaryFrame } from "../../src/core/unaryPlan.ts";
import {
  importQueryPlan,
  inspectPhysicalPlan,
} from "../../src/planImport/importPlan.ts";
import type {
  ParsedNode,
  StrictParser,
} from "../../src/planImport/contract.ts";

// Explicit strict-parser outputs, not a second text parser. A sentinel span
// tests propagation; exact UTF-16 offsets are the parser's responsibility.
const span = { line: 1, start: 0, end: 1 };
function node(
  operator: string,
  options: [string | null, string][],
  ...children: ParsedNode[]
): ParsedNode {
  return {
    operator,
    span,
    children,
    wrappers: [],
    metrics: null,
    properties: options.map(([name, rawValue]) => ({ name, rawValue, span })),
  };
}
const scan = () =>
  node("DataSourceExec", [
    ["partitions", "2"],
    ["partition_sizes", "[2, 1]"],
  ]);
const filter = (predicate = "amount@1 >= 30") =>
  node("FilterExec", [[null, predicate]], scan());
const project = (expr = "[amount@1 as cost, id@0 as sale]") =>
  node("ProjectionExec", [["expr", expr]], filter());
const parser =
  (root: ParsedNode): StrictParser =>
  (originalText) => ({
    ok: true,
    originalText,
    root,
    diagnostics: [],
  });
const text =
  "ProjectionExec: expr=[amount@1 as cost, id@0 as sale]\n  FilterExec: amount@1 >= 30\n    DataSourceExec: partitions=2, partition_sizes=[2, 1]\n";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function fixture(physicalPlan = text, path = [0, 0]) {
  const settings = { batchSize: 2, targetPartitions: 2, optimizer: {} };
  const dataset = { id: "tiny-shop", version: "1" };
  const request = {
    version: 1,
    id: "sample",
    action: "explain",
    settings,
    dataset,
    simulationInputs: { version: 1 },
  };
  const fields = ["id", "other", "amount"].map((name) => ({
    name,
    type: "Int32",
    nullable: false,
  }));
  const batches = [
    [
      [1, 9, 40],
      [2, 8, 15],
      [3, 7, 25],
    ],
    [[4, 6, 60]],
    [[5, 5, 10]],
  ];
  const ref = (sourceBatch: number) => ({
    sourcePartition: 0,
    sourceBatch,
    rowCount: batches[sourceBatch].length,
  });
  const binding = {
    path,
    operator: "DataSourceExec",
    table: "orders",
    ordering: null,
    fetch: null,
    outputSchema: [0, 2].map((sourceIndex) => ({
      ...fields[sourceIndex],
      sourceIndex,
    })),
    partitioning: { kind: "unknown", count: 2 },
    partitions: [
      { index: 0, batches: [ref(0), ref(2)] },
      { index: 1, batches: [ref(1)] },
    ],
  };
  const manifest = {
    version: 1,
    status: "available" as const,
    bindingId: "example",
    packageVersion: "test",
    wasmFingerprint: digest("build"),
    planFingerprint: digest(physicalPlan),
    dataset: { ...dataset, layout: "default", fingerprint: digest("example") },
    effectiveSettings: { ...settings, rangeLayout: false },
    scans: [binding],
  };
  const run = {
    status: "ok",
    request,
    engineVersion: "56.0.0",
    simulationInputs: structuredClone(manifest),
    physicalPlan,
  };
  const payload = {
    ...manifest,
    request: structuredClone(request),
    engineVersion: run.engineVersion,
    physicalPlan,
    tables: [{ name: "orders", fields, partitions: [{ batches }] }],
  };
  return { run, payload, binding };
}

test("bind physical paths, scan output slots and aliases without splitting assigned batches", async () => {
  const { run, payload } = fixture();
  const result = await importQueryPlan(run, payload, parser(project()));
  assert.equal(result.status, "ready");
  assert.deepEqual(
    result.tree.map((n) => n.path),
    [[], [0], [0, 0]],
  );
  const { source, steps, batchSize } = result.plan;
  assert.equal(batchSize, 2);
  assert.deepEqual(
    source.partitions.map((p) => p.map((b) => b.rows.length)),
    [[3, 1], [1]],
  );
  assert.deepEqual(source.partitions[0][1].rows[0].cells, {
    id: 5,
    amount: 10,
  });
  assert.deepEqual(
    steps.map((s) => s.operator),
    ["FilterExec", "ProjectionExec"],
  );
  assert.deepEqual(steps[0].plan, {
    partitions: 2,
    column: "amount",
    comparison: ">=",
    threshold: 30,
  });
  assert.deepEqual(
    steps[1].schema.map((f) => f.name),
    ["cost", "sale"],
  );
  payload.tables[0].partitions[0].batches[0][0][0] = 42;
  assert.equal(source.partitions[0][0].rows[0].cells.id, 1);
});

test("memory scan eligibility follows the physical contract, not a dataset name", async () => {
  const { run, payload } = fixture();
  for (const d of [
    run.request.dataset,
    run.simulationInputs.dataset,
    payload.dataset,
    payload.request.dataset,
  ]) {
    d.id = "other-catalog-entry";
    d.version = "2";
  }
  assert.equal(
    (await importQueryPlan(run, payload, parser(project()))).status,
    "ready",
  );
  for (const binding of [run.simulationInputs.scans[0], payload.scans[0]]) {
    binding.partitioning.kind = "range";
  }
  const result = await importQueryPlan(run, payload, parser(project()));
  assert.equal(result.status, "unsupported");
  assert.equal(result.diagnostics[0].code, "UNSUPPORTED_SCAN");
});

test("compose unseen physical nodes by path and projected slot, retaining original row IDs", async () => {
  const raw =
    "FilterExec: cost@0 < 50\n  " +
    text.trimEnd().replaceAll("\n", "\n  ") +
    "\n";
  const { run, payload } = fixture(raw, [0, 0, 0]);
  const result = await importQueryPlan(
    run,
    payload,
    parser(node("FilterExec", [[null, "cost@0 < 50"]], project())),
  );
  assert.equal(result.status, "ready");
  const execution = prepareUnaryPlan(result.plan);
  assert.deepEqual(
    execution.stages.map((s) => s.path),
    [[0, 0, 0], [0, 0], [0], []],
  );
  const final = unaryFrame(execution, execution.duration);
  assert.deepEqual(
    final.results.map((part) => part.flatMap((b) => b.rows)),
    [[{ id: "0:0:0", cells: { cost: 40, sale: 1 } }], []],
  );
});

test("reject oversized playback before composing it, retaining the parsed tree", async () => {
  const { run, payload, binding } = fixture();
  const batch = payload.tables[0].partitions[0].batches[0];
  batch.push(...Array(67_000).fill(batch[0]));
  binding.partitions[0].batches[0].rowCount = batch.length;
  run.simulationInputs.scans = structuredClone(payload.scans);
  const result = await importQueryPlan(run, payload, parser(project()));
  assert.equal(result.status, "unsupported");
  assert.equal(result.diagnostics[0].code, "LIMIT_EXCEEDED");
  assert.equal(result.tree.length, 3);
});

test("identical bare scans use the binding for that submission, including Analyze", async () => {
  const raw = "DataSourceExec: partitions=2, partition_sizes=[2, 1]\n";
  for (const index of [0, 1]) {
    const { run, payload, binding } = fixture(raw, []);
    binding.outputSchema = [binding.outputSchema[index]];
    run.simulationInputs.scans = structuredClone(payload.scans);
    run.request.action = payload.request.action = "analyze";
    const result = await importQueryPlan(
      { ...run, physicalPlan: undefined },
      payload,
      parser(scan()),
    );
    assert.equal(result.status, "ready");
    assert.deepEqual(
      result.plan.source.partitions[0][0].rows[0].cells,
      index ? { amount: 40 } : { id: 1 },
    );
  }
});

test("reject stale runs, changed plans (including final LF), settings and dataset mismatches", async () => {
  for (const change of [
    (p: Payload) => (p.bindingId = "other"),
    (p: Payload) => (p.request.id = "earlier"),
    (p: Payload) => (p.wasmFingerprint = digest("other")),
    (p: Payload) => (p.dataset.fingerprint = digest("other")),
    (p: Payload) => p.scans[0].partitions[0].batches.reverse(),
    (p: Payload) =>
      (p.effectiveSettings.optimizer = { prefer_hash_join: false }),
    (p: Payload) => (p.effectiveSettings.batchSize = 4),
    (p: Payload) => (p.physicalPlan = text.trimEnd()),
    (p: Payload) => (p.request.settings.targetPartitions = 3),
    (p: Payload) => (p.engineVersion = "55.0.0"),
  ]) {
    const { run, payload } = fixture();
    change(payload);
    const result = await importQueryPlan(run, payload, parser(project()));
    assert.equal(result.status, "unsupported");
    assert.equal(result.diagnostics[0].code, "BINDING_MISMATCH");
  }
});
type Payload = ReturnType<typeof fixture>["payload"];

test("Analyze checks the unannotated fingerprint, not the measured display", async () => {
  const { run, payload } = fixture();
  run.request.action = payload.request.action = "analyze";
  payload.physicalPlan = text.trimEnd();
  const report = await importQueryPlan(
    { ...run, physicalPlan: undefined },
    payload,
    () => assert.fail("do not inspect a plan from a different submission"),
  );
  assert.equal(report.status, "unsupported");
  assert.equal(report.diagnostics[0].code, "BINDING_MISMATCH");
});

test("raw metrics stay inspectable but cannot drive a resolved simulation", async () => {
  const { run, payload } = fixture();
  const annotated = { ...project(), metrics: [] };
  const preview = inspectPhysicalPlan(text, parser(annotated));
  assert.equal(preview.status, "needs-input");
  assert.deepEqual(preview.tree[0].metrics, []);
  assert.equal(preview.tree[1].metrics, null);
  const report = await importQueryPlan(run, payload, parser(annotated));
  assert.equal(report.status, "unsupported");
  assert.equal(report.diagnostics[0].code, "ANNOTATED_PLAN");
});

test("preserve resolver failure without requesting a second plan", async () => {
  const { run } = fixture();
  const result = await importQueryPlan(
    run,
    { status: "unavailable", reason: "NO_PHYSICAL_SCAN", message: "No scan" },
    () => assert.fail(),
  );
  assert.equal(result.status, "unsupported");
  assert.equal(result.diagnostics[0].code, "NO_PHYSICAL_SCAN");
});

test("slot references must match both the position and name reaching the operator", async () => {
  const { run, payload } = fixture();
  for (const root of [
    project("[amount@2 as cost]"),
    node("ProjectionExec", [["expr", "[id@0]"]], filter("id@1 = 1")),
  ]) {
    const report = await importQueryPlan(run, payload, parser(root));
    assert.equal(report.status, "unsupported");
    assert.equal(report.diagnostics[0].code, "INVALID_COLUMN");
  }
});

test("reject excessive depth without exposing a truncated tree", () => {
  let root = scan();
  for (let i = 0; i < 65; i++)
    root = node("ProjectionExec", [["expr", "[id@0]"]], root);
  const result = inspectPhysicalPlan(text, parser(root));
  assert.equal(result.status, "unsupported");
  assert.equal(result.diagnostics[0].code, "LIMIT_EXCEEDED");
  assert.deepEqual(result.tree, []);
});

test("inconsistent sources fail closed even when the manifest agrees", async () => {
  for (const change of [
    (p: Payload) => (p.scans[0].path = [0]),
    (p: Payload) => p.scans.push(p.scans[0]),
    (p: Payload) => (p.scans[0].outputSchema[1].sourceIndex = 1),
    (p: Payload) => (p.scans[0].partitioning.count = 1),
    (p: Payload) => (p.scans[0].partitions[1].index = 0),
    (p: Payload) => (p.scans[0].partitions[0].batches[1].sourceBatch = 1),
    (p: Payload) => (p.scans[0].partitions[0].batches[1].rowCount = 0),
    (p: Payload) => p.tables[0].partitions[0].batches.push([]),
    (p: Payload) => (p.tables[0].partitions[0].batches[0][0][2] = 2 ** 31),
    (p: Payload) => p.tables[0].fields.pop(),
  ]) {
    const { run, payload } = fixture();
    change(payload);
    run.simulationInputs.scans = structuredClone(payload.scans);
    const result = await importQueryPlan(run, payload, parser(project()));
    assert.equal(result.status, "unsupported");
    assert.equal("plan" in result, false);
  }
});

test("no data is not an empty run; strict errors retain both source spans", () => {
  assert.equal(
    inspectPhysicalPlan(text, parser(project())).status,
    "needs-input",
  );
  const diagnostic = {
    code: "DUPLICATE_PROPERTY",
    message: "Repeated",
    span,
    relatedSpan: span,
  };
  const result = inspectPhysicalPlan("bad", (originalText) => ({
    ok: false,
    originalText,
    root: null,
    diagnostics: [diagnostic],
  }));
  assert.equal(result.status, "unsupported");
  assert.deepEqual(result.diagnostics, [diagnostic]);
  assert.deepEqual(result.tree, []);
});

test("reject unknown options, wrappers, unsupported modes and incomplete expressions", () => {
  for (const root of [
    node("FutureExec", []),
    node("FilterExec", [[null, "id@0 = 1"]]),
    { ...scan(), wrappers: [{ operator: "Wrapped", span }] },
    node("DataSourceExec", [
      ["partitions", "banana"],
      ["partition_sizes", "[1]"],
    ]),
    node("DataSourceExec", [
      ["partitions", "1"],
      ["partition_sizes", "[1]"],
      ["fetch", "1"],
    ]),
    filter("id@0 = 1 OR amount@1 > 20"),
    filter("amount@1 > 2147483648"),
    node(
      "FilterExec",
      [
        [null, "id@0 = 1"],
        ["projection", "[id@0]"],
      ],
      scan(),
    ),
    project("[id@0 as x, amount@1 as x]"),
    project("[id@0 as x] trailing"),
    project("[CAST(id@0 AS Int64) * 2 as x]"),
  ]) {
    const result = inspectPhysicalPlan(text, parser(root));
    assert.equal(result.status, "unsupported");
    assert.deepEqual(result.diagnostics[0].span, span);
  }
});

test("all Bike share outlines remain inspectable, never simulated by skipping unsupported nodes", () => {
  for (const [sample, layout, count] of [
    ["hourly-peak", "original", 9],
    ["hourly-peak", "ranges", 5],
    ["hourly-peak-join", "original", 11],
    ["hourly-peak-join", "ranges", 7],
  ] as const) {
    const raw = readFileSync(
      new URL(
        `../../src/fullPlans/evidence/${sample}/${layout}.txt`,
        import.meta.url,
      ),
      "utf8",
    );
    // Build the reviewed shapes independently of the parser and compare
    // against the actual names and indentation in the four source plans.
    const mixed = layout === "original";
    const agg = (child: ParsedNode) => node("AggregateExec", [], child);
    const exchange = (child: ParsedNode) => node("RepartitionExec", [], child);
    const alias = (child: ParsedNode) => node("ProjectionExec", [], child);
    const group = (child: ParsedNode) =>
      mixed ? agg(exchange(agg(child))) : agg(child);
    const counts = alias(group(scan()));
    const root = sample.endsWith("join")
      ? alias(
          agg(
            node(
              "HashJoinExec",
              [],
              mixed ? exchange(scan()) : scan(),
              mixed ? exchange(counts) : counts,
            ),
          ),
        )
      : alias(group(counts));
    const result = inspectPhysicalPlan(raw, parser(root));
    assert.equal(result.status, "unsupported");
    assert.equal(result.diagnostics[0].code, "UNSUPPORTED_OPERATOR");
    assert.equal(result.tree.length, count);
    assert.deepEqual(
      result.tree.map((n) => "  ".repeat(n.path.length) + n.operator),
      raw
        .trimEnd()
        .split("\n")
        .map((line) => line.split(":")[0]),
    );
    if (sample.endsWith("join")) {
      const scans = result.tree.filter((n) => n.operator === "DataSourceExec");
      assert.deepEqual(
        scans.map((n) => n.path.slice(0, 3)),
        [
          [0, 0, 0],
          [0, 0, 1],
        ],
      );
    }
  }
});
