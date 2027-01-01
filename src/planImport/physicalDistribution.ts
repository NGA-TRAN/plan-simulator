import type {
  Aggregate,
  Join,
  Operation,
  Project,
  Scan,
} from "../core/physical/types.ts";
import {
  Incompatible,
  type Distribution,
  type LocatedNode,
  type NodeMetadata,
  type PhysicalKey,
  type SortKey,
} from "./contract.ts";

function invalid(node: LocatedNode, message: string): never {
  throw new Incompatible("INVALID_DISTRIBUTION", message, node);
}

function sameKey(left: PhysicalKey, right: PhysicalKey) {
  return (
    left.expression === right.expression &&
    left.outputIndex === right.outputIndex
  );
}

function sameSort(left: SortKey, right: SortKey) {
  return (
    sameKey(left, right) &&
    left.descending === right.descending &&
    left.nullsFirst === right.nullsFirst
  );
}

type Range = Extract<Distribution, { kind: "range" }>;
function sameCuts(a: Range, b: Range) {
  return (
    a.boundary === b.boundary &&
    a.splitPoints.length === b.splitPoints.length &&
    a.splitPoints.every(
      (point, i) =>
        point.length === b.splitPoints[i].length &&
        point.every((cell, j) => cell === b.splitPoints[i][j]),
    )
  );
}

function sameDistribution(a: Distribution, b: Distribution) {
  if (a.kind !== b.kind || a.count !== b.count) return false;
  if (a.kind === "hash" && b.kind === "hash")
    return (
      a.keys.length === b.keys.length &&
      a.keys.every((k, i) => sameKey(k, b.keys[i]))
    );
  if (a.kind === "range" && b.kind === "range")
    return (
      sameCuts(a, b) &&
      a.keys.length === b.keys.length &&
      a.keys.every((k, i) => sameSort(k, b.keys[i]))
    );
  return true;
}

function column(meta: NodeMetadata, index: number) {
  return {
    expression: `${meta.outputSchema[index].name}@${index}`,
    outputIndex: index,
  };
}

function checkKeys(node: LocatedNode, meta: NodeMetadata) {
  const p = meta.partitioning;
  function check(key: PhysicalKey) {
    const i = key?.outputIndex;
    if (
      i === null ||
      !Number.isInteger(i) ||
      !meta.outputSchema[i] ||
      !sameKey(key, column(meta, i))
    )
      invalid(node, `Unbound partition or sort key ${key?.expression}.`);
  }
  if (p.kind === "hash") {
    if (
      !Array.isArray(p.keys) ||
      !Array.isArray(p.expressions) ||
      !p.keys.length ||
      p.keys.length !== p.expressions.length ||
      p.keys.some((k, i) => !k || k.expression !== p.expressions[i])
    )
      invalid(node, "Hash keys and expressions disagree.");
    // A projected-away hash column can still appear as an opaque expression.
    // It can be carried forward but can never satisfy a required distribution.
    for (const k of p.keys) if (k.outputIndex !== null) check(k);
  }
  if (p.kind === "range") {
    if (
      !Array.isArray(p.keys) ||
      !p.keys.length ||
      p.boundary !== "equal-goes-right" ||
      !Array.isArray(p.splitPoints) ||
      p.splitPoints.length !== p.count - 1 ||
      p.splitPoints.some(
        (point) => !Array.isArray(point) || point.length !== p.keys.length,
      )
    )
      invalid(node, "Expected range boundaries for every partition.");
    p.keys.forEach(check);
  }
  if (meta.ordering) {
    if (
      !Array.isArray(meta.ordering.keys) ||
      !meta.ordering.keys.length ||
      meta.ordering.scope !== (p.count === 1 ? "global" : "partition")
    )
      invalid(node, "Invalid ordering scope or keys.");
    meta.ordering.keys.forEach(check);
  }
}

