import type {
  Aggregate,
  Exchange,
  Field,
  IntegerExpression,
  IntegerOperand,
  Predicate,
  Join,
  Measure,
  Operation,
  PhysicalNode,
  Scan,
} from "../core/physical/types.ts";
import { orderTypes } from "../core/physical/ordering.ts";
import {
  Incompatible,
  type AggregateArgument,
  type LocatedNode,
  type NodeMetadata,
  type Property,
} from "./contract.ts";
import { checkDistribution } from "./physicalDistribution.ts";

type NonScan = Exclude<Operation, Scan>;

function properties(node: LocatedNode, names: (string | null)[]) {
  const seen = new Set<string | null>();
  for (const prop of node.properties) {
    if (seen.has(prop.name) || !names.includes(prop.name))
      throw new Incompatible(
        "UNSUPPORTED_OPTION",
        `Unexpected ${node.operator} option: ${prop.name ?? prop.rawValue}.`,
        node,
        prop.span,
      );
    seen.add(prop.name);
  }
}

function required(node: LocatedNode, name: string | null) {
  const p = node.properties.find((p) => p.name === name);
  if (!p)
    throw new Incompatible(
      "MISSING_PROPERTY",
      `${node.operator} requires ${name ?? "a predicate"}.`,
      node,
    );
  return p;
}

function unsupported(node: LocatedNode, p: Property): never {
  throw new Incompatible(
    "UNSUPPORTED_EXPRESSION",
    `Unsupported ${node.operator} expression: ${p.rawValue}.`,
    node,
    p.span,
  );
}

function rowCount(node: LocatedNode, p: Property, text = p.rawValue) {
  if (!/^(0|[1-9]\d*)$/.test(text) || !Number.isSafeInteger(Number(text)))
    unsupported(node, p);
  return Number(text);
}

function list(node: LocatedNode, p: Property, text = p.rawValue) {
  if (!text.startsWith("[") || !text.endsWith("]") || text.length <= 2)
    unsupported(node, p);
  // All supported expressions are comma-free; nested calls and tuples are
  // rejected by their own complete-expression checks.
  return text
    .slice(1, -1)
    .split(",")
    .map((s) => s.trim());
}

function checkSchema(
  node: LocatedNode,
  actual: readonly Field[],
  expected: readonly Field[],
) {
  if (
    actual.length !== expected.length ||
    expected.some(
      ({ name, type, nullable }, i) =>
        actual[i]?.name !== name ||
        actual[i].type !== type ||
        actual[i].nullable !== nullable,
    )
  )
    throw new Incompatible(
      "INVALID_SCHEMA",
      `${node.operator} field names, types or nullability disagree with the physical expressions.`,
      node,
    );
}

const identifier = /^[a-zA-Z_]\w*$/;
const measureExpression =
  /^(count|sum|max|avg)\((?:([a-zA-Z_]\w*)\.)?([a-zA-Z_]\w*|Int64\(1\))\)$/;
function columnName(text: string) {
  return (
    identifier.test(text) || measureExpression.test(text) || text === "count(*)"
  );
}

function slot(node: LocatedNode, p: Property, input: Field[], ref: string) {
  const match = /^([^@]+)@(0|[1-9]\d*)$/.exec(ref);
  if (!match || !columnName(match[1])) unsupported(node, p);
  const index = Number(match[2]);
  if (input[index]?.name !== match[1])
    throw new Incompatible(
      "INVALID_COLUMN",
      `Expected ${match[1]} at input slot ${index}.`,
      node,
      p.span,
    );
  return index;
}

function namedList(node: LocatedNode, p: Property) {
  return list(node, p).map((entry) => {
    const [ref, alias, ...rest] = entry.split(" as ");
    if (rest.length || (alias !== undefined && !columnName(alias)))
      unsupported(node, p);
    return { ref, alias };
  });
}

function namedSlots(node: LocatedNode, p: Property, input: Field[]) {
  const fields: Field[] = [];
  const slots = namedList(node, p).map(({ ref, alias }) => {
    const index = slot(node, p, input, ref);
    fields.push({ ...input[index], name: alias ?? input[index].name });
    return index;
  });
  return { slots, fields };
}

