/**
 * Animated interior for `ProjectionExec`.
 * Composes input column slots, Bezier expression links,
 * `Reused` / `Computed` cards, and output column vectors from
 * `ProjectionColumnParts`.
 */
import { MOTION } from "../../presentation/motion.ts";
import { projectionColumns } from "../lessons/projection/projectionDisplay.ts";
import type { ColumnFlowExpression } from "../lessons/projection/projectionDisplay.ts";
import {
  ExpressionLinks,
  ExpressionSlot,
  InputColumnSlot,
  PROJECTION_LAYOUT,
} from "./ProjectionColumnParts.tsx";

const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** Column paths are an illustration of one poll, driven only by the main playhead. */
export const ProjectionColumnFlow = ({
  expressions,
  inputColumns,
  x,
  width,
  top,
  bottom,
  color,
  marker,
  partition,
  returned,
  batch,
  inputs,
  phase,
  expressionFraction = MOTION.projection.expressionFraction,
  rowCount,
}: {
  expressions: readonly ColumnFlowExpression[];
  inputColumns: string[];
  x: number;
  width: number;
  top: number;
  bottom: number;
  color: string;
  marker: string;
  partition: number;
  returned: number;
  batch?: { id: string; rows: readonly { cells: Record<string, unknown> }[] };
  inputs: readonly Record<string, unknown>[];
  phase: number;
  expressionFraction?: number;
  rowCount: number;
}) => {
  const active = !!batch;
  const left = x - width / 2;
  const sourceY = top + PROJECTION_LAYOUT.sourceOffset;
  const expressionY = top + PROJECTION_LAYOUT.expressionOffset;
  const outputY = top + PROJECTION_LAYOUT.outputOffset;
  const columns = projectionColumns(inputColumns, width);
  const outputs = projectionColumns(
    expressions.map((expression) => expression.output),
    width,
  );
  const vectorHeight =
    PROJECTION_LAYOUT.vectorHeaderHeight +
    rowCount * PROJECTION_LAYOUT.vectorRowStep +
    PROJECTION_LAYOUT.vectorFooterHeight;
  const fade = active
    ? 1 -
      clamp(
        (phase - MOTION.projection.fadeStart) /
          (1 - MOTION.projection.fadeStart),
      )
    : 0;
  const entry = clamp(phase / MOTION.projection.entryFraction);

  return (
    <g data-testid="projection-inline" data-batch={batch?.id ?? ""}>
      {expressions.map((expression, index) => (
        <ExpressionLinks
          key={expression.output}
          expression={expression}
          index={index}
          expressionFraction={expressionFraction}
          left={left}
          columns={columns}
          outputSlot={outputs[index]}
          source={inputs}
          sourceY={sourceY}
          expressionY={expressionY}
          outputY={outputY}
          vectorHeight={vectorHeight}
          active={active}
          phase={phase}
          color={color}
          marker={marker}
        />
      ))}
      {expressions.map((expression, index) => (
        <ExpressionSlot
          key={expression.output}
          expression={expression}
          index={index}
          expressionFraction={expressionFraction}
          left={left}
          column={outputs[index]}
          expressionY={expressionY}
          outputY={outputY}
          vectorHeight={vectorHeight}
          active={active}
          phase={phase}
          fade={fade}
          batch={batch}
          color={color}
        />
      ))}
      {columns.map((column) => (
        <InputColumnSlot
          key={column.column}
          column={column}
          left={left}
          source={inputs}
          sourceY={sourceY}
          bottom={bottom}
          vectorHeight={vectorHeight}
          active={active}
          entry={entry}
          fade={fade}
          color={color}
        />
      ))}
      <text
        x={x}
        y={bottom - PROJECTION_LAYOUT.captionOffsetFromBottom}
        textAnchor="middle"
        className="projection-inline-caption"
      >
        {batch
          ? `${batch.id} · flow illustration`
          : `P${partition} · ${returned} batches projected`}
      </text>
    </g>
  );
};
