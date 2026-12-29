/**
 * Visual building blocks for `ProjectionColumnFlow`: column vector cards,
 * Bezier dependency links with moving value particles, expression slots, and
 * input column slots.
 */
import { COLORS } from "../../presentation/colors.ts";
import { MOTION } from "../../presentation/motion.ts";
import {
  projectionColumnLabel,
  projectionExpressionInputs,
  projectionValueLabel,
} from "../lessons/projection/projectionDisplay.ts";
import type { ColumnFlowExpression } from "../lessons/projection/projectionDisplay.ts";

export const PROJECTION_LAYOUT = {
  sourceOffset: 245,
  expressionOffset: 168,
  outputOffset: 54,
  expressionHeight: 34,
  vectorHeaderHeight: 22,
  vectorRowStep: 15,
  vectorRowHeight: 14,
  vectorFooterHeight: 9,
  maxOutputWidth: 142,
  maxInputWidth: 112,
  columnGap: 8,
  captionOffsetFromBottom: 9,
} as const;

export type ColumnSlot = { column: string; x: number; width: number };

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const mix = (a: number, b: number, progress: number) => a + (b - a) * progress;
const cubic = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const u = 1 - t;
  return (
    u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
  );
};

/** Renders one animated Arrow column vector with its header and cell rows. */
export const ColumnVector = ({
  column,
  values,
  cx,
  y,
  columnWidth,
  vectorHeight,
  color,
  opacity,
}: {
  column: string;
  values: unknown[];
  cx: number;
  y: number;
  columnWidth: number;
  vectorHeight: number;
  color: string;
  opacity: number;
}) => (
  <g transform={`translate(${cx - columnWidth / 2} ${y})`} opacity={opacity}>
    <rect
      width={columnWidth}
      height={vectorHeight}
      rx="5"
      data-surface="activity"
      fill={COLORS.activitySurface}
      stroke={color}
    />
    <text
      x={columnWidth / 2}
      y="14"
      textAnchor="middle"
      className="projection-inline-column"
    >
      {projectionColumnLabel(column)}
    </text>
    {values.map((value, index) => (
      <g key={index}>
        <rect
          x="3"
          y={20 + index * PROJECTION_LAYOUT.vectorRowStep}
          width={columnWidth - 6}
          height={PROJECTION_LAYOUT.vectorRowHeight}
          rx="2"
          fill={color}
          fillOpacity=".13"
        />
        <text
          x={columnWidth / 2}
          y={31 + index * PROJECTION_LAYOUT.vectorRowStep}
          textAnchor="middle"
          data-vector-value="true"
          className="projection-inline-value"
        >
          {projectionValueLabel(value)}
        </text>
      </g>
    ))}
  </g>
);

/** Draws input-to-expression Bezier links, active value particles, and expression-to-output arrows. */
export const ExpressionLinks = ({
  expression,
  index,
  left,
  columns,
  outputSlot,
  source,
  sourceY,
  expressionY,
  outputY,
  vectorHeight,
  active,
  phase,
  color,
  marker,
}: {
  expression: ColumnFlowExpression;
  index: number;
  left: number;
  columns: readonly ColumnSlot[];
  outputSlot: ColumnSlot;
  source: readonly Record<string, unknown>[];
  sourceY: number;
  expressionY: number;
  outputY: number;
  vectorHeight: number;
  active: boolean;
  phase: number;
  color: string;
  marker: string;
}) => {
  const target = left + outputSlot.x;
  const start =
    MOTION.projection.entryFraction +
    index * MOTION.projection.expressionFraction;
  const progress = clamp(
    (phase - start) / MOTION.projection.expressionFraction,
  );
  const computing =
    active &&
    phase >= start &&
    phase < start + MOTION.projection.expressionFraction;

  return (
    <g>
      {projectionExpressionInputs(expression).map(
        (input, inputIndex, dependencies) => {
          const sourceColumn = columns.find(
            (column) => column.column === input,
          );
          if (!sourceColumn)
            throw new Error(`Projection flow: input ${input} is missing`);
          const sx = left + sourceColumn.x;
          const port =
            target +
            ((inputIndex + 0.5) / dependencies.length - 0.5) *
              (outputSlot.width - PROJECTION_LAYOUT.columnGap);
          const sy = sourceY;
          const ey = expressionY + PROJECTION_LAYOUT.expressionHeight;
          const midY = (sy + ey) / 2;
          const values = source.map((row) => row[input]);
          const text = values.map(projectionValueLabel).join("·");
          const pillWidth = Math.max(26, text.length * 4.5 + 8);
          return (
            <g key={input}>
              <path
                d={`M${sx} ${sy} C${sx} ${midY} ${port} ${midY} ${port} ${ey}`}
                fill="none"
                stroke={computing ? color : COLORS.edge}
                strokeWidth={computing ? 2 : 1.2}
                markerEnd={`url(#${marker})`}
                data-projection-link="true"
                data-source={input}
                data-target={expression.output}
              />
              {computing && (
                <g
                  transform={`translate(${cubic(sx, sx, port, port, progress)} ${cubic(sy, midY, midY, ey, progress)})`}
                  data-column-particle={input}
                >
                  <rect
                    x={-pillWidth / 2}
                    y="-8"
                    width={pillWidth}
                    height="16"
                    rx="4"
                    fill={color}
                  />
                  <text
                    y="3"
                    textAnchor="middle"
                    fontSize="8"
                    fill={COLORS.onData}
                  >
                    {text}
                  </text>
                </g>
              )}
            </g>
          );
        },
      )}
      <path
        d={`M${target} ${expressionY} V${outputY + vectorHeight}`}
        fill="none"
        stroke={COLORS.edge}
        strokeWidth="1.2"
        markerEnd={`url(#${marker})`}
      />
    </g>
  );
};

