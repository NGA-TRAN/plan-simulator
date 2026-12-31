import { useEffect, useId, useState } from "react";
import type {
  UnionBatch,
  UnionLaneState,
  UnionRun,
  UnionState,
} from "../../../core/unionRecording.ts";
import {
  batchTableHeight,
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";

const PITCH = 204;
const TABLE = 178;
const TOP = 30 + batchTableHeight(3) + batchTableHeight(2) + 8;
const WORK = TOP + 168;
const WORK_HEIGHT = 68;
const BOTTOM = WORK + WORK_HEIGHT + 12;
const PREVIEW = batchTableHeight(3) + 18;
const GROUP_Y = BOTTOM + PREVIEW + 52;
const HEIGHT = GROUP_Y + 26;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

function laneStatus(lane: UnionLaneState) {
  if (lane.ended) return lane.received ? "Ended" : "Empty";
  if (lane.inputEnded) return lane.received ? "Input ended" : "Empty";
  return lane.current ? "Forwarding" : "Waiting";
}

function useReducedMotion() {
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);
  return reduced;
}

type Props = {
  run: UnionRun;
  state: UnionState;
  time: number;
  inspect: (title: string, batch: UnionBatch) => void;
};

export const UnionDiagram = ({ run, state, time, inspect }: Props) => {
  const clip = useId().replace(/:/g, "");
  const reduced = useReducedMotion();
  const width = PITCH * run.lanes.length + 20;
  const x = (p: number) => 10 + (p + 0.5) * PITCH;

  const table = (
    batch: UnionBatch,
    y: number,
    stage: "input" | "forwarding" | "output",
  ) => {
    const color = PARTITION_COLORS[batch.inputIndex];
    const sourceTag = `${batch.inputName}·P${batch.inputPartition}`;
    const label =
      stage === "output"
        ? `Output P${batch.outputPartition} batch ${batch.number} from ${sourceTag}`
        : `${sourceTag} ${stage} batch ${batch.number}`;
    return (
      <DataBatch
        key={`${stage}-${batch.outputPartition}-${batch.number}`}
        x={0}
        y={y}
        width={TABLE}
        height={batchTableHeight(batch.rows.length)}
        color={color}
        marker={false}
        className="flow-token"
        label={`Inspect ${label}`}
        title={label}
        data-flow-input={stage === "input" ? label : undefined}
        data-flow-output={stage === "output" ? label : undefined}
        data-flow-forwarding={stage === "forwarding" ? label : undefined}
        onInspect={() => inspect(label, batch)}
      >
        <g fill={COLORS.muted} fontSize="12" fontWeight="600">
          <text x="23" y="17">
            id
          </text>
          <text x="69" y="17">
            amount
          </text>
          <text x="136" y="17">
            From
          </text>
        </g>
        {batch.rows.map(({ id, amount }, i) => (
          <g
            key={id}
            transform={`translate(0 ${42 + i * 22})`}
            data-row-id={id}
          >
            <rect
              x="6"
              y="-16"
              width={TABLE - 10}
              height="20"
              rx="4"
              fill={color}
              fillOpacity="0.07"
            />
            <text x="23" fontWeight="650">
              {id}
            </text>
            <text x="69">{amount}</text>
            <text
              x="136"
              fontSize="11.5"
              fontWeight="600"
              fill={dataInk(color)}
            >
              {sourceTag}·B{batch.number}
            </text>
          </g>
        ))}
      </DataBatch>
    );
  };

  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll">
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          style={{ minWidth: width * 0.88, maxWidth: width }}
          role="group"
          aria-label="UnionExec flow"
          textAnchor="middle"
          fontSize="13"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect x="-96" y="30" width="192" height={TOP - 30} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="-96" y={BOTTOM} width="192" height={PREVIEW} />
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
          {run.lanes.map((info) => {
            const p = info.outputPartition;
            const lane = state.lanes[p];
            const color = PARTITION_COLORS[info.inputIndex];
            const outputs = run.outputs[p].filter((b) => b.at <= time);
            const active = lane.current !== undefined;
            const pending = run.inputs[p].filter((b) => b.at > time).length;
            const preview = inputPositions(
              run.inputs[p],
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter((pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW);
            const progress =
              lane.current && !reduced
                ? progressWithin(time, lane.current.at, MOTION.flow.input)
                : 1;
            const sourceTag = `${info.inputName}·P${info.inputPartition}`;
            return (
              <g
                key={p}
                transform={`translate(${x(p)} 0)`}
                role="group"
                aria-label={`Output partition ${p} from ${info.inputName} partition ${info.inputPartition}`}
              >
                <text y="20" fontWeight="600">
                  P{p} · OUTPUT · {plural(lane.returned, "row", "rows")}
                </text>
                {!outputs.length && (
                  <text y={TOP / 2 + 14} fill={COLORS.muted}>
                    {lane.ended ? "No rows returned" : "No batch returned yet"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outputPositions(
                    outputs,
                    time,
                    TOP,
                    MOTION.flow.output,
                    reduced,
                  )
                    .filter((pos) => pos.y + pos.height > 30 && pos.y < TOP)
                    .map((pos) => table(pos.batch, pos.y, "output"))}
                </g>
                <path
                  d={`M0 ${WORK} L0 ${TOP + 48}`}
                  stroke={active ? color : COLORS.edge}
                  strokeWidth={active ? 3 : 1.5}
                  strokeDasharray={lane.ended ? "4 4" : undefined}
                />
                <path
                  d={`M-5 ${TOP + 52} l5 -9 l5 9 Z`}
                  fill={active ? color : COLORS.edge}
                />
                <rect
                  x={-TABLE / 2}
                  y={WORK}
                  width={TABLE}
                  height={WORK_HEIGHT}
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={active ? color : COLORS.border}
                />
                <text
                  y={WORK + 21}
                  fill={dataInk(color)}
                  fontWeight="650"
                  data-testid="union-lane-map"
                >
                  P{p} ← {sourceTag}
                </text>
                <text
                  y={WORK + 41}
                  fontWeight="600"
                  fill={active ? dataInk(color) : COLORS.ink}
                  data-testid="union-lane"
                >
                  {laneStatus(lane)}
                </text>
                <text y={WORK + 59} fontSize="12" fill={COLORS.muted}>
                  {plural(lane.returned, "row", "rows")} returned
                </text>
                {lane.current &&
                  table(
                    lane.current,
                    TOP +
                      54 +
                      (1 - progress) *
                        (WORK -
                          TOP -
                          60 -
                          batchTableHeight(lane.current.rows.length)),
                    "forwarding",
                  )}
                <g clipPath={`url(#${clip}-in)`}>
                  {preview.map((pos) => table(pos.batch, pos.y, "input"))}
                </g>
                {!pending && (
                  <text y={BOTTOM + PREVIEW / 2} fill={COLORS.muted}>
                    {lane.inputEnded ? "End of input" : "No further preview"}
                  </text>
                )}
                {pending > 0 && (
                  <text
                    y={BOTTOM + PREVIEW + 18}
                    fontSize="12"
                    fill={COLORS.muted}
                  >
                    {pending > preview.length
                      ? `+${pending - preview.length} more upstream`
                      : `${pending} pending ${pending === 1 ? "batch" : "batches"}`}
                  </text>
                )}
                <text
                  y={BOTTOM + PREVIEW + 38}
                  fill={dataInk(color)}
                  fontWeight="600"
                >
                  {sourceTag} · INPUT
                </text>
              </g>
            );
          })}
          {run.inputPlans.map((plan) => {
            const color = PARTITION_COLORS[plan.index];
            const left = x(plan.outputStart) - TABLE / 2 + 6;
            const right =
              x(plan.outputStart + plan.partitions - 1) + TABLE / 2 - 6;
            return (
              <g key={plan.name} data-testid={`union-input-group-${plan.name}`}>
                <path
                  d={`M${left} ${GROUP_Y - 4} L${left} ${GROUP_Y + 2} L${right} ${GROUP_Y + 2} L${right} ${GROUP_Y - 4}`}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.5"
                />
                <text
                  x={(left + right) / 2}
                  y={GROUP_Y + 19}
                  fontSize="12"
                  fontWeight="650"
                  fill={dataInk(color)}
                >
                  Input {plan.name} ·{" "}
                  {plural(plan.partitions, "partition", "partitions")}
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
          y={`${(100 * (TOP + 25)) / HEIGHT}%`}
          textAnchor="middle"
        >
          UnionExec
        </text>
      </svg>
    </div>
  );
};