// DF56 prints integer literals without a type. Require a typed column on
// at least one side; only an explicit widening cast can change its width.
function project(
  node: LocatedNode,
  p: Property,
  input: Field[],
  meta: NodeMetadata,
) {
  function operand(text: string): {
    value: IntegerOperand;
    type?: string;
    nullable: boolean;
  } {
    if (/^-?(0|[1-9]\d{0,18})$/.test(text))
      return { value: { literal: BigInt(text) }, nullable: false };
    const cast = /^CAST\((.+) AS Int64\)$/.exec(text);
    const index = slot(node, p, input, cast?.[1] ?? text);
    const { type, nullable } = input[index];
    if (cast && type !== "Int32") unsupported(node, p);
    return { value: { slot: index }, type: cast ? "Int64" : type, nullable };
  }
  const fields: Field[] = [];
  const slots = namedList(node, p).map(
    ({ ref, alias }): number | IntegerExpression => {
      const [lhs, op, rhs, ...extra] = ref.split(/ ([+*/-]) /);
      if (!op && !lhs.startsWith("CAST(")) {
        const index = slot(node, p, input, lhs);
        fields.push({ ...input[index], name: alias ?? input[index].name });
        return index;
      }
      if (!alias || extra.length) unsupported(node, p);
      const left = operand(lhs);
      const right = op ? operand(rhs) : undefined;
      const type = left.type ?? right?.type;
      if (type !== "Int32" && type !== "Int64") unsupported(node, p);
      for (const arg of [left, right]) {
        if (!arg) continue;
        if ("literal" in arg.value) {
          const { literal } = arg.value;
          if (BigInt.asIntN(type === "Int32" ? 32 : 64, literal) !== literal)
            unsupported(node, p);
        } else if (arg.type !== type) unsupported(node, p);
      }
      fields.push({
        name: alias,
        type,
        nullable: left.nullable || !!right?.nullable,
      });
      if (!right) return { type, left: left.value };
      if (op !== "+" && op !== "-" && op !== "*" && op !== "/")
        unsupported(node, p);
      return { type, left: left.value, binary: { op, right: right.value } };
    },
  );
  checkSchema(node, meta.outputSchema, fields);
  return { operator: "ProjectionExec" as const, slots };
}

// Embedded filter/join projections select existing slots only.
function projectionSlots(
  node: LocatedNode,
  meta: NodeMetadata,
  input: Field[],
) {
  const p = node.properties.find((p) => p.name === "projection");
  const slots = p
    ? node.operator === "FilterExec" && p.rawValue === "[]"
      ? []
      : list(node, p).map((ref) => slot(node, p, input, ref))
    : undefined;
  checkSchema(
    node,
    meta.outputSchema,
    slots ? slots.map((i) => input[i]) : input,
  );
  return slots;
}

function predicate(
  node: LocatedNode,
  input: Field[],
  p: Property,
  term: string,
): Predicate {
  const match = /^(\w+@\d+) (?:(>=|<=|>|=|<) (-?\d+)|IS NULL)$/.exec(term);
  if (!match) unsupported(node, p);
  const index = slot(node, p, input, match[1]);
  if (input[index].type !== "Int32") unsupported(node, p);
  const comparison = match[2];
  if (!comparison) return { slot: index, comparison: "IS NULL" };
  const threshold = Number(match[3]);
  if (
    (comparison !== ">=" &&
      comparison !== "<=" &&
      comparison !== ">" &&
      comparison !== "=" &&
      comparison !== "<") ||
    threshold < -2147483648 ||
    threshold > 2147483647
  )
    unsupported(node, p);
  return { slot: index, comparison, threshold };
}

