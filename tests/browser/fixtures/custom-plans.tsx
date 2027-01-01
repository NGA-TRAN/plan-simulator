import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { CustomPlanSimulation } from "../../../src/embed/customPlans.tsx";
import type {
  NodeMetadata,
  ParsedNode,
  StrictParser,
} from "../../../src/planImport/contract.ts";

// Synthetic host responses. No fallback parser or experimental dependency in CI.
const text =
  "ProjectionExec: expr=[id@0 as order_id, amount@1 as amount]\n  FilterExec: amount@1 >= 30\n    DataSourceExec: partitions=2, partition_sizes=[2, 1]";
const computedExpr =
  "[id@0 as order_id, amount@1 as amount, amount@1 + id@0 as total, CAST(amount@1 AS Int64) * 2 as doubled]";
const computedText = text.replace(/\[.*?\]/, computedExpr);
const span = { line: 1, start: 0, end: 14 };
function node(
  operator: string,
  name: string | null,
  rawValue: string,
  child?: ParsedNode,
): ParsedNode {
  return {
    operator,
    span,
    wrappers: [],
    metrics: null,
    children: child ? [child] : [],
    properties: [{ name, rawValue, span }],
  };
}
const treeText = `AggregateExec: mode=SinglePartitioned, gby=[amount@0 as amount], aggr=[count(Int64(1))]
  RepartitionExec: partitioning=Hash([amount@0], 2), input_partitions=2
    HashJoinExec: mode=CollectLeft, join_type=Inner, on=[(item@0, id@0)], projection=[amount@2]
      DataSourceExec: partitions=1, partition_sizes=[1]
      DataSourceExec: partitions=2, partition_sizes=[2, 1]`;
