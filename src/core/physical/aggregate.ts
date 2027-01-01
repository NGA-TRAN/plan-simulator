import { AGGREGATE_FUNCTIONS } from "../aggregate.ts";
import { validateAggregatePlan } from "../aggregatePlan.ts";
import {
  checkOptions,
  checkStream,
  maxPhysicalPartitions,
} from "../planStream.ts";
import {
  batchId,
  maxRows,
  stride,
  transfer,
  work,
  workFor,
  type Aggregate,
  type Batch,
  type Field,
  type PhysicalNode,
  type Row,
  type Stage,
  type Stream,
  type Value,
} from "./types.ts";

const int64Max = (1n << 63n) - 1n;
const uint64Max = (1n << 64n) - 1n;
const numeric = ["Int32", "Int64", "UInt64", "Float64"];
const supported = [...numeric, "Boolean", "Utf8"];
// Per-node playback limits, not engine memory settings.
const maxBatches = 10_000;
const maxCells = 2_000_000;

function field(schema: Field[], slot: number) {
  const f = schema[slot];
  if (!Number.isInteger(slot) || !f || !supported.includes(f.type))
    throw new Error(`Unsupported aggregate slot ${slot}: ${f?.type}`);
  return f;
}

function read(row: Row, schema: Field[], slot: number) {
  const v = row.cells[slot];
  const { type, nullable } = schema[slot];
  if (v === null && nullable) return null;
  switch (type) {
    case "Int32":
      if (
        typeof v === "number" &&
        Number.isInteger(v) &&
        v >= -2147483648 &&
        v <= 2147483647
      )
        return v;
      break;
    case "Int64":
      if (typeof v === "bigint" && v >= -int64Max - 1n && v <= int64Max)
        return v;
      break;
    case "UInt64":
      if (typeof v === "bigint" && v >= 0n && v <= uint64Max) return v;
      break;
    case "Float64":
      if (typeof v === "number" && Number.isFinite(v)) return v;
      break;
    case "Boolean":
      if (typeof v === "boolean") return v;
      break;
    case "Utf8":
      if (typeof v === "string") return v;
  }
  throw new Error(`Invalid ${type} aggregate input at slot ${slot}`);
}

type Accumulator = { value: number | bigint | null; count: bigint };
type Group = {
  id: string;
  keys: Value[];
  accumulators: Accumulator[];
  snapshot?: Row;
};

