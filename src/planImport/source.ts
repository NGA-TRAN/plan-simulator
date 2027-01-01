import {
  Incompatible,
  type BoundSource,
  type Field,
  type LocatedNode,
  type ScanBinding,
  type SourceTable,
} from "./contract.ts";

function isCell(value: unknown, field: Field): value is string | number | null {
  if (value === null) return field.nullable;
  if (field.type === "Utf8") return typeof value === "string";
  return (
    field.type === "Int32" &&
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= -2147483648 &&
    value <= 2147483647
  );
}

function isRow(
  row: readonly unknown[],
  fields: readonly Field[],
): row is readonly (string | number | null)[] {
  return (
    row.length === fields.length && fields.every((f, j) => isCell(row[j], f))
  );
}

/** The first profile consumes whole, unordered memory batches without a
 * pushed-down fetch. Do not infer a mapping from counts or target partitions. */
export function bindSource(
  node: LocatedNode,
  sizes: number[],
  scans: readonly ScanBinding[],
  tables: readonly SourceTable[],
): BoundSource {
  const invalid = (message: string) =>
    new Incompatible("INVALID_SOURCE", message, node);
  const binding = scans[0];
  if (
    scans.length !== 1 ||
    binding.operator !== node.operator ||
    binding.path.length !== node.path.length ||
    binding.path.some((index, i) => index !== node.path[i])
  )
    throw invalid(
      "Expected exactly one scan binding at the physical child path.",
    );
  if (
    binding.fetch !== null ||
    binding.ordering !== null ||
    binding.partitioning.kind !== "unknown"
  )
    throw new Incompatible(
      "UNSUPPORTED_SCAN",
      "Only unordered memory scans without fetch or declared distribution are supported.",
      node,
    );
  if (
    binding.partitioning.count !== sizes.length ||
    binding.partitions.length !== sizes.length
  )
    throw invalid("Scan partition count conflicts with the physical plan.");
  const matches = tables.filter((t) => t.name === binding.table);
  if (matches.length !== 1)
    throw invalid("Expected one matching source table.");
  const table = matches[0];
  const fields = table.fields;
  if (
    !fields.length ||
    fields.some(
      (f) =>
        !["Int32", "Utf8"].includes(f.type) ||
        typeof f.nullable !== "boolean" ||
        !f.name,
    )
  )
    throw invalid(
      "Expected named Int32 or Utf8 source fields with nullability.",
    );
  const names = new Set<string>();
  const schema = binding.outputSchema.map(
    ({ name, type, nullable, sourceIndex }) => {
      const field = fields[sourceIndex];
      if (
        !Number.isInteger(sourceIndex) ||
        !field ||
        name !== field.name ||
        type !== field.type ||
        nullable !== field.nullable ||
        names.has(name) ||
        name === "__proto__"
      )
        throw invalid("Scan output does not match the source schema.");
      names.add(name);
      return { name, type, nullable };
    },
  );
  if (!schema.length) throw invalid("Zero-column scans are not supported.");

  let rowCount = 0;
  const seen = new Set<string>();
  const partitions = binding.partitions.map((part, p) => {
    if (part.index !== p || part.batches.length !== sizes[p])
      throw invalid(`P${p} conflicts with the planned batch assignments.`);
    return part.batches.map((ref) => {
      const { sourcePartition, sourceBatch } = ref;
      const key = `${sourcePartition}:${sourceBatch}`;
      const batch = table.partitions[sourcePartition]?.batches[sourceBatch];
      if (
        !Number.isInteger(sourcePartition) ||
        !Number.isInteger(sourceBatch) ||
        !batch ||
        seen.has(key) ||
        ref.rowCount !== batch.length
      )
        throw invalid(`Invalid or repeated source batch ${key}.`);
      seen.add(key);
      rowCount += batch.length;
      if (rowCount > 100_000 || rowCount * fields.length > 1_000_000)
        throw new Incompatible(
          "LIMIT_EXCEEDED",
          "Input exceeds the bounded memory scan profile.",
          node,
        );
      const rows = batch.map((row, i) => {
        if (!isRow(row, fields))
          throw invalid(
            `Row ${i} in batch ${key} conflicts with its source schema.`,
          );
        const cells = Object.fromEntries(
          binding.outputSchema.map(({ sourceIndex, name }) => [
            name,
            row[sourceIndex],
          ]),
        );
        return { id: `${key}:${i}`, cells };
      });
      return { sourcePartition, sourceBatch, rowCount: batch.length, rows };
    });
  });
  if (seen.size !== table.partitions.reduce((n, p) => n + p.batches.length, 0))
    throw invalid("The scan does not account for every original source batch.");
  return { path: node.path, table: binding.table, schema, partitions };
}