const parse: StrictParser = (originalText) => {
  const scan = node("DataSourceExec", "partitions", "2");
  scan.properties = [
    ...scan.properties,
    { name: "partition_sizes", rawValue: "[2, 1]", span },
  ];
  if (originalText === treeText) {
    function physical(
      operator: string,
      props: Record<string, string>,
      ...children: ParsedNode[]
    ): ParsedNode {
      return {
        operator,
        span,
        metrics: null,
        wrappers: [],
        children,
        properties: Object.entries(props).map(([name, rawValue]) => ({
          name,
          rawValue,
          span,
        })),
      };
    }
    const build = physical("DataSourceExec", {
      partitions: "1",
      partition_sizes: "[1]",
    });
    const join = physical(
      "HashJoinExec",
      {
        mode: "CollectLeft",
        join_type: "Inner",
        on: "[(item@0, id@0)]",
        projection: "[amount@2]",
      },
      build,
      scan,
    );
    const exchange = physical(
      "RepartitionExec",
      { partitioning: "Hash([amount@0], 2)", input_partitions: "2" },
      join,
    );
    return {
      ok: true,
      originalText,
      root: physical(
        "AggregateExec",
        {
          mode: "SinglePartitioned",
          gby: "[amount@0 as amount]",
          aggr: "[count(Int64(1))]",
        },
        exchange,
      ),
    };
  }
  const filter = node("FilterExec", null, "amount@1 >= 30", scan);
  return {
    ok: true,
    originalText,
    root: node(
      originalText === text || originalText === computedText
        ? "ProjectionExec"
        : "FutureExec",
      "expr",
      originalText === computedText
        ? computedExpr
        : "[id@0 as order_id, amount@1 as amount]",
      filter,
    ),
  };
};
async function digest(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
const unknown = text.replace("ProjectionExec", "FutureExec");
const hashes = await Promise.all(
  [text, unknown, treeText, computedText].map(digest),
);
function submission(id: string, unsupported: boolean) {
  const fields = ["id", "amount"].map((name) => ({
    name,
    type: "Int32",
    nullable: false,
  }));
  const batches = [
    [
      [1, 40],
      [2, 15],
      [3, 25],
    ],
    [
      [4, 60],
      [5, 30],
      [6, 10],
    ],
    [
      [7, 45],
      [8, 50],
    ],
  ];
  const settings = {
    targetPartitions: 2,
    batchSize: 4,
    rangeLayout: false,
    optimizer: { subset_repartition_threshold: 0 },
  };
  const dataset = { id: "tiny-shop", version: "1" };
  const manifest = {
    version: 1,
    status: "available" as const,
    bindingId: `binding-${id}`,
    packageVersion: "test",
    planFingerprint: hashes[Number(unsupported)],
    wasmFingerprint: hashes[0],
    dataset: { ...dataset, layout: "default", fingerprint: hashes[0] },
    effectiveSettings: settings,
    scans: [
      {
        operator: "DataSourceExec",
        path: [0, 0],
        table: "orders",
        fetch: null,
        ordering: null,
        outputSchema: fields.map((f, sourceIndex) => ({ ...f, sourceIndex })),
        partitioning: { kind: "unknown", count: 2 },
        partitions: [[0, 1], [2]].map((indices, index) => ({
          index,
          batches: indices.map((sourceBatch) => ({
            sourcePartition: 0,
            sourceBatch,
            rowCount: batches[sourceBatch].length,
          })),
        })),
      },
    ],
  };
  const run = {
    engineVersion: "56.0.0",
    measuredPlan: "ProjectionExec: metrics=[output_rows=5]",
    request: {
      id,
      sql: "SELECT id AS order_id, amount FROM orders WHERE amount >= 30",
      version: 1,
      dataset,
      settings,
      action: "analyze",
      simulationInputs: { version: 1 },
    },
  };
  return {
    version: 1 as const,
    origin: "query-engine" as const,
    completed: { ...run, status: "ok", simulationInputs: manifest },
    resolved: {
      ...run,
      ...manifest,
      physicalPlan: unsupported ? unknown : text,
      tables: [{ name: "orders", fields, partitions: [{ batches }] }],
    },
  };
}
function computedSubmission(id: string) {
  const original = submission(id, false);
  const { resolved } = original;
  const { fields } = resolved.tables[0];
  const request = {
    ...resolved.request,
    action: "explain",
    simulationInputs: { version: 2 },
    sql: "SELECT id AS order_id, amount, amount + id AS total, amount * 2 AS doubled FROM orders WHERE amount >= 30",
  };
  const nodes: NodeMetadata[] = [
    "ProjectionExec",
    "FilterExec",
    "DataSourceExec",
  ].map((operator, index) => ({
    operator,
    path: Array(index).fill(0),
    partitioning: { kind: "unknown", count: 2 },
    ordering: null,
    outputSchema: index
      ? fields
      : [
          { ...fields[0], name: "order_id" },
          fields[1],
          { ...fields[1], name: "total" },
          { name: "doubled", type: "Int64", nullable: false },
        ],
  }));
  const manifest = {
    ...original.completed.simulationInputs,
    version: 2,
    planFingerprint: hashes[3],
    nodes,
  };
  return {
    ...original,
    completed: {
      ...original.completed,
      measuredPlan: undefined,
      request,
      physicalPlan: computedText,
      simulationInputs: manifest,
    },
    resolved: {
      ...resolved,
      ...manifest,
      measuredPlan: undefined,
      request,
      physicalPlan: computedText,
    },
  };
}
function treeSubmission(id: string, action: "run" | "analyze") {
  const original = submission(id, false);
  const { resolved } = original;
  const fields = resolved.tables[0].fields;
  const build = [{ ...fields[0], name: "item" }];
  const one = { kind: "unknown" as const, count: 1 };
  const two = { kind: "unknown" as const, count: 2 };
  const hash = {
    kind: "hash" as const,
    count: 2,
    keys: [{ expression: "amount@0", outputIndex: 0 }],
    expressions: ["amount@0"],
  };
  const nodes: NodeMetadata[] = [
    {
      path: [],
      operator: "AggregateExec",
      aggregateMode: "SinglePartitioned",
      outputSchema: [
        fields[1],
        { name: "count(Int64(1))", type: "Int64", nullable: false },
      ],
      partitioning: hash,
      ordering: null,
    },
    {
      path: [0],
      operator: "RepartitionExec",
      outputSchema: [fields[1]],
      partitioning: hash,
      ordering: null,
    },
    {
      path: [0, 0],
      operator: "HashJoinExec",
      outputSchema: [fields[1]],
      partitioning: two,
      ordering: null,
    },
    {
      path: [0, 0, 0],
      operator: "DataSourceExec",
      outputSchema: build,
      partitioning: one,
      ordering: null,
    },
    {
      path: [0, 0, 1],
      operator: "DataSourceExec",
      outputSchema: fields,
      partitioning: two,
      ordering: null,
    },
  ];
  const manifest = {
    ...original.completed.simulationInputs,
    version: 2,
    planFingerprint: hashes[2],
    nodes,
    scans: [
      {
        operator: "DataSourceExec",
        table: "keys",
        path: [0, 0, 0],
        fetch: null,
        ordering: null,
        partitioning: one,
        outputSchema: [{ ...build[0], sourceIndex: 0 }],
        partitions: [
          {
            index: 0,
            batches: [{ sourceBatch: 0, sourcePartition: 0, rowCount: 3 }],
          },
        ],
      },
      { ...resolved.scans[0], path: [0, 0, 1] },
    ],
  };
  const request = {
    ...resolved.request,
    action,
    simulationInputs: { version: 2 },
    sql: "SELECT amount, COUNT(*) FROM keys JOIN orders ON item = id GROUP BY amount",
  };
  return {
    ...original,
    learning: {
      order: 7,
      focus: "Trace the keys",
      description: "Practice following a row through a branch.",
      objectives: ["Find the matching key.", "Compare group counts."],
    },
    completed: {
      ...original.completed,
      request,
      simulationInputs: manifest,
      physicalPlan: treeText,
    },
    resolved: {
      ...resolved,
      ...manifest,
      request,
      physicalPlan: treeText,
      tables: [
        ...resolved.tables,
        {
          name: "keys",
          fields: build,
          partitions: [{ batches: [[[1], [4], [7]]] }],
        },
      ],
    },
  };
}
const Host = () => {
  const [active, setActive] = useState(true);
  const [dark, setDark] = useState(false);
  const [navigation, navigate] = useState(0);
  const [id, submit] = useState(0);
  const [unsupported, change] = useState(false);
  const [branch, setBranch] = useState<"analyze" | "run" | "computed">();
  return (
    <>
      <button onClick={() => setActive(!active)}>
        {active ? "Hide" : "Return"}
      </button>
      <button onClick={() => setDark(!dark)}>Theme</button>
      <button onClick={() => navigate(navigation + 1)}>Reopen</button>
      <button
        onClick={() => {
          submit(id + 1);
          navigate(navigation + 1);
        }}
      >
        New submission
      </button>
      <button
        onClick={() => {
          change(!unsupported);
          submit(id + 1);
          navigate(navigation + 1);
        }}
      >
        Change plan
      </button>
      <button
        onClick={() => {
          setBranch("analyze");
          submit(id + 1);
        }}
      >
        Branching plan
      </button>
      <button
        onClick={() => {
          setBranch("run");
          submit(id + 1);
        }}
      >
        Run submission
      </button>
      <button
        onClick={() => {
          setBranch("computed");
          submit(id + 1);
        }}
      >
        Computed columns
      </button>
      <div hidden={!active}>
        <CustomPlanSimulation
          request={
            branch === "computed"
              ? computedSubmission(String(id))
              : branch
                ? treeSubmission(String(id), branch)
                : submission(String(id), unsupported)
          }
          parsePhysicalPlanStrict={parse}
          onNewPlan={() => setActive(false)}
          theme={dark ? "dark" : "light"}
          active={active}
          navigationRequestId={String(navigation)}
        />
      </div>
    </>
  );
};
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