function exchange(
  node: LocatedNode,
  meta: NodeMetadata,
  input: PhysicalNode,
): Exchange {
  properties(node, ["partitioning", "input_partitions"]);
  const count = required(node, "input_partitions");
  const p = required(node, "partitioning");
  if (count.rawValue !== String(input.partitions))
    throw new Incompatible(
      "INVALID_PARTITIONS",
      "RepartitionExec input count differs from its child.",
      node,
      count.span,
    );
  const outputs = meta.partitioning.count;
  if (p.rawValue === `RoundRobinBatch(${outputs})`)
    return { operator: "RepartitionExec", mode: "RoundRobinBatch", keys: [] };
  const match = /^Hash\((\[.+\]), ([1-9]\d*)\)$/.exec(p.rawValue);
  if (!match || Number(match[2]) !== outputs) unsupported(node, p);
  const keys = list(node, p, match[1]).map((c) =>
    slot(node, p, input.schema, c),
  );
  if (keys.length > 16 || new Set(keys).size !== keys.length)
    unsupported(node, p);
  return { operator: "RepartitionExec", mode: "Hash", keys };
}

function join(
  node: LocatedNode,
  meta: NodeMetadata,
  build: Field[],
  probe: Field[],
): Join {
  properties(node, ["mode", "join_type", "on", "projection"]);
  const mode = required(node, "mode").rawValue;
  const type = required(node, "join_type").rawValue;
  if (
    (mode !== "Partitioned" && mode !== "CollectLeft") ||
    (type !== "Inner" && type !== "Left")
  )
    throw new Incompatible(
      "UNSUPPORTED_JOIN",
      `Unsupported ${mode} ${type} join.`,
      node,
    );
  const on = required(node, "on");
  const pair = /^\[\(([^,]+), ([^,]+)\)\]$/.exec(on.rawValue);
  if (!pair) unsupported(node, on);
  const buildKey = slot(node, on, build, pair[1]);
  const probeKey = slot(node, on, probe, pair[2]);
  const keyType = build[buildKey].type;
  if (
    (keyType !== "Int32" && keyType !== "Utf8") ||
    keyType !== probe[probeKey].type
  )
    unsupported(node, on);
  const fields = [
    ...build,
    ...probe.map((f) => (type === "Left" ? { ...f, nullable: true } : f)),
  ];
  // Without a join projection DataFusion emits the complete concatenation.
  const projection =
    projectionSlots(node, meta, fields) ?? fields.map((_, i) => i);
  return {
    operator: "HashJoinExec",
    mode,
    type,
    buildKey,
    probeKey,
    projection,
  };
}

function invalidArgument(node: LocatedNode, p: Property): never {
  throw new Incompatible(
    "INVALID_AGGREGATE_ARGUMENT",
    "Unsupported or inconsistent physical aggregate inputs. Check the child slots, literal type and casts.",
    node,
    p.span,
  );
}

// Aggregate display names are not slotted SQL expressions. A qualifier is
// not a binding: the physical schema contains neither relations nor aliases.
function rawMeasure(
  node: LocatedNode,
  p: Property,
  expr: string,
  input: Field[],
  argument?: AggregateArgument,
) {
  const match = measureExpression.exec(expr);
  if (!match) unsupported(node, p);
  const [, name, qualifier, column] = match;
  const fn = name.toUpperCase();
  if (fn !== "COUNT" && fn !== "MAX" && fn !== "SUM" && fn !== "AVG")
    unsupported(node, p);
  let index: number | null = null;
  if (column === "Int64(1)") {
    if (fn !== "COUNT" || qualifier) unsupported(node, p);
    if (
      argument &&
      (argument.kind !== "literal" ||
        argument.type !== "Int64" ||
        argument.value !== 1n)
    )
      invalidArgument(node, p);
  } else if (argument) {
    // Only the lossless widenings already performed by the reducers.
    const ref = argument.kind === "cast" ? argument.input : argument;
    if (
      ref?.kind !== "column" ||
      !Number.isInteger(ref.inputIndex) ||
      input[ref.inputIndex]?.name !== column
    )
      invalidArgument(node, p);
    index = ref.inputIndex;
    if (
      argument.kind === "cast" &&
      !(
        input[index].type === "Int32" &&
        ((fn === "SUM" && argument.type === "Int64") ||
          (fn === "AVG" && argument.type === "Float64"))
      )
    )
      invalidArgument(node, p);
  } else {
    const matches = input.flatMap((f, i) => (f.name === column ? [i] : []));
    if (matches.length !== 1)
      throw new Incompatible(
        matches.length ? "AMBIGUOUS_COLUMN" : "INVALID_COLUMN",
        matches.length
          ? `${expr} could read ${matches.map((i) => `${column}@${i}`).join(" or ")}. Query Engine must supply the aggregate input position.`
          : `${expr} has no input column named ${column}.`,
        node,
        p.span,
      );
    index = matches[0];
  }
  let type = index === null ? "Int64" : input[index].type;
  if (fn === "COUNT") type = "Int64";
  else if (fn === "AVG") {
    if (type !== "Int32" && type !== "Float64") unsupported(node, p);
    type = "Float64";
  } else {
    if (!["Int32", "Int64", "UInt64", "Float64"].includes(type))
      unsupported(node, p);
    if (fn === "SUM" && type === "Int32") type = "Int64";
  }
  const result = { name: expr, type, nullable: fn !== "COUNT" };
  const state = (label: string) => ({ ...result, name: `${expr}[${label}]` });
  const fields =
    fn === "AVG"
      ? [{ ...state("count"), type: "UInt64" }, state("sum")]
      : [state(fn === "MAX" ? "value" : name)];
  const measure: Measure = { fn, slot: index, states: [] };
  return { measure, fields, result };
}

