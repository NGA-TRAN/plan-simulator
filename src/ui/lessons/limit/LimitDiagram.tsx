import { useEffect, useId, useState } from "react";
import type {
  LimitBatch,
  LimitLane,
  LimitRun,
} from "../../../core/limitRecording.ts";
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
import { MOTION } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { limitPhase } from "./limitActivity.ts";

const PITCH = 232;
const TABLE = 194;
const TOP = 30 + batchTableHeight(3) * 2 + 10;
const BOTTOM = TOP + 238;
const PREVIEW = batchTableHeight(4) + 12;
const HEIGHT = BOTTOM + PREVIEW + 48;

const Counter = ({
  skip = false,
  value,
  target,
  y,
}: {
  skip?: boolean;
  value: number;
  target: number | null;
  y: number;
}) => {
  const label = skip ? "Skipped" : "Returned";
  const color = skip ? COLORS.warning : COLORS.success;
  return (
    <g transform={`translate(0 ${y})`}>
      <text
        data-testid={skip ? "limit-skipped" : "limit-returned"}
        fontSize="12"
        fontWeight="600"
      >
        {target === null
          ? `Returned ${value} · No cap`
          : target === 0
            ? skip
              ? "No offset"
              : "Fetch 0"
            : `${label} ${value} / ${target}`}
      </text>
      {target !== null && target > 0 && (
        <>
          <rect
            x="-92"
            y="6"
            width="184"
            height="5"
            rx="2.5"
            fill={COLORS.border}
          />
          <rect
            x="-92"
            y="6"
            width={(184 * value) / target}
            height="5"
            rx="2.5"
            fill={color}
          />
        </>
      )}
    </g>
  );
};

type Props = {
  run: LimitRun;
  lanes: LimitLane[];
  time: number;
  inspect: (title: string, ids: string[]) => void;
};

