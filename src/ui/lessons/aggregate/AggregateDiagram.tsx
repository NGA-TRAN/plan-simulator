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
import {
  aggregateKeyColor,
  aggregatePartitionLabel,
  aggregateRowLabel,
  aggregateFlights,
  aggregateInputQueue,
  stateLabel,
  AGGREGATE_ROW_STEP,
  AGGREGATE_OUTPUT_TRAVEL,
  AGGREGATE_OUTPUT_FLIGHT,
} from "./aggregatePresentation.ts";

const OPERATOR_TOP = 160;
const OPERATOR_BOTTOM = 460;
const INPUT_BOTTOM = OPERATOR_BOTTOM + 310;
const INPUT_TOP = OPERATOR_BOTTOM + 20;
const OUTPUT_HEIGHT = 80;

const Batch = ({
  rows,
  x,
  y,
  width,
  onSelect,
}: {
  rows: AggregateRow[];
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
          text:
            row.kind === "state"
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

export const AggregateDiagram = ({
  run,
  time,
  onSelect,
}: {
  run: AggregateRun;
  time: number;
  onSelect: (rows: AggregateRow[]) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const snapshot = aggregateSnapshot(run, time);
  const svgWidth = Math.max(360, run.config.partitions * 156 + 24);
  const laneWidth = (svgWidth - 24) / run.config.partitions;
  const x = (p: number) => 12 + laneWidth * (p + 0.5);
  const width = Math.min(112, laneWidth - 20);
  const flights = aggregateFlights(run);
  return (
    <svg
      className="aggregate-diagram"
      data-partitions={run.config.partitions}
      style={{ "--aggregate-flow-width": `${svgWidth}px` } as CSSProperties}
      viewBox={`0 0 ${svgWidth} ${INPUT_BOTTOM + 45}`}
      role="group"
      aria-label={`${run.order} aggregation flow`}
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
            y={OPERATOR_BOTTOM}
            width={svgWidth - 24}
            height={INPUT_BOTTOM - OPERATOR_BOTTOM}
          />
        </clipPath>
      </defs>
      <text x="12" y="24" className="diagram-label">
        {run.config.mode === "partial" ? "PARTIAL STATES OUT" : "RESULTS OUT"}
      </text>
      <text x={svgWidth - 12} y="24" textAnchor="end" className="diagram-label">
        {snapshot.outputs.flat().length} rows
      </text>
      {run.inputs.map((batches, p) => {
        const queue = aggregateInputQueue(
          batches,
          time,
          run.config.rowsPerBatch,
          AGGREGATE_ROW_STEP,
          INPUT_TOP - OPERATOR_BOTTOM,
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
            <g clipPath={`url(#${clip}-out)`}>
              {flights
                .filter(
                  (f) =>
                    f.event.partition === p && f.start <= time && time < f.end,
                )
                .map((f) => (
                  <g key={f.event.batchId} data-output-batch={f.event.batchId}>
                    <Batch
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
                    rows={batch.rows}
                    x={x(p)}
                    y={INPUT_TOP + offset}
                    width={width}
                    onSelect={onSelect}
                  />
                </g>
              ))}
            </g>
            <text
              x={x(p)}
              y={INPUT_BOTTOM + 21}
              textAnchor="middle"
              className="partition-label"
            >
              {aggregatePartitionLabel(run.config, p)}
            </text>
          </g>
        );
      })}
      <rect
        x="12"
        y={OPERATOR_TOP}
        width={svgWidth - 24}
        height={OPERATOR_BOTTOM - OPERATOR_TOP}
        rx="12"
        data-surface="operator"
        fill={COLORS.operatorSurface}
        stroke={COLORS.operatorBorder}
        data-testid="aggregate-operator"
      />
      <text
        x={svgWidth / 2}
        y={OPERATOR_TOP + 26}
        textAnchor="middle"
        className="operator-title"
      >
        AggregateExec
      </text>
      <text
        x={svgWidth / 2}
        y={OPERATOR_TOP + 45}
        textAnchor="middle"
        className="repartition-mode-badge"
      >
        {aggregateModeName(run.config)} · {run.config.fn}(value)
      </text>
      {snapshot.groups.map((groups, p) => (
        <AggregateStateFlow
          key={p}
          run={run}
          time={time}
          partition={p}
          groups={groups}
          pendingPressure={snapshot.pendingPressure[p]}
          x={x(p)}
          width={laneWidth - 12}
          top={OPERATOR_TOP + 62}
          bottom={OPERATOR_BOTTOM}
          colorForKey={aggregateKeyColor}
          onSelect={onSelect}
        />
      ))}
      <text x="12" y={INPUT_BOTTOM + 44} className="diagram-label">
        {run.config.mode === "final" ? "PARTIAL STATES IN" : "RAW ROWS IN"}
      </text>
      <text
        x={svgWidth - 12}
        y={INPUT_BOTTOM + 44}
        textAnchor="end"
        className="diagram-label"
      >
        {run.config.partitions}{" "}
        {run.config.partitions === 1 ? "partition" : "partitions"}
      </text>
    </svg>
  );
};
