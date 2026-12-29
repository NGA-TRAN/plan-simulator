import { useEffect, useId, useState } from "react";
import type {
  WindowAggRun,
  WindowAggState,
  WindowInputBatch,
  WindowLaneState,
  WindowOutputBatch,
} from "../../../core/windowAggRecording.ts";
import {
  batchTableHeight,
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import {
  COLORS,
  KEY_COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../../presentation/colors.ts";
import { MOTION } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";

const LANE_WIDTH = 340;
const TABLE_WIDTH = 280;
const TOP = 30 + batchTableHeight(6) + 12;
const WORK_HEIGHT = 248;
const BOTTOM = TOP + 48 + WORK_HEIGHT + 16;
const PREVIEW_HEIGHT = batchTableHeight(3) + 22;
const HEIGHT = BOTTOM + PREVIEW_HEIGHT + 46;

function lanePhase(lane: WindowLaneState, isBlocking: boolean) {
  if (lane.ended) return lane.returned ? "Emitted" : "Empty";
  if (isBlocking) {
    if (lane.computed) return "Computed";
    if (lane.inputEnded) return "Evaluating";
    return lane.readBatches ? "Buffering" : "Waiting";
  }
  if (lane.readBatches) return "Streaming";
  return "Waiting";
}

type Props = {
  run: WindowAggRun;
  state: WindowAggState;
  time: number;
  inspectInput: (title: string, batch: WindowInputBatch) => void;
  inspectOutput: (title: string, batch: WindowOutputBatch) => void;
};

export const WindowAggDiagram = ({
  run,
  state,
  time,
  inspectInput,
  inspectOutput,
}: Props) => {
  const clip = useId().replace(/:/g, "");
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);

  const isBlocking = run.operator === "WindowAggExec";
  const width = LANE_WIDTH * state.lanes.length + 20;
  const colLabel = run.spec.columnLabel;

  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll">
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          style={{ minWidth: width * 0.9, maxWidth: width }}
          role="group"
          aria-label={`${run.operator} flow`}
          textAnchor="middle"
          fontSize="13"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect
                x={-TABLE_WIDTH / 2 - 10}
                y="30"
                width={TABLE_WIDTH + 20}
                height={TOP - 30}
              />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect
                x={-TABLE_WIDTH / 2 - 10}
                y={BOTTOM}
                width={TABLE_WIDTH + 20}
                height={PREVIEW_HEIGHT}
              />
            </clipPath>
          </defs>
          <rect
            x="10"
            y={TOP}
            width={width - 20}
            height={BOTTOM - TOP}
            rx="12"
            data-surface="operator"
            data-testid="flow-operator"
            fill={COLORS.operatorSurface}
            stroke={COLORS.operatorBorder}
          />
          {state.lanes.map((lane, p) => {
            const cx = 10 + (p + 0.5) * LANE_WIDTH;
            const color = PARTITION_COLORS[p];
            const phase = lanePhase(lane, isBlocking);
            const laneInputs = run.inputs[p];
            const emitted = run.outputs[p].filter((b) => b.at <= time);
            const pendingCount = laneInputs.filter((b) => b.at > time).length;
            const preview = inputPositions(
              laneInputs,
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter(
              (pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW_HEIGHT,
            );
            const outPositions = outputPositions(
              emitted,
              time,
              TOP,
              MOTION.flow.output,
              reduced,
            ).filter((pos) => pos.y + pos.height > 30 && pos.y < TOP);

            const workRows = isBlocking
              ? lane.buffered
              : lane.buffered.length
                ? lane.buffered
                : lane.latestEmitted;
            const showingEmittedPreview =
              !isBlocking &&
              lane.buffered.length === 0 &&
              lane.latestEmitted.length > 0;

            const workCaption = (() => {
              if (lane.ended && !lane.returned) return "Empty input stream";
              if (isBlocking) {
                if (lane.returned)
                  return `Emitted 1 combined batch (${lane.returned} rows)`;
                if (lane.computed)
                  return `Computed ${lane.partitionGroups.length} ${lane.partitionGroups.length === 1 ? "group" : "groups"} · ready to emit`;
                if (lane.readBatches)
                  return `Buffered ${lane.buffered.length} rows · waiting for input EOF`;
                return "Waiting for upstream batches";
              }
              if (showingEmittedPreview)
                return `Buffer cleared · latest batch emitted (${lane.returned} total)`;
              if (lane.buffered.length)
                return `Evaluating ${lane.buffered.length} rows incrementally`;
              return "Waiting for upstream batches";
            })();

            return (
              <g
                key={p}
                transform={`translate(${cx} 0)`}
                role="group"
                aria-label={`Partition ${p}`}
              >
                <text y="20" fill={dataInk(color)} fontWeight="600">
                  P{p} · OUTPUT · {lane.returned}{" "}
                  {lane.returned === 1 ? "row" : "rows"}
                </text>
                {!emitted.length && (
                  <text y={TOP / 2 + 12} fill={COLORS.muted}>
                    {lane.ended
                      ? "No rows returned"
                      : isBlocking
                        ? "Waiting for input EOF"
                        : "No batch returned yet"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outPositions.map(({ batch, index, y, height }) => {
                    const label = `P${p} output batch ${index + 1}`;
                    return (
                      <DataBatch
                        key={batch.at}
                        x={0}
                        y={y}
                        width={TABLE_WIDTH}
                        height={height}
                        color={color}
                        marker={false}
                        className="flow-token"
                        title={label}
                        label={`Inspect ${label}`}
                        data-flow-output={label}
                        onInspect={() => inspectOutput(label, batch)}
                      >
                        <g fill={COLORS.muted} fontSize="12" fontWeight="600">
                          <text x="34" y="17">
                            id
                          </text>
                          <text x="92" y="17">
                            dept
                          </text>
                          <text x="158" y="17">
                            amount
                          </text>
                          <text x="234" y="17" fill={COLORS.computed}>
                            {colLabel}
                          </text>
                        </g>
                        {batch.rows.map((row, i) => (
                          <g
                            key={row.id}
                            transform={`translate(0 ${42 + i * 22})`}
                            data-row-id={row.id}
                          >
                            <rect
                              x="6"
                              y="-16"
                              width={TABLE_WIDTH - 10}
                              height="20"
                              rx="4"
                              fill={color}
                              fillOpacity={i % 2 ? "0.10" : "0.05"}
                            />
                            <text x="34" fontWeight="600">
                              {row.id}
                            </text>
                            <text x="92">{row.dept}</text>
                            <text x="158">{row.amount ?? "NULL"}</text>
                            <text
                              x="234"
                              fontWeight="650"
                              fill={COLORS.computed}
                            >
                              {row.winValue ?? "NULL"}
                            </text>
                          </g>
                        ))}
                      </DataBatch>
                    );
                  })}
                </g>

                <rect
                  x={-LANE_WIDTH / 2 + 12}
                  y={TOP + 46}
                  width={LANE_WIDTH - 24}
                  height={WORK_HEIGHT}
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={
                    isBlocking && lane.buffered.length > 0 && !lane.returned
                      ? COLORS.warningBorder
                      : COLORS.border
                  }
                />
                <text
                  y={TOP + 68}
                  fill={dataInk(color)}
                  fontWeight="650"
                  data-testid="window-lane"
                >
                  P{p} · {phase}
                </text>
                <text y={TOP + 86} fontSize="12" fill={COLORS.muted}>
                  {lane.buffered.length} buffered · {lane.returned} returned
                </text>

                {workRows.length > 0 ? (
                  <g transform={`translate(${-TABLE_WIDTH / 2} ${TOP + 96})`}>
                    <g fill={COLORS.muted} fontSize="12" fontWeight="600">
                      <text x="30" y="14">
                        id
                      </text>
                      <text x="86" y="14">
                        dept
                      </text>
                      <text x="152" y="14">
                        amount
                      </text>
                      <text x="232" y="14" fill={COLORS.computed}>
                        {colLabel}
                      </text>
                    </g>
                    {workRows.map((row, i) => {
                      const deptColor = KEY_COLORS[row.dept] ?? color;
                      return (
                        <g
                          key={`${row.id}-${i}`}
                          transform={`translate(0 ${22 + i * 24})`}
                          data-buffer-row={row.id}
                        >
                          <rect
                            x="4"
                            y="0"
                            width={TABLE_WIDTH - 8}
                            height="21"
                            rx="4"
                            fill={
                              row.winValue !== null
                                ? COLORS.computedSurface
                                : COLORS.lane
                            }
                          />
                          <text x="30" y="15" fontWeight="600">
                            {row.id}
                          </text>
                          <rect
                            x="72"
                            y="2"
                            width="28"
                            height="17"
                            rx="4"
                            fill={deptColor}
                          />
                          <text
                            x="86"
                            y="14"
                            fontSize="11"
                            fontWeight="650"
                            fill={COLORS.onData}
                          >
                            {row.dept}
                          </text>
                          <text x="152" y="15">
                            {row.amount ?? "NULL"}
                          </text>
                          <text
                            x="232"
                            y="15"
                            fontWeight="650"
                            fill={
                              row.winValue !== null
                                ? COLORS.computed
                                : COLORS.muted
                            }
                          >
                            {row.winValue ?? "—"}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                ) : (
                  <text y={TOP + 178} fill={COLORS.muted}>
                    {lane.ended ? "No buffered rows" : "Partition buffer empty"}
                  </text>
                )}

                <text
                  y={TOP + 46 + WORK_HEIGHT - 12}
                  fontSize="12"
                  fill={COLORS.muted}
                >
                  {workCaption}
                </text>

                <g clipPath={`url(#${clip}-in)`}>
                  {preview.map(({ batch, index, y, height }) => {
                    const label = `P${p} input batch ${index + 1}`;
                    return (
                      <DataBatch
                        key={batch.at}
                        x={0}
                        y={y}
                        width={TABLE_WIDTH}
                        height={height}
                        color={color}
                        marker={false}
                        className="flow-token"
                        title={label}
                        label={`Inspect ${label}`}
                        data-flow-input={label}
                        onInspect={() => inspectInput(label, batch)}
                      >
                        <g fill={COLORS.muted} fontSize="12" fontWeight="600">
                          <text x="48" y="17">
                            id
                          </text>
                          <text x="132" y="17">
                            dept
                          </text>
                          <text x="218" y="17">
                            amount
                          </text>
                        </g>
                        {batch.rows.map((row, i) => (
                          <g
                            key={row.id}
                            transform={`translate(0 ${42 + i * 22})`}
                            data-row-id={row.id}
                          >
                            <rect
                              x="6"
                              y="-16"
                              width={TABLE_WIDTH - 10}
                              height="20"
                              rx="4"
                              fill={color}
                              fillOpacity={i % 2 ? "0.10" : "0.05"}
                            />
                            <text x="48" fontWeight="600">
                              {row.id}
                            </text>
                            <text x="132">{row.dept}</text>
                            <text x="218">{row.amount ?? "NULL"}</text>
                          </g>
                        ))}
                      </DataBatch>
                    );
                  })}
                </g>

                {!pendingCount && (
                  <text y={BOTTOM + PREVIEW_HEIGHT / 2} fill={COLORS.muted}>
                    {lane.inputEnded
                      ? "End of input"
                      : "All input batches received"}
                  </text>
                )}
                {pendingCount > 0 && (
                  <text y={HEIGHT - 25} fontSize="12" fill={COLORS.muted}>
                    {pendingCount > preview.length
                      ? `+${pendingCount - preview.length} more upstream`
                      : `${pendingCount} upstream ${pendingCount === 1 ? "batch" : "batches"}`}
                  </text>
                )}
                <text y={HEIGHT - 7} fill={dataInk(color)} fontWeight="600">
                  P{p} · UPSTREAM INPUT
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <svg className="sort-shared-heading" aria-hidden="true">
        <text
          className="operator-title"
          x="50%"
          y={`${(100 * (TOP + 26)) / HEIGHT}%`}
          textAnchor="middle"
        >
          {run.operator}
        </text>
      </svg>
    </div>
  );
};