export const LimitDiagram = ({ run, lanes, time, inspect }: Props) => {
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
  const width = PITCH * lanes.length + 16;
  const { kind, skip, fetch } = run.config;
  const detailY = kind === "global" ? 103 : 79;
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
              <rect x="-106" y="30" width="212" height={TOP - 30} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="-106" y={BOTTOM} width="212" height={PREVIEW} />
            </clipPath>
          </defs>
          <rect
            x="8"
            y={TOP}
            width={width - 16}
            height={BOTTOM - TOP}
            rx="12"
            data-surface="operator"
            data-testid="flow-operator"
            fill={COLORS.operatorSurface}
            stroke={COLORS.operatorBorder}
          />
          {lanes.map((lane, p) => {
            const color = PARTITION_COLORS[p];
            const latest = run.inputs[p][lane.read - 1];
            const outputs = run.outputs[p].filter((b) => b.at <= time);
            const pending = run.supplied[p].length - lane.read;
            const table = (
              batch: Pick<LimitBatch, "ids" | "number">,
              y: number,
              stage: "input" | "output",
            ) => {
              const label = `P${p} ${stage} from B${batch.number}`;
              return (
                <DataBatch
                  key={batch.number}
                  x={0}
                  y={y}
                  width={TABLE}
                  height={batchTableHeight(batch.ids.length)}
                  color={color}
                  marker={false}
                  className="flow-token"
                  title={label}
                  label={`Inspect ${label}`}
                  data-flow-input={stage === "input" ? label : undefined}
                  data-flow-output={stage === "output" ? label : undefined}
                  onInspect={() => inspect(label, batch.ids)}
                >
                  <g fill={COLORS.muted} fontSize="12" fontWeight="600">
                    <text x="32" y="17">
                      id
                    </text>
                    <text x="98" y="17">
                      amount
                    </text>
                    <text x="160" y="17">
                      From
                    </text>
                  </g>
                  {batch.ids.map((id, i) => (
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
                      <text x="32" fontWeight="650">
                        {id}
                      </text>
                      <text x="98">{Number(id) * 10}</text>
                      <text x="160" fontSize="12" fill={dataInk(color)}>
                        B{batch.number}
                      </text>
                    </g>
                  ))}
                </DataBatch>
              );
            };
            const preview = inputPositions(
              run.inputs[p],
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter((pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW);
            const unread = run.supplied[p][lane.read];
            return (
              <g
                key={p}
                transform={`translate(${8 + (p + 0.5) * PITCH} 0)`}
                role="group"
                aria-label={`Partition ${p}`}
              >
                <text y="20" fontWeight="600">
                  P{p} · OUTPUT · {lane.returned}{" "}
                  {lane.returned === 1 ? "row" : "rows"}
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
                <g transform={`translate(0 ${TOP + 38})`}>
                  <rect
                    x="-108"
                    width="216"
                    height="188"
                    rx="8"
                    data-surface="activity"
                    fill={COLORS.activitySurface}
                    stroke={COLORS.border}
                  />
                  <text
                    y="23"
                    fontWeight="650"
                    fill={dataInk(color)}
                    data-testid="limit-phase"
                  >
                    P{p} · {limitPhase(lane)}
                  </text>
                  {kind === "global" && (
                    <Counter
                      skip
                      value={skip - lane.skip}
                      target={skip}
                      y={42}
                    />
                  )}
                  <Counter
                    value={lane.returned}
                    target={fetch}
                    y={detailY - 34}
                  />
                  {latest ? (
                    <>
                      <text
                        y={detailY}
                        fill={COLORS.muted}
                        fontSize="12"
                        fontWeight="600"
                      >
                        Latest · B{lane.read} · by ID
                      </text>
                      {latest.ids.map((id, i) => {
                        const status = lane.rows[id];
                        return (
                          <g
                            key={id}
                            transform={`translate(0 ${detailY + 22 + i * 22})`}
                            data-decision={status}
                          >
                            {status === "Selected" && (
                              <rect
                                x="-92"
                                y="-15"
                                width="184"
                                height="20"
                                rx="4"
                                fill={COLORS.accentSurface}
                                stroke={COLORS.accentBorder}
                              />
                            )}
                            <text x="-68" fontWeight="650">
                              {id}
                            </text>
                            <text
                              x="82"
                              textAnchor="end"
                              fill={
                                status === "Skipped"
                                  ? COLORS.warning
                                  : status === "Selected"
                                    ? COLORS.accent
                                    : status === "Returned"
                                      ? COLORS.success
                                      : COLORS.muted
                              }
                            >
                              {status}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  ) : (
                    <text y={detailY + 36} fill={COLORS.muted}>
                      {lane.inputEnded
                        ? "No input rows"
                        : "Waiting for a batch"}
                    </text>
                  )}
                </g>
                <g clipPath={`url(#${clip}-in)`}>
                  {preview.map((pos) => table(pos.batch, pos.y, "input"))}
                  {unread &&
                    lane.read === run.inputs[p].length &&
                    table(
                      { number: lane.read + 1, ids: unread.map(String) },
                      BOTTOM + 10,
                      "input",
                    )}
                </g>
                {!pending && (
                  <text y={BOTTOM + PREVIEW / 2} fill={COLORS.muted}>
                    {lane.inputEnded
                      ? "End of input"
                      : lane.ended
                        ? "End not polled"
                        : "No further batches"}
                  </text>
                )}
                {pending > 0 && (
                  <text
                    y={HEIGHT - 28}
                    fontSize="12"
                    fill={lane.ended ? COLORS.warning : COLORS.muted}
                  >
                    {pending} {pending === 1 ? "batch" : "batches"}{" "}
                    {lane.ended ? "not requested" : "upstream"}
                  </text>
                )}
                <text y={HEIGHT - 8} fill={dataInk(color)} fontWeight="600">
                  P{p} · INPUT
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
          {run.operator}
        </text>
      </svg>
    </div>
  );
};
