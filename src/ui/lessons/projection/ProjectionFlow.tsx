import { DataBatch } from "../../common/DataBatch.tsx";
import { dataInk, COLORS } from "../../../presentation/colors.ts";
import { MOTION } from "../../../presentation/motion.ts";
import {
  batchTableHeight,
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import { useId } from "react";
import type { ReactNode } from "react";
import type {
  ProjectionExpression,
  ProjectionState,
  ProjectionRow,
} from "../../../core/projection.ts";
import type { LessonEvent } from "../../../core/lessonTrace.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { FLOW_COLORS } from "../../common/OperatorFlow.tsx";
import { ProjectionColumnFlow } from "../../common/ProjectionColumnFlow.tsx";
import {
  projectionColumnLabel,
  projectionColumns,
  projectionValueLabel,
} from "./projectionDisplay.ts";

const OPERATOR_TOP = 200;
const OPERATOR_HEIGHT = 350;
const OPERATOR_BOTTOM = OPERATOR_TOP + OPERATOR_HEIGHT;
const INPUT_HEIGHT = 230;
const OUTPUT_TOP = 28;
const DIAGRAM_HEIGHT = OPERATOR_BOTTOM + INPUT_HEIGHT + 42;
const POLL_ILLUSTRATION = MOTION.projection.poll;

/** Motion explains the precomputed events; it does not change the scheduler. */
export const ProjectionFlow = ({
  inputs,
  inputColumns,
  outputColumns,
  example,
  expressions,
  events,
  state,
  time,
  inspect,
}: {
  inputs: ProjectionRow[][];
  inputColumns: string[];
  outputColumns: string[];
  example: "arithmetic" | "date-bin";
  expressions: readonly ProjectionExpression[];
  events: LessonEvent<ProjectionState>[];
  state: ProjectionState;
  time: number;
  inspect: (content: ReactNode) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const isDateBin = example === "date-bin";
  const width = Math.max(
    isDateBin ? 420 : 360,
    inputs.length * (isDateBin ? 360 : 290) + 48,
  );
  const inputLabel = inputColumns.map(projectionColumnLabel).join(", ");
  const outputLabel = outputColumns.map(projectionColumnLabel).join(", ");
  const laneWidth = (width - 48) / inputs.length;
  const x = (p: number) => 24 + laneWidth * (p + 0.5);
  const tokenWidth = Math.min(isDateBin ? 390 : 310, laneWidth - 20);
  const table = (
    kind: "input" | "output",
    rows: Record<string, unknown>[],
    p: number,
    y: number,
    label: string,
    ids: readonly string[],
  ) => {
    const columns = kind === "input" ? inputColumns : outputColumns;
    const layout = projectionColumns(columns, tokenWidth);
    const detail = (
      <>
        <h3>{label}</h3>
        <p>Row identities: {ids.join(", ")}. IDs are inspection labels.</p>
        {kind === "output" && (
          <>
            <h4>Input · {inputLabel}</h4>
            <DataTable
              columns={inputColumns}
              rows={inputs[p].filter((row) => ids.includes(row.id))}
            />
            <h4>Output · {outputLabel}</h4>
          </>
        )}
        <DataTable columns={columns} rows={rows} />
      </>
    );
    return (
      <DataBatch
        x={x(p)}
        y={y}
        width={tokenWidth}
        height={batchTableHeight(rows.length)}
        color={FLOW_COLORS[p]}
        marker={false}
        label={`Inspect ${label}`}
        className="flow-token"
        onInspect={() => inspect(detail)}
      >
        <path d={`M0 25 H${tokenWidth}`} stroke={COLORS.batchBorder} />
        {layout.map((column) => (
          <text
            key={column.column}
            x={column.x}
            y="17"
            textAnchor="middle"
            className="projection-column"
          >
            {projectionColumnLabel(column.column)}
          </text>
        ))}
        {rows.map((row, r) => (
          <g key={ids[r]} data-projection-row={ids[r]}>
            <rect
              x="2"
              y={26 + r * 22}
              width={tokenWidth - 4}
              height="21"
              fill={FLOW_COLORS[p]}
              fillOpacity={r % 2 ? ".12" : ".06"}
            />
            {layout.map((column) => (
              <text
                key={column.column}
                x={column.x}
                y={42 + r * 22}
                textAnchor="middle"
                className="projection-cell"
              >
                {projectionValueLabel(row[column.column])}
              </text>
            ))}
          </g>
        ))}
      </DataBatch>
    );
  };
  return (
    <div className="projection-diagram">
      <div className="operator-flow-scroll">
        <svg
          className="projection-flow"
          data-lanes={inputs.length}
          data-example={example}
          viewBox={`0 0 ${width} ${DIAGRAM_HEIGHT}`}
          role="group"
          aria-label="ProjectionExec flow"
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect
                x="24"
                y={OUTPUT_TOP}
                width={width - 48}
                height={OPERATOR_TOP - OUTPUT_TOP}
              />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect
                x="24"
                y={OPERATOR_BOTTOM}
                width={width - 48}
                height={INPUT_HEIGHT}
              />
            </clipPath>
            <clipPath id={`${clip}-inside`}>
              <rect
                x="24"
                y={OPERATOR_TOP + 48}
                width={width - 48}
                height={OPERATOR_HEIGHT - 48}
              />
            </clipPath>
            <marker
              id={`${clip}-arrow`}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M0 0 L8 4 L0 8" fill={COLORS.edge} />
            </marker>
          </defs>
          <text x="28" y="19" className="diagram-label">
            EMITTED OUTPUT · {outputLabel}
          </text>
          <rect
            x="24"
            y={OPERATOR_TOP}
            width={width - 48}
            height={OPERATOR_HEIGHT}
            rx="12"
            data-surface="operator"
            fill={COLORS.operatorSurface}
            stroke={COLORS.operatorBorder}
            data-testid="flow-operator"
          />
          <rect
            x="24"
            y={OPERATOR_BOTTOM}
            width={width - 48}
            height={INPUT_HEIGHT}
            fill="transparent"
            pointerEvents="none"
            data-testid="projection-input-viewport"
          />
          {inputs.map((_, p) => {
            const laneInputs = events.filter(
              (event) => event.kind === "input" && event.partition === p,
            );
            const laneOutputs = events.filter(
              (event) => event.kind === "output" && event.partition === p,
            );
            const emitted = laneOutputs.filter((event) => event.at <= time);
            const pending = laneInputs.filter((event) => event.at > time);
            const positions = inputPositions(
              laneInputs,
              time,
              OPERATOR_BOTTOM,
            ).filter(
              (item) =>
                item.batch.at > time &&
                item.y < OPERATOR_BOTTOM + INPUT_HEIGHT &&
                item.y + item.height > OPERATOR_BOTTOM,
            );
            const nextIndex = laneOutputs.findIndex((event) => event.at > time);
            const next = laneOutputs[nextIndex];
            const duration = next
              ? Math.min(
                  POLL_ILLUSTRATION,
                  next.at - (laneOutputs[nextIndex - 1]?.at ?? 0),
                )
              : POLL_ILLUSTRATION;
            const phase = next ? (time - (next.at - duration)) / duration : -1;
            const active = !!next && phase >= 0 && phase < 1;
            const batch = active ? next.state.outputs[p].at(-1)! : undefined;
            return (
              <g key={p}>
                {inputs.length > 1 ? (
                  <text
                    x={x(p)}
                    y={OPERATOR_TOP + 42}
                    textAnchor="middle"
                    className="projection-partition-title"
                    fill={dataInk(FLOW_COLORS[p])}
                  >
                    P{p}
                  </text>
                ) : (
                  <>
                    <text
                      x={x(p)}
                      y={OPERATOR_TOP + 24}
                      textAnchor="middle"
                      className="operator-title"
                    >
                      ProjectionExec
                    </text>
                    <text
                      x={x(p)}
                      y={OPERATOR_TOP + 42}
                      textAnchor="middle"
                      className="projection-inline-subtitle"
                    >
                      Column dependencies · one poll · illustrative motion
                    </text>
                  </>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outputPositions(
                    emitted,
                    time,
                    OPERATOR_TOP,
                    MOTION.projection.output,
                  ).map(({ batch: event, height, y }) => {
                    const projected = event.state.outputs[p].at(-1)!;
                    if (y + height <= OUTPUT_TOP || y >= OPERATOR_TOP)
                      return null;
                    return (
                      <g
                        key={event.sequence}
                        data-flow-output={`out-${event.sequence}`}
                      >
                        {table(
                          "output",
                          projected.rows.map((row) => row.cells),
                          p,
                          y,
                          `${event.ids.length} projected rows`,
                          event.ids,
                        )}
                      </g>
                    );
                  })}
                </g>
                <g clipPath={`url(#${clip}-in)`}>
                  {positions.map(({ batch: event, y }) => (
                    <g
                      key={event.sequence}
                      data-flow-input={`in-${event.sequence}`}
                    >
                      {table(
                        "input",
                        inputs[p].filter((row) => event.ids.includes(row.id)),
                        p,
                        y,
                        `${event.ids.length} input rows`,
                        event.ids,
                      )}
                    </g>
                  ))}
                </g>
                <g clipPath={`url(#${clip}-inside)`}>
                  <ProjectionColumnFlow
                    expressions={expressions}
                    inputColumns={inputColumns}
                    x={x(p)}
                    width={tokenWidth}
                    top={OPERATOR_TOP}
                    bottom={OPERATOR_BOTTOM}
                    color={FLOW_COLORS[p]}
                    marker={`${clip}-arrow`}
                    partition={p}
                    returned={state.outputs[p].length}
                    batch={batch}
                    inputs={
                      active
                        ? inputs[p].filter((row) => next.ids.includes(row.id))
                        : []
                    }
                    phase={Math.max(0, phase)}
                    rowCount={laneInputs[0]?.ids.length ?? 2}
                  />
                </g>
                <text
                  x={x(p)}
                  y={OPERATOR_BOTTOM + INPUT_HEIGHT + 18}
                  textAnchor="middle"
                  className="partition-label"
                >
                  {pending.length > positions.length
                    ? `+${pending.length - positions.length} more upstream ${pending.length - positions.length === 1 ? "batch" : "batches"}`
                    : pending.length
                      ? `${pending.length} upstream ${pending.length === 1 ? "batch" : "batches"}`
                      : "Upstream complete"}
                </text>
                <text
                  x={x(p)}
                  y={OPERATOR_BOTTOM + INPUT_HEIGHT + 37}
                  textAnchor="middle"
                  className="partition-label"
                >
                  P{p} · UPSTREAM INPUT · {inputLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {/* Keep the single operator heading visible as its partition lanes scroll. */}
      {inputs.length > 1 && (
        <svg className="projection-shared-heading" aria-hidden="true">
          <text
            x="50%"
            y={`${((OPERATOR_TOP + 24) / DIAGRAM_HEIGHT) * 100}%`}
            textAnchor="middle"
            className="operator-title"
          >
            ProjectionExec
          </text>
        </svg>
      )}
    </div>
  );
};
