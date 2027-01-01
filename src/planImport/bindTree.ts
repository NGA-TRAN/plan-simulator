import {
  maxRows,
  type PhysicalNode,
  type PhysicalPlan,
  type Scan,
  type Value,
} from "../core/physical/types.ts";
import { maxPhysicalPartitions } from "../core/planStream.ts";
import {
  Incompatible,
  type Field,
  type LocatedNode,
  type NodeMetadata,
  type ResolvedInputs,
  type SortKey,
} from "./contract.ts";
import { scanSizes } from "./operators.ts";
import { bindOperation } from "./physicalOperators.ts";

type Snapshot = Extract<ResolvedInputs, { status: "available" }>;
type Equal = (a: unknown, b: unknown) => boolean;
const fieldTypes = ["Int32", "Int64", "UInt64", "Utf8", "Boolean", "Float64"];
function validField(f: Field) {
  return (
    !!f.name && fieldTypes.includes(f.type) && typeof f.nullable === "boolean"
  );
}
function cell(value: unknown, field: Field): value is Value {
  if (value === null) return field.nullable;
  switch (field.type) {
    case "Int32":
      return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= -2147483648 &&
        value <= 2147483647
      );
    case "Int64":
      return typeof value === "bigint" && BigInt.asIntN(64, value) === value;
    case "UInt64":
      return typeof value === "bigint" && BigInt.asUintN(64, value) === value;
    case "Utf8":
      return typeof value === "string";
    case "Boolean":
      return typeof value === "boolean";
    case "Float64":
      return typeof value === "number" && Number.isFinite(value);
    default:
      return false;
  }
}

// This profile accepts only ascending numeric guarantees. Lexicographic
// comparisons preserve bigint and never round a cut through Number().
function compare(a: Value[], b: readonly Value[]) {
  for (let i = 0; i < a.length; i++) {
    const left = a[i],
      right = b[i];
    if (left !== right)
      return left === null || (right !== null && left < right) ? -1 : 1;
  }
  return 0;
}

function bindScan(
  node: LocatedNode,
  meta: NodeMetadata,
  input: Snapshot,
  id: string,
  equal: Equal,
  budget: { rows: number; cells: number; batches: number },
): Scan {
  const bindings = input.scans.filter((s) => equal(s.path, node.path));
  const binding = bindings[0];
  const invalid = (message: string) =>
    new Incompatible("INVALID_SOURCE", message, node);
  const { ordering, partitioning: dist, outputSchema: schema } = meta;
  const sizes = scanSizes(node, !!ordering, true, maxPhysicalPartitions);
  if (
    bindings.length !== 1 ||
    binding.operator !== node.operator ||
    !equal(binding.partitioning, dist) ||
    !equal(binding.ordering, ordering?.keys ?? null) ||
    sizes.length !== dist.count ||
    binding.partitions.length !== dist.count ||
    !equal(
      binding.outputSchema.map(({ name, type, nullable }) => ({
        name,
        type,
        nullable,
      })),
      schema,
    )
  )
    throw invalid(
      "Physical scan and its binding disagree on schema, ordering or distribution.",
    );
  const { fetch } = binding;
  const printedFetch = node.properties.filter((p) => p.name === "fetch");
  if (
    fetch === null
      ? printedFetch.length !== 0
      : !Number.isSafeInteger(fetch) ||
        fetch < 0 ||
        printedFetch.length !== 1 ||
        printedFetch[0].rawValue !== String(fetch)
  )
    throw invalid("Printed and bound memory scan fetch must agree.");
  if (dist.kind !== "unknown" && dist.kind !== "range")
    throw new Incompatible(
      "UNSUPPORTED_SCAN",
      "Expected a memory scan with unknown or range distribution.",
      node,
    );
  const tables = input.tables.filter((t) => t.name === binding.table);
  const table = tables[0];
  if (
    tables.length !== 1 ||
    !table.fields.every(validField) ||
    binding.outputSchema.some(
      ({ sourceIndex }, i) =>
        !Number.isInteger(sourceIndex) ||
        !equal(schema[i], table.fields[sourceIndex]),
    )
  )
    throw invalid(
      "Expected one matching source table with typed physical column slots.",
    );
  function slots(keys: readonly SortKey[]) {
    if (!keys.length) throw invalid("Expected nonempty sort keys.");
    return keys.map((k) => {
      const i = k.outputIndex;
      if (
        i === null ||
        !Number.isInteger(i) ||
        !schema[i] ||
        !["Int32", "Int64", "UInt64"].includes(schema[i].type) ||
        k.expression !== `${schema[i].name}@${i}` ||
        k.descending !== false ||
        k.nullsFirst !== true
      )
        throw new Incompatible(
          "UNSUPPORTED_ORDER",
          "Expected ascending numeric scan keys with NULLS FIRST.",
          node,
        );
      return i;
    });
  }
  const order = ordering ? slots(ordering.keys) : [];
  const printed = node.properties.find(
    (p) => p.name === "output_ordering",
  )?.rawValue;
  if (printed !== ordering?.keys.map((k) => `${k.expression} ASC`).join(", "))
    throw invalid("Printed and declared scan ordering differ.");
  const keys = dist.kind === "range" ? slots(dist.keys) : [];
  const cuts = dist.kind === "range" ? dist.splitPoints : [];
  if (
    dist.kind === "range" &&
    (dist.boundary !== "equal-goes-right" ||
      cuts.length !== dist.count - 1 ||
      cuts.some(
        (cut, i) =>
          cut.length !== keys.length ||
          cut.some((v, j) => !cell(v, schema[keys[j]])) ||
          (i > 0 && compare([...cut], cuts[i - 1]) <= 0),
      ))
  )
    throw invalid("Expected increasing, typed, right-inclusive range cuts.");
  const seen = new Set<string>();
  const partitions = binding.partitions.map((lane, p) => {
    if (lane.index !== p || lane.batches.length !== sizes[p])
      throw invalid(`P${p} assignments disagree with the plan.`);
    let last: Value[] | undefined;
    return lane.batches.map(({ sourcePartition, sourceBatch, rowCount }) => {
      const batch = table.partitions[sourcePartition]?.batches[sourceBatch];
      const ref = `${sourcePartition}:${sourceBatch}`;
      if (
        !Number.isInteger(sourcePartition) ||
        !Number.isInteger(sourceBatch) ||
        !batch ||
        seen.has(ref) ||
        rowCount !== batch.length
      )
        throw invalid(`Missing, repeated or inconsistent source batch ${ref}.`);
      seen.add(ref);
      budget.rows += rowCount;
      budget.cells += rowCount * table.fields.length;
      budget.batches += Math.max(
        1,
        Math.ceil(rowCount / input.effectiveSettings.batchSize),
      );
      if (
        budget.rows > maxRows ||
        budget.cells > 1_000_000 ||
        budget.batches > 10_000
      )
        throw new Incompatible(
          "LIMIT_EXCEEDED",
          "Too many source rows, cells or scan batches for playback.",
          node,
        );
      const rows = batch.map((row, i) => {
        if (
          row.length !== table.fields.length ||
          !table.fields.every((f, j) => cell(row[j], f))
        )
          throw invalid(`Invalid typed row ${ref}:${i}.`);
        const cells = binding.outputSchema.map(
          (f) => row[f.sourceIndex] as Value,
        );
        if (order.length) {
          const tuple = order.map((k) => cells[k]);
          if (last && compare(tuple, last) < 0)
            throw invalid(`P${p} violates its scan ordering.`);
          last = tuple;
        }
        if (keys.length) {
          const tuple = keys.map((k) => cells[k]);
          if (
            (p > 0 && compare(tuple, cuts[p - 1]) < 0) ||
            (p < cuts.length && compare(tuple, cuts[p]) >= 0)
          )
            throw invalid(`Row ${ref}:${i} is outside P${p}'s declared range.`);
        }
        return { id: `${id}:${ref}:${i}`, cells };
      });
      return { sourcePartition, sourceBatch, rows };
    });
  });
  if (seen.size !== table.partitions.reduce((s, p) => s + p.batches.length, 0))
    throw invalid("Every original batch must be accounted for once per scan.");
  return {
    operator: "DataSourceExec",
    table: binding.table,
    partitions,
    ...(fetch === null ? {} : { fetch }),
    ascending: ordering?.keys.map((k) => k.expression),
  };
}

