import { MOTION } from "../../../presentation/motion.ts";
import { shadedDataAppearance } from "../../../presentation/colors.ts";
import type {
  AggregateConfig,
  AggregateGroup,
  AggregateOrder,
  AggregateRow,
  AggregateRun,
  AggregateBatch,
} from "../../../core/aggregate.ts";

export const AGGREGATE_ROW_STEP = 22;
export const AGGREGATE_OUTPUT_TRAVEL = 160;
export const AGGREGATE_OUTPUT_FLIGHT = MOTION.aggregate.output;
const AGGREGATE_INPUT_PAUSE = MOTION.aggregate.inputPause;
/** Briefly hold the next batch after its predecessor enters, then advance.
 * The first batch starts immediately; arrivals retain their semantic times.
 * A shared stride keeps positions continuous across batch boundaries.
 */
export function aggregateInputQueue(
  batches: AggregateBatch[],
  time: number,
  rowsPerBatch: number,
  rowStep: number,
  gap: number,
) {
  const first = batches.findIndex((batch) => batch.at > time);
  if (first < 0) return [];
  const previous = first === 0 ? 0 : batches[first - 1].at;
  const interval = batches[first].at - previous;
  const pause = first === 0 ? 0 : Math.min(AGGREGATE_INPUT_PAUSE, interval / 2);
  const progress = Math.max(
    0,
    Math.min(1, (time - previous - pause) / (interval - pause)),
  );
  const stride = rowsPerBatch * rowStep + gap;
  return batches.slice(first, first + 3).map((batch, index) => ({
    batch,
    offset: (index - progress) * stride,
  }));
}
export const aggregateOrderName = (order: AggregateOrder) =>
  ({
    unordered: "Unordered input",
    sorted: "Sorted by key",
    clustered: "Clustered by key",
  })[order];
export function aggregateKeyColor(key: string) {
  const index = key.charCodeAt(0) - 65;
  const shade = index % 3;
  const appearance = shadedDataAppearance(
    Math.floor(index / 3),
    [80, 53, 32][shade],
    55,
  );
  return { fill: appearance.color, text: appearance.labelColor };
}
export function aggregatePartitionLabel(config: AggregateConfig, p: number) {
  return config.mode === "partial"
    ? `P${p} · A–C shared`
    : `P${p} · ${String.fromCharCode(65 + p * 3)}–${String.fromCharCode(67 + p * 3)}`;
}
export const numberLabel = (value: number) =>
  Number.isInteger(value) ? String(value) : Number(value.toFixed(3)).toString();
export function stateLabel(
  row: Extract<AggregateRow, { kind: "state" }>,
  space = " ",
) {
  switch (row.fn) {
    case "COUNT":
      return `n${space}${row.count}`;
    case "MAX":
      return `max${space}${numberLabel(row.max)}`;
    case "SUM":
    case "AVG":
      return `Σ${space}${numberLabel(row.sum)}`;
  }
}
export function groupLabel(
  group: AggregateGroup,
  fn: AggregateConfig["fn"],
  verbose = false,
) {
  if (fn === "MAX") return `max ${numberLabel(group.max!)}`;
  if (fn === "COUNT") return `${verbose ? "count" : "n"} ${group.count}`;
  const sum = verbose ? `sum ${group.sum}` : `Σ ${numberLabel(group.sum)}`;
  return fn === "AVG"
    ? `${sum}${verbose ? ", count" : " · n"} ${group.count}`
    : sum;
}
export function aggregateRowLabel(row: AggregateRow) {
  return row.kind === "state"
    ? `${row.key} · ${stateLabel(row)}${row.fn === "AVG" ? ` · n ${row.count}` : ""}`
    : `${row.key} · ${numberLabel(row.value)}`;
}
export function aggregateFlights(run: AggregateRun) {
  const available = Array(run.config.partitions).fill(0) as number[];
  return run.events
    .filter((e) => e.kind === "output")
    .map((event) => {
      const start = Math.max(event.at, available[event.partition]);
      available[event.partition] =
        start +
        ((event.rows!.length * AGGREGATE_ROW_STEP + 14) /
          AGGREGATE_OUTPUT_TRAVEL) *
          AGGREGATE_OUTPUT_FLIGHT;
      return { event, start, end: start + AGGREGATE_OUTPUT_FLIGHT };
    });
}
