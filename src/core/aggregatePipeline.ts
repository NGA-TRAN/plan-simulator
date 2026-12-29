/** Finite Partial → Hash Repartition → FinalPartitioned teaching plan.
 * Reuses aggregate and repartition semantics; only edge readiness is synthetic.
 * See AGGREGATE_EXEC.md for the DataFusion pins and validation boundaries.
 */
import { AggregateMachine } from "./aggregate.ts";
import type {
  AggregateConfig,
  AggregateRow,
  AggregateRun,
  AggregateBatch,
} from "./aggregate.ts";
import { RepartitionMachine } from "./repartition.ts";
import type { InputBatch, RepartitionRun } from "./repartition.ts";

export type AggregatePipelineScenario =
  "unordered" | "sorted-hash" | "sorted-preserve";
export type AggregatePipelineConfig = Omit<AggregateConfig, "mode"> & {
  scenario?: AggregatePipelineScenario;
};
export const PIPELINE_KEYS = "ABCDEFGHI";
export const PIPELINE_PARTITION_KEYS = ["ADG", "BEH", "CFI"] as const;
export type AggregateTransfer = {
  id: string;
  partition: number;
  start: number;
  end: number;
  rows: AggregateRow[];
};
export type AggregatePipeline = {
  config: AggregatePipelineConfig;
  partial: AggregateRun;
  repartition: RepartitionRun;
  final: AggregateRun;
  partialLinks: AggregateTransfer[];
  finalLinks: AggregateTransfer[];
  resultLinks: AggregateTransfer[];
  duration: number;
  totalRows: number;
};
const TRANSFER_TIME = 2;
// An illustrative exchange residence interval lets state rows visibly route
// before downstream transfer starts. This is not measured native latency.
export const PIPELINE_ROUTING_TIME = 1.2;

function finish(machine: AggregateMachine): AggregateRun {
  machine.start();
  machine.advanceTo(Infinity);
  if (machine.status !== "complete")
    throw new Error("Connected aggregate failed");
  return {
    config: machine.config,
    order: machine.order,
    inputs: machine.inputs,
    events: machine.events,
    duration: machine.events.at(-1)?.at ?? 0,
  };
}
function transfers(
  events: { id: string; at: number; partition: number; rows: AggregateRow[] }[],
  partitions: number,
  hold = 0,
) {
  const ready = Array<number>(partitions).fill(0);
  return events.map((event) => {
    const start = Math.max(event.at + hold, ready[event.partition]);
    const end = start + TRANSFER_TIME;
    ready[event.partition] = end;
    return {
      id: event.id,
      partition: event.partition,
      rows: structuredClone(event.rows),
      start,
      end,
    };
  });
}
function aggregateTransfers(run: AggregateRun) {
  return transfers(
    run.events
      .filter((e) => e.kind === "output")
      .map((e) => ({
        id: e.batchId!,
        at: e.at,
        partition: e.partition,
        rows: e.rows!,
      })),
    run.config.partitions,
  );
}