/** Renders one `Reused` / `Computed` expression card and its target output column slot. */
export const ExpressionSlot = ({
  expression,
  index,
  left,
  column,
  expressionY,
  outputY,
  vectorHeight,
  active,
  phase,
  fade,
  batch,
  color,
}: {
  expression: ColumnFlowExpression;
  index: number;
  left: number;
  column: ColumnSlot;
  expressionY: number;
  outputY: number;
  vectorHeight: number;
  active: boolean;
  phase: number;
  fade: number;
  batch?: { id: string; rows: readonly { cells: Record<string, unknown> }[] };
  color: string;
}) => {
  const cx = left + column.x;
  const columnWidth = Math.min(
    PROJECTION_LAYOUT.maxOutputWidth,
    column.width - PROJECTION_LAYOUT.columnGap,
  );
  const computed = expression.kind !== "column";
  const computing =
    active &&
    phase >=
      MOTION.projection.entryFraction +
        index * MOTION.projection.expressionFraction &&
    phase <
      MOTION.projection.entryFraction +
        (index + 1) * MOTION.projection.expressionFraction;
  const result = active
    ? clamp(
        (phase -
          (MOTION.projection.entryFraction +
            (index + 1) * MOTION.projection.expressionFraction)) /
          MOTION.projection.resultFraction,
      )
    : 0;

  return (
    <g>
      <g data-inline-expression={expression.output} data-active={computing}>
        <rect
          x={cx - columnWidth / 2}
          y={expressionY}
          width={columnWidth}
          height={PROJECTION_LAYOUT.expressionHeight}
          rx="6"
          fill={
            computing
              ? computed
                ? COLORS.computedSurface
                : COLORS.successSurface
              : COLORS.activitySurface
          }
          stroke={
            computing
              ? computed
                ? COLORS.computedBorder
                : COLORS.successBorder
              : COLORS.border
          }
          strokeWidth={computing ? 2 : 1}
        />
        <text
          x={cx}
          y={expressionY + 13}
          textAnchor="middle"
          className="projection-inline-expression"
        >
          {projectionColumnLabel(expression.output)}
        </text>
        <text
          x={cx}
          y={expressionY + 26}
          textAnchor="middle"
          className="projection-inline-kind"
        >
          {computed ? "Computed" : "Reused"}
        </text>
      </g>
      <g data-inline-output={expression.output}>
        <rect
          x={cx - columnWidth / 2}
          y={outputY}
          width={columnWidth}
          height={vectorHeight}
          rx="5"
          data-surface="activity"
          fill={COLORS.activitySurface}
          stroke={COLORS.border}
          strokeDasharray="3 3"
        />
        <text
          x={cx}
          y={outputY + 14}
          textAnchor="middle"
          className="projection-inline-column"
        >
          {projectionColumnLabel(expression.output)}
        </text>
        {batch && result > 0 && (
          <ColumnVector
            column={expression.output}
            values={batch.rows.map((row) => row.cells[expression.output])}
            cx={cx}
            y={mix(expressionY, outputY, result)}
            columnWidth={columnWidth}
            vectorHeight={vectorHeight}
            color={color}
            opacity={fade}
          />
        )}
      </g>
    </g>
  );
};

/** Renders one input column slot and its sliding input vector when active. */
export const InputColumnSlot = ({
  column,
  left,
  source,
  sourceY,
  bottom,
  vectorHeight,
  active,
  entry,
  fade,
  color,
}: {
  column: ColumnSlot;
  left: number;
  source: readonly Record<string, unknown>[];
  sourceY: number;
  bottom: number;
  vectorHeight: number;
  active: boolean;
  entry: number;
  fade: number;
  color: string;
}) => {
  const cx = left + column.x;
  const columnWidth = Math.min(
    PROJECTION_LAYOUT.maxInputWidth,
    column.width - PROJECTION_LAYOUT.columnGap,
  );
  return (
    <g data-inline-input={column.column}>
      <rect
        x={cx - columnWidth / 2}
        y={sourceY}
        width={columnWidth}
        height={vectorHeight}
        rx="5"
        data-surface="activity"
        fill={COLORS.activitySurface}
        stroke={COLORS.border}
        strokeDasharray="3 3"
      />
      <text
        x={cx}
        y={sourceY + 14}
        textAnchor="middle"
        className="projection-inline-column"
      >
        {column.column}
      </text>
      {active && (
        <ColumnVector
          column={column.column}
          values={source.map((row) => row[column.column])}
          cx={cx}
          y={mix(bottom, sourceY, entry)}
          columnWidth={columnWidth}
          vectorHeight={vectorHeight}
          color={color}
          opacity={fade}
        />
      )}
    </g>
  );
};