// Exchanges move complete rows. A matching schema by itself cannot prove
// that a child generated the expected states or used the same grouping.
function partialSource(
  node: LocatedNode,
  child: PhysicalNode,
  keys: number[],
  count: number,
) {
  while (
    child.children.length === 1 &&
    (child.op.operator === "RepartitionExec" ||
      (child.op.operator === "CoalescePartitionsExec" &&
        child.op.fetch === undefined) ||
      (child.op.operator === "SortPreservingMergeExec" &&
        child.op.fetch === undefined))
  )
    child = child.children[0];
  if (
    child.op.operator !== "AggregateExec" ||
    child.op.mode !== "Partial" ||
    child.children.length !== 1 ||
    child.op.keys.length !== keys.length ||
    keys.some((k, i) => k !== i) ||
    child.op.measures.length !== count
  )
    throw new Incompatible(
      "INVALID_AGGREGATE_STATE",
      "Final aggregation requires corresponding Partial groups and measures.",
      node,
    );
  return { input: child.children[0].schema, measures: child.op.measures };
}

function aggregate(
  node: LocatedNode,
  meta: NodeMetadata,
  child: PhysicalNode,
): Aggregate {
  properties(node, ["mode", "gby", "aggr", "group_clustering_mode"]);
  const mode = required(node, "mode").rawValue;
  const group = required(node, "gby");
  const global = group.rawValue === "[]";
  if (
    mode !== meta.aggregateMode ||
    (global && (mode === "SinglePartitioned" || mode === "FinalPartitioned")) ||
    (mode !== "Partial" &&
      mode !== "Single" &&
      mode !== "SinglePartitioned" &&
      mode !== "Final" &&
      mode !== "FinalPartitioned")
  )
    throw new Incompatible(
      "INVALID_AGGREGATE_MODE",
      `Unsupported or conflicting AggregateExec mode ${mode}.`,
      node,
    );
  const clustering =
    node.properties.find((p) => p.name === "group_clustering_mode")?.rawValue ??
    "None";
  if (
    clustering !== "None" &&
    (global || (clustering !== "Full" && clustering !== "Partial([0])"))
  )
    throw new Incompatible(
      "UNSUPPORTED_CLUSTERING",
      `Unsupported group clustering ${clustering}.`,
      node,
    );
  const { slots: keys, fields: groups } = global
    ? { slots: [], fields: [] }
    : namedSlots(node, group, child.schema);
  if (new Set(keys).size !== keys.length) unsupported(node, group);
  const p = required(node, "aggr");
  const exprs = list(node, p);
  const bindings = meta.aggregateArguments;
  if (
    bindings !== undefined &&
    (!Array.isArray(bindings) || bindings.length !== exprs.length)
  )
    invalidArgument(node, p);
  const partial =
    mode === "Final" || mode === "FinalPartitioned"
      ? partialSource(node, child, keys, exprs.length)
      : null;
  const indices = meta.stateFieldIndices;
  if (
    mode === "Partial"
      ? indices?.length !== exprs.length
      : indices !== undefined
  )
    throw new Incompatible(
      "INVALID_AGGREGATE_STATE",
      "Expected one state index list per Partial measure only.",
      node,
    );
  const output = [...groups];
  const states = partial ? child.schema.slice(0, keys.length) : [...groups];
  const measures = exprs.map((expr, i) => {
    const src = partial?.measures[i];
    const args = bindings?.[i];
    if (
      bindings &&
      (!Array.isArray(args) ||
        args.length !== (src?.states.length ?? 1) ||
        !args[0])
    )
      invalidArgument(node, p);
    // Final reads its immediate child's state columns. The argument of the
    // displayed function was already resolved on the matching Partial.
    if (
      src &&
      args &&
      src.states.some(
        (s, j) => args[j]?.kind !== "column" || args[j].inputIndex !== s,
      )
    )
      invalidArgument(node, p);
    const argument: AggregateArgument | undefined = src
      ? src.slot === null
        ? { kind: "literal", type: "Int64", value: 1n }
        : { kind: "column", inputIndex: src.slot }
      : args?.[0];
    const { measure, fields, result } = rawMeasure(
      node,
      p,
      expr,
      partial?.input ?? child.schema,
      argument,
    );
    if (mode === "Partial" || partial) {
      const positions = src?.states ?? indices?.[i];
      if (
        !Array.isArray(positions) ||
        positions.length !== fields.length ||
        fields.some((_, j) => positions[j] !== states.length + j) ||
        (src && (src.fn !== measure.fn || src.slot !== measure.slot))
      )
        throw new Incompatible(
          "INVALID_AGGREGATE_STATE",
          `Inconsistent state slots for ${expr}.`,
          node,
          p.span,
        );
      states.push(...fields);
      measure.states = [...positions];
      if (partial) measure.slot = null;
    }
    output.push(result);
    return measure;
  });
  if (partial) checkSchema(node, child.schema, states);
  checkSchema(node, meta.outputSchema, mode === "Partial" ? states : output);
  return { operator: "AggregateExec", mode, keys, clustering, measures };
}