export function createAggregatePipeline(
  config: AggregatePipelineConfig,
): AggregatePipeline {
  if (config.partitions !== 2 && config.partitions !== 3)
    throw new Error("Connected lesson requires 2 or 3 input partitions");
  const scenario = config.scenario ?? "unordered";
  if (!["unordered", "sorted-hash", "sorted-preserve"].includes(scenario))
    throw new Error("Unsupported pipeline scenario");
  const sorted = scenario !== "unordered";
  const preserveOrder = scenario === "sorted-preserve";
  const partialConfig: AggregateConfig = {
    fn: config.fn,
    partitions: config.partitions,
    rowsPerBatch: config.rowsPerBatch,
    mode: "partial",
    pressure: !sorted && config.pressure,
  };
  // Same 28 rows/partition in every scenario. Uneven group sizes let ordinary
  // hash visibly interleave earlier/later keys from differently progressing
  // sorted inputs. Three keys/bucket make early Final output visible with the
  // default four-row exchange batches. IDs/values are independent of ordering.
  const counts = [
    [2, 2, 2, 2, 2, 2, 2, 2, 12],
    [8, 2, 2, 2, 2, 2, 2, 2, 6],
    [4, 2, 2, 2, 2, 2, 4, 2, 8],
  ];
  const raw: AggregateRow[][] = Array.from(
    { length: config.partitions },
    (_, p) => {
      const groups = [...PIPELINE_KEYS].map((key, k) =>
        Array.from({ length: counts[p][k] }, (_, i): AggregateRow => {
          const id = `P${p}-${key}${i + 1}`;
          return {
            kind: "raw",
            key,
            id,
            lineage: [id],
            value: (p + 1) * 10 + k * 3 + i,
          };
        }),
      );
      if (sorted) return groups.flat();
      // Interleave all keys, returning to groups in subsequent passes.
      return Array.from({ length: Math.max(...counts[p]) }, (_, i) =>
        groups.flatMap((group) => (group[i] ? [group[i]] : [])),
      ).flat();
    },
  );
  const partial = finish(
    new AggregateMachine(partialConfig, sorted ? "sorted" : "unordered", raw),
  );
  const partialLinks = aggregateTransfers(partial);
  const states = new Map(
    partialLinks.flatMap((link) =>
      link.rows.map((row) => [row.id, row] as const),
    ),
  );
  const inputs: InputBatch[][] = raw.map((_, input) =>
    partialLinks
      .filter((link) => link.partition === input)
      .map((link, index) => ({
        id: link.id,
        input,
        index,
        readyAt: link.end,
        rows: link.rows.map((row) => ({
          id: row.id,
          key: row.key,
          batchId: link.id,
        })),
      })),
  );
  const inputEnds = raw.map(
    (_, p) =>
      Math.max(
        partial.events.find((e) => e.kind === "end" && e.partition === p)!.at,
        ...partialLinks.filter((l) => l.partition === p).map((l) => l.end),
      ) + TRANSFER_TIME,
  );
  const exchange = new RepartitionMachine(
    inputs,
    "hash",
    3,
    config.rowsPerBatch,
    inputEnds,
    preserveOrder,
  );
  exchange.start();
  exchange.advanceTo(Infinity);
  if (exchange.status !== "complete")
    throw new Error("Connected repartition failed");
  const repartition: RepartitionRun = {
    mode: "hash",
    events: exchange.events,
    duration: exchange.events.at(-1)?.at ?? 0,
    outputCount: 3,
    preserveOrder,
  };
  const finalLinks = transfers(
    exchange.events
      .filter((e) => e.kind === "output")
      .map((e) => ({
        id: e.batchId!,
        at: e.at,
        partition: e.output!,
        rows: e.rows!.map((row) => {
          const state = states.get(row.id);
          if (!state)
            throw new Error("Repartition emitted an unknown aggregate state");
          return state;
        }),
      })),
    3,
    PIPELINE_ROUTING_TIME,
  );
  const batches: AggregateBatch[][] = Array.from(
    { length: 3 },
    (_, partition) =>
      finalLinks
        .filter((l) => l.partition === partition)
        .map((l) => ({
          id: l.id,
          partition,
          at: l.end,
          rows: l.rows,
        })),
  );
  const endAt = batches.map(
    (part, p) =>
      Math.max(
        exchange.events.find((e) => e.kind === "output-end" && e.output === p)!
          .at,
        part.at(-1)?.at ?? 0,
      ) + TRANSFER_TIME,
  );
  const final = finish(
    new AggregateMachine(
      { ...partialConfig, mode: "final", partitions: 3, pressure: false },
      preserveOrder ? "sorted" : "unordered",
      { batches, endAt },
    ),
  );
  const resultLinks = aggregateTransfers(final);
  return {
    config: { ...config, scenario, pressure: partialConfig.pressure },
    partial,
    repartition,
    final,
    partialLinks,
    finalLinks,
    resultLinks,
    duration: Math.max(final.duration, ...resultLinks.map((l) => l.end)),
    totalRows: raw.flat().length,
  };
}