/** Metadata is ordered physical preorder. Never join by display name. */
export function bindTree(
  tree: LocatedNode[],
  input: Snapshot,
  equal: Equal,
): PhysicalPlan {
  const {
    nodes,
    scans,
    effectiveSettings: { batchSize },
  } = input;
  if (
    !nodes ||
    nodes.length !== tree.length ||
    scans.length !== tree.filter((n) => n.operator === "DataSourceExec").length
  )
    throw new Incompatible(
      "INVALID_METADATA",
      "Expected one descriptor per physical node and one binding per scan.",
      tree[0],
    );
  const budget = { rows: 0, cells: 0, batches: 0 };
  let index = 0;
  function visit(): { node: PhysicalNode; meta: NodeMetadata } {
    const at = index++;
    const id = String(at);
    const source = tree[at],
      meta = nodes![at];
    const { outputSchema, partitioning, ordering } = meta;
    const partitions = partitioning.count;
    // DF56's ExecutionPlan::name distinguishes TopK. Its physical display
    // instead puts the mode in the SortExec arguments, validated below.
    const topK =
      source.operator === "SortExec" &&
      source.properties.some(
        (p) => p.name === null && /^TopK\(fetch=[1-9]\d*\)$/.test(p.rawValue),
      );
    if (
      (meta.operator !== source.operator &&
        !(topK && meta.operator === "SortExec(TopK)")) ||
      !equal(meta.path, source.path) ||
      !Number.isSafeInteger(partitions) ||
      partitions < 1 ||
      // COUNT(*) can consume a FilterExec with projection=[]: rows survive
      // even though no columns do. The operator validates the exact slots.
      (!outputSchema.length && source.operator !== "FilterExec") ||
      outputSchema.length > 64 ||
      !outputSchema.every(validField) ||
      (ordering !== null &&
        (!ordering.keys.length ||
          ordering.scope !== (partitions === 1 ? "global" : "partition"))) ||
      (source.operator !== "AggregateExec" &&
        (meta.aggregateMode !== undefined ||
          meta.aggregateArguments !== undefined ||
          meta.stateFieldIndices !== undefined))
    )
      throw new Incompatible(
        "INVALID_METADATA",
        "Check the node path, typed output schema, distribution and ordering.",
        source,
      );
    if (partitions > maxPhysicalPartitions)
      throw new Incompatible(
        "PARTITION_LIMIT",
        `${source.operator} has ${partitions} physical partitions. Simulation supports up to ${maxPhysicalPartitions} per operator. Try a lower partition target in Query Engine.`,
        source,
      );
    const inputs = source.children.map(visit);
    const children = inputs.map((i) => i.node);
    const op =
      source.operator === "DataSourceExec"
        ? bindScan(source, meta, input, id, equal, budget)
        : bindOperation(
            source,
            meta,
            children,
            inputs.map((i) => i.meta),
          );
    return {
      node: {
        id,
        path: source.path,
        op,
        children,
        partitions,
        schema: outputSchema.map((f) => ({ ...f })),
      },
      meta,
    };
  }
  const { node: root } = visit();
  return { root, batchSize };
}
