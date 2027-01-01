import { prepareFilter, type FilterPlan } from "../core/filterPlan.ts";
import { prepareProjection } from "../core/projectionPlan.ts";
import {
  Incompatible,
  type BoundStep,
  type Field,
  type LocatedNode,
} from "./contract.ts";

// Restrict the grammar to complete expressions the supplied-stream models
// can evaluate. No fallback to SQL, partial matches or default expressions.
function field(node: LocatedNode, name: string | null) {
  const option = node.properties.find((p) => p.name === name);
  if (!option)
    throw new Incompatible(
      "MISSING_PROPERTY",
      `${node.operator} requires ${name ?? "a predicate"}.`,
      node,
    );
  return option;
}

function checkShape(
  node: LocatedNode,
  arity: number,
  names: (string | null)[],
) {
  const wrapper = node.wrappers[0];
  if (wrapper)
    throw new Incompatible(
      "UNSUPPORTED_WRAPPER",
      `Cannot simulate ${wrapper.operator} around ${node.operator}.`,
      node,
      wrapper.span,
    );
  if (node.children.length !== arity)
    throw new Incompatible(
      "INVALID_ARITY",
      `${node.operator} expects ${arity} inputs.`,
      node,
    );
  for (const property of node.properties) {
    if (!names.includes(property.name))
      throw new Incompatible(
        "UNSUPPORTED_OPTION",
        `Unsupported ${node.operator} option: ${property.name ?? property.rawValue}`,
        node,
        property.span,
      );
  }
}

export function scanSizes(
  node: LocatedNode,
  ordered = false,
  fetched = false,
  maxPartitions = 4,
) {
  checkShape(node, 0, [
    "partitions",
    "partition_sizes",
    ...(ordered ? ["output_ordering"] : []),
    ...(fetched ? ["fetch"] : []),
  ]);
  const count = field(node, "partitions");
  const sizes = field(node, "partition_sizes");
  if (
    !/^[1-9]\d*$/.test(count.rawValue) ||
    Number(count.rawValue) > maxPartitions
  )
    throw new Incompatible(
      "INVALID_PARTITIONS",
      `Expected 1–${maxPartitions} physical memory scan partitions.`,
      node,
      count.span,
    );
  if (!/^\[\d+(?:, *\d+)*\]$/.test(sizes.rawValue))
    throw new Incompatible(
      "INVALID_BATCH_COUNTS",
      "Expected a list of assigned batch counts.",
      node,
      sizes.span,
    );
  const result = sizes.rawValue.slice(1, -1).split(",").map(Number);
  if (result.length !== Number(count.rawValue) || result.some((n) => n > 64))
    throw new Incompatible(
      "INVALID_BATCH_COUNTS",
      "Expected 0–64 assigned batches per physical partition.",
      node,
      sizes.span,
    );
  return result;
}

type BindStep = (schema: Field[], partitions: number) => BoundStep;

function predicate(node: LocatedNode): BindStep {
  checkShape(node, 1, [null]);
  const { rawValue, span } = field(node, null);
  const match = /^([a-zA-Z_]\w*)@(\d+) (?:(>=|>|=|<) (-?\d+)|IS NULL)$/.exec(
    rawValue,
  );
  if (!match)
    throw new Incompatible(
      "UNSUPPORTED_EXPRESSION",
      "Expected an Int32 comparison or IS NULL.",
      node,
      span,
    );
  const [, column, index, comparison, literal] = match;
  const threshold = Number(literal);
  if (comparison && (threshold < -2147483648 || threshold > 2147483647))
    throw new Incompatible(
      "UNSUPPORTED_EXPRESSION",
      "Filter literal is outside Int32.",
      node,
      span,
    );
  return (schema, partitions) => {
    const input = schema[Number(index)];
    if (input?.name !== column || input.type !== "Int32")
      throw new Incompatible(
        "INVALID_COLUMN",
        `Expected Int32 ${column} at input slot ${index}.`,
        node,
        span,
      );
    const plan: FilterPlan = comparison
      ? {
          partitions,
          column,
          comparison: comparison as ">=" | ">" | "=" | "<",
          threshold,
        }
      : { partitions, column, comparison: "IS NULL" };
    return {
      path: node.path,
      operator: "FilterExec",
      schema,
      plan: prepareFilter(plan).plan,
    };
  };
}

function projection(node: LocatedNode): BindStep {
  checkShape(node, 1, ["expr"]);
  const { rawValue, span } = field(node, "expr");
  const invalid = () =>
    new Incompatible(
      "UNSUPPORTED_EXPRESSION",
      "Expected a list of column slots with unique output names.",
      node,
      span,
    );
  if (!rawValue.startsWith("[") || !rawValue.endsWith("]")) throw invalid();
  const names = new Set<string>();
  const columns = rawValue
    .slice(1, -1)
    .split(",")
    .map((entry) => {
      const match = /^([a-zA-Z_]\w*)@(\d+)(?: as ([a-zA-Z_]\w*))?$/.exec(
        entry.trim(),
      );
      if (!match) throw invalid();
      const [, input, index, output = input] = match;
      if (names.has(output) || output === "__proto__") throw invalid();
      names.add(output);
      return { input, index: Number(index), output };
    });
  return (schema, partitions) => {
    const output = columns.map((column) => {
      const input = schema[column.index];
      if (input?.name !== column.input)
        throw new Incompatible(
          "INVALID_COLUMN",
          `Expected ${column.input} at input slot ${column.index}.`,
          node,
          span,
        );
      return { ...input, name: column.output };
    });
    const { plan } = prepareProjection({
      partitions,
      inputColumns: schema.map((f) => f.name),
      expressions: columns.map(({ input, output }) => ({
        kind: "column",
        input,
        output,
      })),
    });
    return {
      path: node.path,
      operator: "ProjectionExec",
      schema: output,
      plan,
    };
  };
}

/** Complete the capability check before trying to bind any input data. */
export function checkOperators(tree: LocatedNode[]) {
  for (const node of tree) {
    if (
      !["DataSourceExec", "FilterExec", "ProjectionExec"].includes(
        node.operator,
      )
    )
      throw new Incompatible(
        "UNSUPPORTED_OPERATOR",
        `Simulation does not support ${node.operator} yet.`,
        node,
      );
  }
  const binders: BindStep[] = [];
  // A supported tree is currently unary. Validate each node's arity before
  // treating reverse preorder as the execution pipeline.
  for (const node of tree) {
    if (node.operator === "DataSourceExec") {
      const sizes = scanSizes(node);
      return { scan: node, sizes, binders: binders.reverse() };
    }
    binders.push(
      node.operator === "FilterExec" ? predicate(node) : projection(node),
    );
  }
  throw new Incompatible("MISSING_SCAN", "Expected a physical memory scan.");
}