// Reuse the standalone mode/partition/clustering checks without its number-only,
// single-measure machine, which also snapshots the full input lineage.
function bind(node: PhysicalNode<Aggregate>, input: Field[]) {
  const { op, schema, partitions } = node;
  const { keys, mode, clustering } = op;
  checkOptions(
    op,
    ["operator", "mode", "keys", "clustering", "measures"],
    "aggregate",
  );
  if (
    !op.measures.length ||
    !["None", "Full", "Partial([0])"].includes(clustering)
  )
    throw new Error("Unsupported aggregate measures or clustering");
  const partial = mode === "Partial";
  const merge = mode === "Final" || mode === "FinalPartitioned";
  const global = keys.length === 0;
  if (global) {
    if (clustering !== "None")
      throw new Error("Global aggregates do not support clustering");
    if (
      !["Partial", "Final", "Single"].includes(mode) ||
      !Number.isInteger(partitions) ||
      partitions < 1 ||
      partitions > (partial ? maxPhysicalPartitions : 1)
    )
      throw new Error("Unsupported global aggregate mode or partition count");
  }
  const used = new Set<number>();
  function output(slot: number, type: string) {
    if (used.has(slot) || field(schema, slot).type !== type)
      throw new Error(
        `Invalid aggregate output slot ${slot}: expected ${type}`,
      );
    used.add(slot);
  }
  keys.forEach((slot, i) => output(i, field(input, slot).type));
  const keyNames = keys.map(String);
  const reducers = op.measures.map((measure, i) => {
    checkOptions(measure, ["fn", "slot", "states"], "aggregate measure");
    const { fn, slot, states } = measure;
    if (global) {
      if (!AGGREGATE_FUNCTIONS.includes(fn))
        throw new Error("Unsupported aggregate function");
    } else {
      validateAggregatePlan(
        {
          mode,
          fn,
          partitions,
          keys: keyNames,
          order: clustering === "None" ? "unordered" : "clustered",
          groupClusteringMode:
            clustering === "Partial([0])" ? clustering : undefined,
        },
        maxPhysicalPartitions,
      );
    }
    const width = fn === "AVG" ? 2 : 1;
    if (
      states.length !== (merge || partial ? width : 0) ||
      (merge ? slot !== null : slot === null && fn !== "COUNT")
    )
      throw new Error(`Invalid ${mode} ${fn} argument or state slots`);
    const arg = merge ? states[width - 1] : slot;
    const type = arg === null ? undefined : field(input, arg).type;
    const dest = partial ? states[0] : keys.length + i;
    if (fn === "COUNT") {
      if (merge && type !== "Int64")
        throw new Error("COUNT requires Int64 states");
      output(dest, "Int64");
    } else if (fn === "AVG") {
      if (
        !(type === "Float64" || (!merge && type === "Int32")) ||
        (merge && field(input, states[0]).type !== "UInt64")
      )
        throw new Error(
          "AVG requires Int32/Float64 input or UInt64, Float64 states",
        );
      if (partial) output(dest, "UInt64");
      output(partial ? states[1] : dest, "Float64");
    } else {
      if (
        !type ||
        !numeric.includes(type) ||
        (merge && fn === "SUM" && type === "Int32")
      )
        throw new Error(`Unsupported ${fn} input or state type: ${type}`);
      output(dest, fn === "SUM" && type === "Int32" ? "Int64" : type);
    }

    function add(a: Accumulator, row: Row) {
      const v = arg === null ? 1n : read(row, input, arg);
      if (fn === "COUNT") {
        if (merge && (typeof v !== "bigint" || v < 0n))
          throw new Error("Invalid COUNT state");
        a.count += merge ? (v as bigint) : v === null ? 0n : 1n;
        if (a.count > int64Max) throw new Error("COUNT overflow");
        return;
      }
      if (fn === "AVG") {
        const n = merge ? read(row, input, states[0]) : v === null ? null : 1n;
        if (n === null && v === null) return;
        if (typeof n !== "bigint" || n <= 0n || v === null)
          throw new Error("Invalid AVG count/sum state");
        a.count += n;
        if (a.count > Number.MAX_SAFE_INTEGER)
          throw new Error("Unsupported AVG count precision");
      }
      if (v === null) return;
      if (typeof v !== "number" && typeof v !== "bigint")
        throw new Error(`Invalid ${fn} value`);
      if (fn === "MAX") {
        if (
          a.value === null ||
          v > a.value ||
          (v === 0 && Object.is(a.value, -0))
        )
          a.value = v;
      } else if (fn === "AVG" || type === "Float64") {
        a.value = Number(a.value) + Number(v);
        if (!Number.isFinite(a.value)) throw new Error(`${fn} overflow`);
      } else {
        // Both scalar and grouped integer SUM use add_wrapping.
        const sum = BigInt(a.value ?? 0) + BigInt(v);
        a.value =
          type === "UInt64" ? BigInt.asUintN(64, sum) : BigInt.asIntN(64, sum);
      }
    }

    function write(a: Accumulator, cells: Value[]) {
      if (fn === "COUNT") cells[dest] = a.count;
      else if (fn === "AVG" && partial) {
        cells[dest] = a.count || null;
        cells[states[1]] = a.value;
      } else if (fn === "AVG" && a.count) {
        cells[dest] = Number(a.value) / Number(a.count);
      } else cells[dest] = a.value;
    }
    return { add, write };
  });
  if (used.size !== schema.length)
    throw new Error("Unexpected aggregate output fields");
  return reducers;
}

/** Eager finite lanes. Pressure triggers, slicing and timing are illustrative,
 * not a recording of native memory use, batch packing or polls. */