function checkJoin(
  node: LocatedNode,
  op: Join,
  build: Distribution,
  probe: Distribution,
) {
  if (op.mode === "CollectLeft") {
    if (build.count !== 1)
      invalid(node, "CollectLeft requires one build partition.");
    return;
  }
  if (
    build.count !== probe.count ||
    !(build.kind === "hash" || build.kind === "range") ||
    !(probe.kind === "hash" || probe.kind === "range") ||
    build.kind !== probe.kind ||
    build.keys.length !== 1 ||
    probe.keys.length !== 1 ||
    build.keys[0].outputIndex !== op.buildKey ||
    probe.keys[0].outputIndex !== op.probeKey
  )
    invalid(
      node,
      "Partitioned join inputs must be co-partitioned on their respective join keys.",
    );
  if (
    build.kind === "range" &&
    probe.kind === "range" &&
    (!sameCuts(build, probe) ||
      build.keys[0].descending !== probe.keys[0].descending ||
      build.keys[0].nullsFirst !== probe.keys[0].nullsFirst)
  )
    invalid(node, "Join range cuts and comparison rules must agree.");
}

function checkAggregate(node: LocatedNode, op: Aggregate, input: NodeMetadata) {
  const p = input.partitioning;
  if ((op.mode === "Final" || op.mode === "Single") && p.count !== 1)
    invalid(node, `${op.mode} requires a single input partition.`);
  // A subset is sufficient: equal full group tuples must land together.
  // Conversely, hashing on additional columns can split a group.
  if (
    (op.mode === "FinalPartitioned" || op.mode === "SinglePartitioned") &&
    (p.count < 2 ||
      (p.kind !== "hash" && p.kind !== "range") ||
      p.keys.some(
        (k) => k.outputIndex === null || !op.keys.includes(k.outputIndex),
      ))
  )
    invalid(node, `${op.mode} requires distribution by grouping columns.`);
  const ordered = input.ordering?.keys ?? [];
  const prefix = op.keys.findIndex((k, i) => ordered[i]?.outputIndex !== k);
  if (
    (op.clustering === "Full" && prefix !== -1) ||
    (op.clustering === "Partial([0])" && prefix !== 1)
  )
    invalid(
      node,
      "Input ordering does not establish the requested group clustering.",
    );
}

// Preserve only the leading sort keys still visible after projection. Unlike
// sorting, a hash distribution cannot be shortened to a prefix.
function remap(
  node: LocatedNode,
  output: NodeMetadata,
  input: NodeMetadata,
  slots: Project["slots"],
  ordered: number,
  offset = 0,
  equivalent?: [number, number],
) {
  function map(key: PhysicalKey) {
    if (key.outputIndex === null) return key;
    const slot = key.outputIndex + offset;
    let index = slots.indexOf(slot);
    if (index === -1 && equivalent && equivalent[0] === slot)
      index = slots.indexOf(equivalent[1]);
    if (index !== -1) return column(output, index);
    return {
      expression: `${input.outputSchema[key.outputIndex].name}@${slot}`,
      outputIndex: null,
    };
  }
  const p = input.partitioning;
  let partitioning: Distribution = p;
  if (p.kind === "hash") {
    const keys = p.keys.map(map);
    partitioning = { ...p, keys, expressions: keys.map((k) => k.expression) };
  } else if (p.kind === "range") {
    const keys = p.keys.map((k) => ({ ...k, ...map(k) }));
    if (keys.some((k) => k.outputIndex === null)) {
      // V2 drops the range guarantee, not the width, when a projected
      // filter, inner join (neither equivalent key visible), or global
      // aggregate removes the key. Require that exact unknown distribution.
      if (node.operator !== "FilterExec" && !equivalent && slots.length)
        invalid(node, "Cannot verify a projected-away range key.");
      partitioning = { kind: "unknown", count: p.count };
    } else partitioning = { ...p, keys };
  }
  const keys: SortKey[] = [];
  for (const k of input.ordering?.keys.slice(0, ordered) ?? []) {
    const mapped = map(k);
    if (mapped.outputIndex === null) break;
    keys.push({ ...k, ...mapped });
  }
  const ordering =
    input.ordering && keys.length
      ? { scope: input.ordering.scope, keys }
      : null;
  return { partitioning, ordering };
}

