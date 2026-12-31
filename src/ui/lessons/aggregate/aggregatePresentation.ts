import { MOTION } from "../../../presentation/motion.ts";
import { shadedDataAppearance } from "../../../presentation/colors.ts";
import { RIDE_GROUP_KEYS, stationHour } from "../../../core/stationExamples.ts";
import type {
  AggregateConfig,
  AggregateEvent,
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
  visibleBatches = 3,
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
  return batches.slice(first, first + visibleBatches).map((batch, index) => ({
    batch,
    offset: (index - progress) * stride,
  }));
}
export const aggregateView = (
  run: AggregateRun,
): AggregateOrder | "partially-clustered" =>
  run.config.groupClusteringMode ? "partially-clustered" : run.order;
export function aggregateOutputReason(
  run: AggregateRun,
  reason: AggregateEvent["reason"],
) {
  if (reason === "boundary")
    return run.config.groupClusteringMode ? "station change" : "key change";
  if (reason === "pressure") return "pressure";
  return reason === "eof" ? "input ended" : "";
}
export const RIDE_KEY = `(${RIDE_GROUP_KEYS.join(", ")})`;
export const aggregateExpression = (
  config: AggregateConfig,
  stations: boolean,
) => (stations ? "COUNT(*)" : `${config.fn}(value)`);

export const aggregateOrderName = (run: AggregateRun) =>
  ({
    unordered: "Unordered Input",
    sorted: "Sorted Input",
    clustered: "Fully Clustered Input",
    "partially-clustered": "Partially Clustered Input",
  })[aggregateView(run)];

export function rideCells(key: string) {
  const [station, hour] = stationHour(key);
  return [String(station), `${String(hour).padStart(2, "0")}:00`];
}
export function aggregateKeyLabel(key: string) {
  return key.startsWith("[") ? `(${rideCells(key).join(", ")})` : key;
}
export function aggregateKeyColor(key: string) {
  const tuple = key.startsWith("[") ? stationHour(key) : undefined;
  const index = tuple ? tuple[0] - 1 : key.charCodeAt(0) - 65;
  const lightness = tuple
    ? 85 - (index % 3) * 20 - (tuple[1] - 8) * 5
    : [80, 53, 32][index % 3];
  const appearance = shadedDataAppearance(Math.floor(index / 3), lightness, 55);
  return { fill: appearance.color, text: appearance.labelColor };
}
export function aggregatePartitionLabel(
  config: AggregateConfig,
  p: number,
  stations: boolean,
) {
  if (stations) return `P${p} · stationID ${3 * p + 1}–${3 * p + 3}`;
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
  const key = aggregateKeyLabel(row.key);
  if (row.kind === "raw" && row.clusterKey !== undefined) return key;
  return row.kind === "state"
    ? `${key} · ${stateLabel(row)}${row.fn === "AVG" ? ` · n ${row.count}` : ""}`
    : `${key} · ${numberLabel(row.value)}`;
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