export function executeAggregate(
  node: PhysicalNode<Aggregate>,
  child: Stage,
  batchSize: number,
  pressure = false,
): Stream {
  const { op, partitions } = node;
  if (
    typeof pressure !== "boolean" ||
    (pressure &&
      (!op.keys.length || op.mode !== "Partial" || op.clustering !== "None"))
  )
    throw new Error("Pressure is supported only for grouped unordered Partial");
  if (
    !Number.isSafeInteger(batchSize) ||
    batchSize < 1 ||
    child.node.partitions !== partitions
  )
    throw new Error("Invalid aggregate batch size or partition count");
  let inputsSeen = 0;
  let rowsSeen = 0;
  for (const lane of child.batches) {
    inputsSeen += lane.length;
    if (inputsSeen > maxBatches)
      throw new Error("Aggregate input batch budget exceeded");
    for (const batch of lane) {
      rowsSeen += batch.rows.length;
      if (rowsSeen > maxRows)
        throw new Error("Aggregate input row budget exceeded");
    }
  }
  const reducers = bind(node, child.node.schema);
  checkStream(partitions, child);
  const stream: Stream = { batches: [], endAt: [], updates: [] };
  const owned = new Set<string>();
  let keyUnits = 0;
  let returns = 0;
  let groups = 0;
  let history = 0;
  for (const [partition, inputs] of child.batches.entries()) {
    const batches: Batch[] = [];
    const open = new Map<string, Group>();
    const closed = new Set<Value>();
    let cluster: Value | undefined;
    let ordinal = 0;
    let nextReturn = 0;
    let ready = 0;

    function createGroup(key: string, keys: Value[]): Group {
      if (++groups > maxRows || groups * node.schema.length > maxCells)
        throw new Error("Aggregate output budget exceeded");
      if (op.mode !== "Partial" && partitions > 1) {
        if (owned.has(key))
          throw new Error("Group split across aggregate partitions");
        owned.add(key);
      }
      const group = {
        id: `${node.id}:P${partition}-G${++ordinal}`,
        keys,
        accumulators: reducers.map(() => ({ value: null, count: 0n })),
      };
      open.set(key, group);
      return group;
    }
    // A scalar accumulator exists before the first batch, even on an empty lane.
    const scalar = op.keys.length ? undefined : createGroup("[]", []);

    function snapshot(group: Group): Row {
      if (!group.snapshot) {
        const cells = group.keys.slice();
        reducers.forEach((r, i) => r.write(group.accumulators[i], cells));
        group.snapshot = { id: group.id, cells };
      }
      return group.snapshot;
    }
    function close(rows: Row[]) {
      for (const group of open.values()) rows.push(snapshot(group));
      open.clear();
    }
    function emit(rows: Row[], at: number) {
      for (let i = 0; i < rows.length; i += batchSize) {
        if (++returns > maxBatches)
          throw new Error("Aggregate output batch budget exceeded");
        const time = Math.max(at, nextReturn);
        batches.push({
          id: batchId(node, partition, batches.length),
          partition,
          at: time,
          rows: rows.slice(i, i + batchSize),
        });
        nextReturn = time + stride;
      }
    }

    function groupFor(row: Row, completed: Row[]): Group {
      if (scalar) return scalar;
      const keys = op.keys.map((slot) => read(row, child.node.schema, slot));
      if (keys.some((v) => typeof v === "string" && v.length > 4096))
        throw new Error("Aggregate key too large");
      // Encode a tuple, not a delimiter-joined string. A nested array is
      // disjoint from every scalar key, including a decimal-looking string.
      const key = JSON.stringify(keys, (_, v) =>
        typeof v === "bigint" ? [String(v)] : v,
      );
      keyUnits += key.length;
      if (keyUnits > 16_000_000)
        throw new Error("Aggregate key budget exceeded");
      if (op.clustering !== "None") {
        const run = op.clustering === "Full" ? key : keys[0];
        if (cluster !== run) {
          if (closed.has(run))
            throw new Error("Non-contiguous aggregate cluster");
          if (cluster !== undefined) closed.add(cluster);
          close(completed);
          cluster = run;
        }
      }
      return open.get(key) ?? createGroup(key, keys);
    }

    for (const input of inputs) {
      if (input.partition !== partition)
        throw new Error("Aggregate input partition mismatch");
      const start = Math.max(input.at + transfer, ready);
      const commit = start + workFor(input.rows.length, batchSize);
      ready = commit;
      const completed: Row[] = [];
      for (const row of input.rows) {
        const group = groupFor(row, completed);
        group.snapshot = undefined;
        reducers.forEach((r, i) => r.add(group.accumulators[i], row));
      }
      history += open.size * node.schema.length;
      if (history > maxCells)
        throw new Error("Aggregate group history budget exceeded");
      const states = Array.from(open.values(), snapshot);
      stream.updates.push({
        partition,
        input,
        start,
        at: commit,
        groups: states,
        phase:
          op.mode === "Final" || op.mode === "FinalPartitioned"
            ? "Merge states"
            : scalar
              ? "Update accumulator"
              : "Update groups",
      });
      if (pressure && states.length) {
        // Assume a failed resize after this update. Keep the populated
        // snapshot visible before emitting it and resetting this lane.
        const at = commit + work;
        open.clear();
        stream.updates.push({
          partition,
          start: commit,
          at,
          groups: [],
          phase: "Pressure flush",
        });
        emit(states, at);
        // Drain every slice before processing another input or EOF.
        ready = batches[batches.length - 1].at + work;
      } else emit(completed, commit);
    }
    const eof = Math.max(ready, child.endAt[partition] + transfer);
    const tail: Row[] = [];
    close(tail);
    stream.updates.push({
      partition,
      start: eof,
      at: eof,
      groups: [],
      phase: "End of input",
    });
    emit(tail, eof);
    stream.batches.push(batches);
    stream.endAt.push(Math.max(eof, nextReturn));
  }
  stream.updates.sort((a, b) => a.at - b.at || a.partition - b.partition);
  return stream;
}
