import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type {
  CoalesceBatch,
  CoalesceState,
} from "../../../core/coalescePartitionsRecording.ts";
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

const PITCH = 194;
const TABLE = 174;
const TOP = 30 + batchTableHeight(3) + batchTableHeight(2) + 8;
const WORK = TOP + 184;
const BOTTOM = WORK + 66;
const PREVIEW = batchTableHeight(3) + 18;
const HEIGHT = BOTTOM + PREVIEW + 50;

type Props = {
  inputs: CoalesceBatch[][];
  outputs: CoalesceBatch[];
  state: CoalesceState;
  time: number;
  inspect: (title: string, batch: CoalesceBatch) => void;
};

export const CoalesceDiagram = ({
  inputs,
  outputs,
  state,
  time,
  inspect,
}: Props) => {
  const clip = useId().replace(/:/g, "");
  const scroll = useRef<HTMLDivElement>(null);
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);
  // Keep the shared output visible on first opening a narrow lesson.
  useLayoutEffect(() => {
    const el = scroll.current!;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [inputs]);
  const width = PITCH * inputs.length + 20;
  const center = width / 2;
  const x = (p: number) => 10 + (p + 0.5) * PITCH;
  const { current, lanes, returned } = state;
  const progress =
    current && !reduced
      ? progressWithin(time, current.at, MOTION.flow.input)
      : 1;
  const table = (
    batch: CoalesceBatch,
    centerX: number,
    y: number,
    stage: "input" | "received" | "output",
    index = 0,
  ) => {
    const color = PARTITION_COLORS[batch.source];
    const label =
      stage === "output"
        ? `Output batch ${index + 1} from P${batch.source}`
        : `P${batch.source} ${stage} batch ${batch.number}`;
    return (
      <DataBatch
        key={batch.at}
        x={centerX}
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
        data-flow-received={stage === "received" ? label : undefined}
        onInspect={() => inspect(label, batch)}
      >
        <g fill={COLORS.muted} fontSize="12" fontWeight="600">
          <text x="23" y="17">
            id
          </text>
          <text x="71" y="17">
            amount
          </text>
          <text x="135" y="17">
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
            <text x="71">{amount}</text>
            <text x="135" fontSize="12" fontWeight="600" fill={dataInk(color)}>
              P{batch.source} · B{batch.number}
            </text>
          </g>
        ))}
      </DataBatch>
    );
  };
  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll" ref={scroll}>
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          style={{ minWidth: width * 0.88, maxWidth: width }}
          role="group"
          aria-label="CoalescePartitionsExec flow"
          textAnchor="middle"
          fontSize="13"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect x="-94" y="30" width="188" height={TOP - 30} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="-94" y={BOTTOM} width="188" height={PREVIEW} />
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
          <g
            transform={`translate(${center} 0)`}
            role="group"
            aria-label="Gathered output P0"
          >
            <text y="20" fontWeight="600">
              P0 · OUTPUT · {returned} {returned === 1 ? "row" : "rows"}
            </text>
            {!outputs.length && (
              <text y={TOP / 2 + 14} fill={COLORS.muted}>
                No batch returned yet
              </text>
            )}
            <g clipPath={`url(#${clip}-out)`}>
              {outputPositions(outputs, time, TOP, MOTION.flow.output, reduced)
                .filter((pos) => pos.y + pos.height > 30 && pos.y < TOP)
                .map((pos) => table(pos.batch, 0, pos.y, "output", pos.index))}
            </g>
          </g>
          {lanes.map((lane, p) => {
            const active = current?.source === p;
            const color = PARTITION_COLORS[p];
            const status = lane.ended
              ? lane.received
                ? "Ended"
                : "Empty"
              : state.status === "complete"
                ? "End unknown"
                : active
                  ? "Received"
                  : "Waiting";
            const pending = inputs[p].filter((b) => b.at > time).length;
            const preview = inputPositions(
              inputs[p],
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter((pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW);
            return (
              <g
                key={p}
                transform={`translate(${x(p)} 0)`}
                role="group"
                aria-label={`Input partition ${p}`}
              >
                <path
                  d={`M0 ${WORK} L${center - x(p)} ${TOP + 50}`}
                  stroke={active ? color : COLORS.edge}
                  strokeWidth={active ? 3 : 1.5}
                  strokeDasharray={lane.ended ? "4 4" : undefined}
                />
                <rect
                  x={-TABLE / 2}
                  y={WORK}
                  width={TABLE}
                  height="54"
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={active ? color : COLORS.border}
                />
                <text
                  y={WORK + 21}
                  fill={dataInk(color)}
                  fontWeight="600"
                  data-testid="coalesce-lane"
                >
                  P{p} · {status}
                </text>
                <text y={WORK + 41} fill={COLORS.muted}>
                  {lane.received} {lane.received === 1 ? "row" : "rows"}{" "}
                  received
                </text>
                <g clipPath={`url(#${clip}-in)`}>
                  {preview.map((pos) => table(pos.batch, 0, pos.y, "input"))}
                </g>
                {!pending && (
                  <text y={BOTTOM + PREVIEW / 2} fill={COLORS.muted}>
                    {lane.ended
                      ? "End of input"
                      : state.status === "complete"
                        ? "Stopped at fetch"
                        : "No further preview"}
                  </text>
                )}
                {pending > 0 && (
                  <text y={HEIGHT - 27} fontSize="12" fill={COLORS.muted}>
                    {pending > preview.length
                      ? `+${pending - preview.length} more upstream`
                      : `${pending} pending ${pending === 1 ? "batch" : "batches"}`}
                  </text>
                )}
                <text y={HEIGHT - 8} fill={dataInk(color)} fontWeight="600">
                  P{p} · INPUT
                </text>
              </g>
            );
          })}
          <path
            d={`M${center - 6} ${TOP + 50} l6 -10 l6 10 Z`}
            fill={COLORS.edge}
          />
          {current &&
            table(
              current,
              x(current.source) + (center - x(current.source)) * progress,
              TOP +
                55 +
                (1 - progress) *
                  (WORK - TOP - 60 - batchTableHeight(current.rows.length)),
              "received",
            )}
        </svg>
      </div>
      <svg className="sort-shared-heading" aria-hidden="true">
        <text
          className="operator-title"
          x="50%"
          y={`${(100 * (TOP + 25)) / HEIGHT}%`}
          textAnchor="middle"
        >
          CoalescePartitionsExec
        </text>
      </svg>
    </div>
  );
};
