import { RowBatch } from "../../common/DataBatch.tsx";
import { COLORS } from "../../../presentation/colors.ts";
import { useId } from "react";
import { AggregateStateFlow } from "../../common/AggregateStateFlow.tsx";
import type { CSSProperties } from "react";
import {
  aggregateModeName,
  aggregateSnapshot,
} from "../../../core/aggregate.ts";
import type { AggregateRow, AggregateRun } from "../../../core/aggregate.ts";
import { RIDE_GROUP_KEYS } from "../../../core/stationExamples.ts";
import {
  aggregateExpression,
  aggregateKeyColor,
  aggregateOrderName,
  aggregatePartitionLabel,
  aggregateRowLabel,
  aggregateFlights,
  aggregateInputQueue,
  RIDE_KEY,
  rideCells,
  stateLabel,
  AGGREGATE_ROW_STEP,
  AGGREGATE_OUTPUT_TRAVEL,
  AGGREGATE_OUTPUT_FLIGHT,
} from "./aggregatePresentation.ts";

const OPERATOR_TOP = 160;
const OUTPUT_HEIGHT = 80;

/** Fixed column positions keep the headers aligned as a RecordBatch travels. */
const rideColumns = (width: number, cells: readonly string[]) => {
  const centers = cells.length === 2 ? [0.25, 0.75] : [0.2, 0.56, 0.86];
  return cells.map((cell, i) => (
    <tspan key={i} x={width * centers[i]}>
      {cell}
    </tspan>
  ));
};

const Batch = ({
  rows,
  stations,
  x,
  y,
  width,
  onSelect,
}: {
  rows: AggregateRow[];
  stations: boolean;
  x: number;
  y: number;
  width: number;
  onSelect: (rows: AggregateRow[]) => void;
}) => {
  return (
    <RowBatch
      rows={rows.map((row) => {
        const color = aggregateKeyColor(row.key);
        return {
          id: row.id,
          key: row.key,
          text: stations
            ? rideColumns(
                width,
                row.kind === "value"
                  ? [...rideCells(row.key), String(row.value)]
                  : rideCells(row.key),
              )
            : row.kind === "state"
              ? `${row.key} · ${stateLabel(row)}`
              : aggregateRowLabel(row),
          note:
            row.kind === "state"
              ? row.fn === "AVG"
                ? `count ${row.count}`
                : `${row.fn.toLowerCase()} state`
              : undefined,
          color: color.fill,
          textColor: color.text,
        };
      })}
      x={x}
      y={y}
      width={width}
      label={`Inspect batch: ${rows.map(aggregateRowLabel).join("; ")}`}
      className="aggregate-batch"
      onInspect={() => onSelect(rows)}
    />
  );
};

export const AggregateOperator = ({
  x,
  top,
  width,
  bottom,
  mode,
  keys,
  expression,
}: {
  x: number;
  top: number;
  width: number;
  bottom: number;
  mode: string;
  keys: string;
  expression: string;
}) => {
  const center = x + width / 2;
  return (
    <>
      <rect
        x={x}
        y={top}
        width={width}
        height={bottom - top}
        rx="12"
        data-surface="operator"
        fill={COLORS.operatorSurface}
        stroke={COLORS.operatorBorder}
        data-testid="aggregate-operator"
      />
      <text
        x={center}
        y={top + 26}
        textAnchor="middle"
        className="operator-title"
      >
        AggregateExec
      </text>
      <text
        x={center}
        y={top + 45}
        textAnchor="middle"
        className="repartition-mode-badge"
      >
        Mode: {mode}
      </text>
      <g textAnchor="middle" fontSize="13" fontWeight="650" fill={COLORS.ink}>
        <text x={center} y={top + 64}>
          GROUP BY {keys}
        </text>
        <text x={center} y={top + 81}>
          {expression}
        </text>
      </g>
    </>
  );
};