export function checkDistribution(
  node: LocatedNode,
  meta: NodeMetadata,
  op: Exclude<Operation, Scan>,
  children: NodeMetadata[],
) {
  const [input, probe] = children;
  for (const m of [...children, meta]) checkKeys(node, m);
  let expected: Pick<NodeMetadata, "partitioning" | "ordering">;
  switch (op.operator) {
    case "GlobalLimitExec":
    case "LocalLimitExec":
      if (op.operator === "GlobalLimitExec" && input.partitioning.count !== 1)
        invalid(node, "GlobalLimitExec requires a single input partition.");
      expected = input;
      break;
    case "SortExec":
    case "SortPreservingMergeExec": {
      const keys = op.keys.map(({ slot, descending, nullsFirst }) => ({
        ...column(input, slot),
        descending,
        nullsFirst,
      }));
      const merge = op.operator === "SortPreservingMergeExec";
      if (merge) {
        const order = input.ordering?.keys;
        if (
          input.partitioning.count < 2 ||
          keys.some((k, i) => !order?.[i] || !sameSort(k, order[i]))
        )
          invalid(node, "Merge requires matching ordered input partitions.");
      } else if (!op.preservePartitioning && input.partitioning.count !== 1)
        invalid(node, "Non-partitioned sort requires one input partition.");
      const partitioning: Distribution = merge
        ? { kind: "unknown", count: 1 }
        : input.partitioning;
      expected = {
        partitioning,
        ordering: {
          keys,
          scope: partitioning.count === 1 ? "global" : "partition",
        },
      };
      break;
    }
    case "FilterExec":
      expected = op.projection
        ? remap(node, meta, input, op.projection, Infinity)
        : input;
      break;
    case "ProjectionExec":
      expected = remap(node, meta, input, op.slots, Infinity);
      break;
    case "AggregateExec": {
      checkAggregate(node, op, input);
      const ordered =
        op.clustering === "Full"
          ? op.keys.length
          : op.clustering === "Partial([0])"
            ? 1
            : 0;
      expected = remap(node, meta, input, op.keys, ordered);
      break;
    }
    case "HashJoinExec": {
      checkJoin(node, op, input.partitioning, probe.partitioning);
      const offset = input.outputSchema.length;
      if (op.type === "Inner") {
        expected = remap(node, meta, probe, op.projection, Infinity, offset, [
          op.probeKey + offset,
          op.buildKey,
        ]);
      } else if (op.mode === "Partitioned") {
        expected = remap(node, meta, input, op.projection, 0);
      } else {
        expected = {
          partitioning: { kind: "unknown", count: probe.partitioning.count },
          ordering: null,
        };
      }
      break;
    }
    case "CoalescePartitionsExec":
      expected = {
        partitioning: { kind: "unknown", count: 1 },
        ordering: null,
      };
      break;
    case "RepartitionExec": {
      const count = meta.partitioning.count;
      const keys = op.keys.map((i) => column(input, i));
      expected = {
        partitioning:
          op.mode === "Hash"
            ? {
                kind: "hash",
                count,
                keys,
                expressions: keys.map((k) => k.expression),
              }
            : { kind: "roundRobin", count },
        ordering: null,
      };
      break;
    }
  }
  if (!sameDistribution(expected.partitioning, meta.partitioning))
    invalid(
      node,
      `${node.operator} output partitioning conflicts with its inputs or plan.`,
    );
  const a = expected.ordering,
    b = meta.ordering;
  if (
    a?.scope !== b?.scope ||
    (a &&
      b &&
      (a.keys.length !== b.keys.length ||
        a.keys.some((k, i) => !sameSort(k, b.keys[i]))))
  )
    invalid(
      node,
      `${node.operator} output ordering conflicts with its inputs or plan.`,
    );
}