function orderedKeys(node: LocatedNode, p: Property, schema: Field[]) {
  return list(node, p).map((entry) => {
    // DataFusion omits NULLS FIRST in physical display, in either direction.
    const m = /^(.+@\d+) (ASC|DESC)( NULLS LAST)?$/.exec(entry);
    if (!m) unsupported(node, p);
    const index = slot(node, p, schema, m[1]);
    if (!orderTypes.some((type) => type === schema[index].type))
      unsupported(node, p);
    return { slot: index, descending: m[2] === "DESC", nullsFirst: !m[3] };
  });
}

function bind(
  node: LocatedNode,
  meta: NodeMetadata,
  children: PhysicalNode[],
  childMeta: NodeMetadata[],
): NonScan {
  const operator = node.operator;
  const [input, probe] = children;
  switch (operator) {
    case "ProjectionExec": {
      properties(node, ["expr"]);
      return project(node, required(node, "expr"), input.schema, meta);
    }
    case "FilterExec": {
      properties(node, [null, "projection"]);
      const p = required(node, null);
      const terms = p.rawValue.split(" AND ");
      if (terms.length > 16) unsupported(node, p);
      const predicates = terms.map((term) =>
        predicate(node, input.schema, p, term),
      );
      const projection = projectionSlots(node, meta, input.schema);
      return { operator, predicates, ...(projection && { projection }) };
    }
    case "RepartitionExec":
      checkSchema(node, meta.outputSchema, input.schema);
      return exchange(node, meta, input);
    case "CoalescePartitionsExec": {
      properties(node, ["fetch"]);
      checkSchema(node, meta.outputSchema, input.schema);
      const fetch = node.properties[0];
      return fetch ? { operator, fetch: rowCount(node, fetch) } : { operator };
    }
    case "LocalLimitExec":
    case "GlobalLimitExec": {
      const global = operator === "GlobalLimitExec";
      properties(node, global ? ["skip", "fetch"] : ["fetch"]);
      checkSchema(node, meta.outputSchema, input.schema);
      const fetch = required(node, "fetch");
      return {
        operator,
        skip: global ? rowCount(node, required(node, "skip")) : 0,
        fetch:
          global && fetch.rawValue === "None" ? null : rowCount(node, fetch),
      };
    }
    case "SortPreservingMergeExec": {
      properties(node, [null, "fetch"]);
      checkSchema(node, meta.outputSchema, input.schema);
      const fetch = node.properties.find((p) => p.name === "fetch");
      return {
        operator,
        keys: orderedKeys(node, required(node, null), input.schema),
        ...(fetch ? { fetch: rowCount(node, fetch) } : {}),
      };
    }
    case "SortExec": {
      properties(node, [null, "expr", "preserve_partitioning"]);
      checkSchema(node, meta.outputSchema, input.schema);
      const preserve = required(node, "preserve_partitioning");
      if (!/^\[(true|false)\]$/.test(preserve.rawValue))
        unsupported(node, preserve);
      const keys = orderedKeys(node, required(node, "expr"), input.schema);
      const ordered = childMeta[0].ordering?.keys;
      const inputOrdered = keys.every(
        (k, i) =>
          ordered?.[i]?.outputIndex === k.slot &&
          ordered[i].descending === k.descending &&
          ordered[i].nullsFirst === k.nullsFirst,
      );
      const mode = node.properties.find((p) => p.name === null);
      let fetch: number | undefined;
      if (mode) {
        const match = /^TopK\(fetch=([1-9]\d*)\)$/.exec(mode.rawValue);
        if (!match) unsupported(node, mode);
        fetch = rowCount(node, mode, match[1]);
      }
      return {
        operator,
        keys,
        inputOrdered,
        preservePartitioning: preserve.rawValue === "[true]",
        ...(fetch === undefined ? {} : { fetch }),
      };
    }
    case "HashJoinExec":
      return join(node, meta, input.schema, probe.schema);
    case "AggregateExec":
      return aggregate(node, meta, input);
    default:
      throw new Incompatible(
        "UNSUPPORTED_OPERATOR",
        `Simulation does not support ${operator}.`,
        node,
      );
  }
}