export const AggregateDiagram = ({
  run,
  stations,
  time,
  onSelect,
}: {
  run: AggregateRun;
  stations: boolean;
  time: number;
  onSelect: (rows: AggregateRow[]) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const snapshot = aggregateSnapshot(run, time);
  const svgWidth = Math.max(
    stations ? 280 : 360,
    run.config.partitions * 156 + 24,
  );
  const stateTop = OPERATOR_TOP + 96;
  // The unordered station fixture keeps seven full keys open until EOF.
  const operatorBottom = stateTop + (stations ? 288 : 238);
  const inputClipTop = operatorBottom + (stations ? 25 : 0);
  const inputBottom = inputClipTop + 310;
  const gap = stations ? 10 : 20;
  const inputTop = inputClipTop + gap;
  const laneWidth = (svgWidth - 24) / run.config.partitions;
  const x = (p: number) => 12 + laneWidth * (p + 0.5);
  const width = Math.min(stations ? 150 : 112, laneWidth - 20);
  const flights = aggregateFlights(run);
  const batchesOut = flights.filter((f) => f.event.at <= time).length;
  const rowsOut = snapshot.outputs.flat().length;
  return (
    <svg
      className="aggregate-diagram"
      data-partitions={run.config.partitions}
      style={{ "--aggregate-flow-width": `${svgWidth}px` } as CSSProperties}
      viewBox={`0 0 ${svgWidth} ${inputBottom + 45}`}
      role="group"
      aria-label={`${aggregateOrderName(run)} aggregation flow`}
    >
      <defs>
        <clipPath id={`${clip}-out`}>
          <rect
            x="12"
            y={OPERATOR_TOP - OUTPUT_HEIGHT}
            width={svgWidth - 24}
            height={OUTPUT_HEIGHT}
          />
        </clipPath>
        <clipPath id={`${clip}-in`}>
          <rect
            x="12"
            y={inputClipTop}
            width={svgWidth - 24}
            height={inputBottom - inputClipTop}
          />
        </clipPath>
      </defs>
      <text x="12" y="24" className="diagram-label">
        {run.config.mode === "partial" ? "PARTIAL STATES OUT" : "RESULTS OUT"}
      </text>
      <text x={svgWidth - 12} y="24" textAnchor="end" className="diagram-label">
        {stations &&
          `${batchesOut} ${batchesOut === 1 ? "batch" : "batches"} · `}
        {rowsOut} {rowsOut === 1 ? "row" : "rows"}
      </text>
      {run.inputs.map((batches, p) => {
        const queue = aggregateInputQueue(
          batches,
          time,
          Math.max(...batches.map((b) => b.rows.length)),
          AGGREGATE_ROW_STEP,
          gap,
          stations ? 4 : 3,
        );
        return (
          <g key={p} data-aggregate-partition={p}>
            <rect
              x={x(p) - width / 2 - 5}
              y="40"
              width={width + 10}
              height={OPERATOR_TOP - 48}
              rx="9"
              fill={COLORS.lane}
            />
            <text
              x={x(p)}
              y="58"
              textAnchor="middle"
              className="partition-label"
            >
              P{p} · {snapshot.outputs[p].length} emitted
            </text>
            {stations && (
              <g
                transform={`translate(${x(p) - width / 2} 0)`}
                textAnchor="middle"
                fontWeight="600"
                fontSize="10"
                fill={COLORS.ink}
              >
                <text data-output-columns="" y="74">
                  {rideColumns(width, [...RIDE_GROUP_KEYS, "count"])}
                </text>
                <text data-input-columns="" y={operatorBottom + 18}>
                  {rideColumns(width, RIDE_GROUP_KEYS)}
                </text>
              </g>
            )}
            <g clipPath={`url(#${clip}-out)`}>
              {flights
                .filter(
                  (f) =>
                    f.event.partition === p && f.start <= time && time < f.end,
                )
                .map((f) => (
                  <g key={f.event.batchId} data-output-batch={f.event.batchId}>
                    <Batch
                      stations={stations}
                      rows={f.event.rows!}
                      x={x(p)}
                      y={
                        OPERATOR_TOP -
                        ((time - f.start) / AGGREGATE_OUTPUT_FLIGHT) *
                          AGGREGATE_OUTPUT_TRAVEL
                      }
                      width={width}
                      onSelect={onSelect}
                    />
                  </g>
                ))}
            </g>
            <g clipPath={`url(#${clip}-in)`}>
              {queue.map(({ batch, offset }) => (
                <g key={batch.id} data-input-batch={batch.id}>
                  <Batch
                    stations={stations}
                    rows={batch.rows}
                    x={x(p)}
                    y={inputTop + offset}
                    width={width}
                    onSelect={onSelect}
                  />
                </g>
              ))}
            </g>
            <text
              x={x(p)}
              y={inputBottom + 21}
              textAnchor="middle"
              className="partition-label"
            >
              {aggregatePartitionLabel(run.config, p, stations)}
            </text>
          </g>
        );
      })}
      <AggregateOperator
        x={12}
        top={OPERATOR_TOP}
        width={svgWidth - 24}
        bottom={operatorBottom}
        mode={aggregateModeName(run.config)}
        keys={stations ? RIDE_KEY : "key"}
        expression={aggregateExpression(run.config, stations)}
      />
      {snapshot.groups.map((groups, p) => (
        <AggregateStateFlow
          key={p}
          run={run}
          stations={stations}
          time={time}
          partition={p}
          groups={groups}
          pendingPressure={snapshot.pendingPressure[p]}
          x={x(p)}
          width={laneWidth - 12}
          top={stateTop}
          bottom={operatorBottom}
          colorForKey={aggregateKeyColor}
          onSelect={onSelect}
        />
      ))}
      <text x="12" y={inputBottom + 44} className="diagram-label">
        {run.config.mode === "final" ? "PARTIAL STATES IN" : "RAW ROWS IN"}
      </text>
      <text
        x={svgWidth - 12}
        y={inputBottom + 44}
        textAnchor="end"
        className="diagram-label"
      >
        {run.config.partitions}{" "}
        {run.config.partitions === 1 ? "partition" : "partitions"}
      </text>
    </svg>
  );
};