export function bindOperation(
  node: LocatedNode,
  meta: NodeMetadata,
  children: PhysicalNode[],
  childMeta: NodeMetadata[],
): NonScan {
  const wrapper = node.wrappers[0];
  if (wrapper)
    throw new Incompatible(
      "UNSUPPORTED_WRAPPER",
      `Cannot simulate ${wrapper.operator} around ${node.operator}.`,
      node,
      wrapper.span,
    );
  const arity = node.operator === "HashJoinExec" ? 2 : 1;
  if (
    node.children.length !== arity ||
    children.length !== arity ||
    childMeta.length !== arity
  )
    throw new Incompatible(
      "INVALID_ARITY",
      `${node.operator} expects ${arity} inputs.`,
      node,
    );
  if (
    node.operator !== "AggregateExec" &&
    (meta.aggregateMode !== undefined ||
      meta.aggregateArguments !== undefined ||
      meta.stateFieldIndices !== undefined)
  )
    throw new Incompatible(
      "UNSUPPORTED_OPTION",
      `Unexpected aggregate metadata for ${node.operator}.`,
      node,
    );
  children.forEach((child, i) => {
    checkSchema(node, childMeta[i].outputSchema, child.schema);
    if (child.partitions !== childMeta[i].partitioning.count)
      throw new Incompatible(
        "INVALID_PARTITIONS",
        `Conflicting partition count for input ${i}.`,
        node,
      );
  });
  const op = bind(node, meta, children, childMeta);
  checkDistribution(node, meta, op, childMeta);
  return op;
}
