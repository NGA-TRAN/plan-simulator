import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type {
  SortMergeInputBatch,
  SortMergeJoinRun,
  SortMergeJoinState,
  SortMergeOutputBatch,
} from "../../../core/sortMergeJoinRecording.ts";
import {
  batchTableHeight,
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import {
  COLORS,
  DATA_COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../../presentation/colors.ts";
import { MOTION } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";

const LANE_PITCH = 340;
const LANE_INNER = 316;
const INPUT_TABLE = 148;
const OUTPUT_TABLE = 228;
const OUTPUT_TABLE_SEMI = 156;
const TOP = 32 + batchTableHeight(3) + batchTableHeight(2) + 12;
const WORK_TOP = TOP + 46;
const WORK_HEIGHT = 236;
const BOTTOM = WORK_TOP + WORK_HEIGHT + 16;
const PREVIEW = batchTableHeight(3) + 18;
const HEIGHT = BOTTOM + PREVIEW + 52;

const LEFT_COLOR = DATA_COLORS[0];
const RIGHT_COLOR = DATA_COLORS[1];

const fmtKey = (k: number | null) => (k === null ? "NULL" : String(k));

type Props = {
  run: SortMergeJoinRun;
  state: SortMergeJoinState;
  time: number;
  inspectInput: (title: string, batch: SortMergeInputBatch) => void;
  inspectOutput: (title: string, batch: SortMergeOutputBatch) => void;
};

export const SortMergeJoinDiagram = ({
  run,
  state,
  time,
  inspectInput,
  inspectOutput,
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
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el) el.scrollLeft = 0;
  }, [run.config.partitions]);

  const width = LANE_PITCH * run.config.partitions + 20;
  const laneX = (p: number) => 10 + (p + 0.5) * LANE_PITCH;
  const outWidth = run.semiOrAnti ? OUTPUT_TABLE_SEMI : OUTPUT_TABLE;

  const inputTable = (batch: SortMergeInputBatch, cx: number, y: number) => {
    const color = batch.side === "left" ? LEFT_COLOR : RIGHT_COLOR;
    const label = `P${batch.partition} ${batch.side} batch ${batch.number}`;
    const hasVal = batch.rows.some((r) => r.v !== null);
    return (
      <DataBatch
        key={`${batch.side}-${batch.number}-${batch.at}`}
        x={cx}
        y={y}
        width={INPUT_TABLE}
        height={batchTableHeight(batch.rows.length)}
        color={color}
        marker={false}
        className="flow-token"
        label={`Inspect ${label}`}
        title={label}
        data-flow-input={label}
        onInspect={() => inspectInput(label, batch)}
      >
        <g fill={COLORS.muted} fontSize="11" fontWeight="600">
          <text x={hasVal ? 36 : INPUT_TABLE / 2} y="16">
            {batch.side === "left" ? "lk" : "rk"}
          </text>
          {hasVal && (
            <text x="104" y="16">
              {batch.side === "left" ? "lv" : "rv"}
            </text>
          )}
        </g>
        {batch.rows.map((row, i) => (
          <g
            key={`${batch.number}-${i}`}
            transform={`translate(0 ${42 + i * 22})`}
            data-row-id={row.v ?? `${batch.side}-${i}`}
          >
            <rect
              x="6"
              y="-16"
              width={INPUT_TABLE - 12}
              height="20"
              rx="4"
              fill={color}
              fillOpacity="0.08"
            />
            <text
              x={hasVal ? 36 : INPUT_TABLE / 2}
              fontWeight="650"
              fill={row.k === null ? COLORS.muted : COLORS.ink}
            >
              {fmtKey(row.k)}
            </text>
            {hasVal && (
              <text x="104" fill={dataInk(color)} fontWeight="600">
                {row.v}
              </text>
            )}
          </g>
        ))}
      </DataBatch>
    );
  };

  const outputTable = (
    batch: SortMergeOutputBatch,
    y: number,
    index: number,
  ) => {
    const color = PARTITION_COLORS[batch.partition];
    const label = `P${batch.partition} output batch ${index + 1}`;
    return (
      <DataBatch
        key={`${batch.partition}-out-${batch.number}-${batch.at}`}
        x={0}
        y={y}
        width={outWidth}
        height={batchTableHeight(batch.rows.length)}
        color={color}
        marker={false}
        className="flow-token"
        label={`Inspect ${label}`}
        title={label}
        data-flow-output={label}
        onInspect={() => inspectOutput(label, batch)}
      >
        <g fill={COLORS.muted} fontSize="11" fontWeight="600">
          {run.semiOrAnti ? (
            <>
              <text x="44" y="16">
                lk
              </text>
              <text x="112" y="16">
                lv
              </text>
            </>
          ) : (
            <>
              <text x="32" y="16">
                lk
              </text>
              <text x="84" y="16">
                lv
              </text>
              <text x="142" y="16">
                rk
              </text>
              <text x="194" y="16">
                rv
              </text>
            </>
          )}
        </g>
        {batch.rows.map((row, i) => (
          <g
            key={`${batch.number}-${i}`}
            transform={`translate(0 ${42 + i * 22})`}
            data-row-id={`${row.lv ?? "null"}-${row.rv ?? "null"}`}
          >
            <rect
              x="6"
              y="-16"
              width={outWidth - 12}
              height="20"
              rx="4"
              fill={color}
              fillOpacity="0.08"
            />
            {run.semiOrAnti ? (
              <>
                <text
                  x="44"
                  fontWeight="650"
                  fill={row.lk === null ? COLORS.muted : COLORS.ink}
                >
                  {fmtKey(row.lk)}
                </text>
                <text x="112" fontWeight="600" fill={dataInk(LEFT_COLOR)}>
                  {row.lv ?? "NULL"}
                </text>
              </>
            ) : (
              <>
                <text
                  x="32"
                  fontWeight="650"
                  fill={row.lk === null ? COLORS.muted : COLORS.ink}
                >
                  {fmtKey(row.lk)}
                </text>
                <text
                  x="84"
                  fontWeight="600"
                  fill={row.lv === null ? COLORS.muted : dataInk(LEFT_COLOR)}
                >
                  {row.lv ?? "NULL"}
                </text>
                <text
                  x="142"
                  fontWeight="650"
                  fill={row.rk === null ? COLORS.muted : COLORS.ink}
                >
                  {fmtKey(row.rk)}
                </text>
                <text
                  x="194"
                  fontWeight="600"
                  fill={row.rv === null ? COLORS.muted : dataInk(RIGHT_COLOR)}
                >
                  {row.rv ?? "NULL"}
                </text>
              </>
            )}
          </g>
        ))}
      </DataBatch>
    );
  };

  const roleText =
    run.probeSide === "right"
      ? "Right streamed · Left buffered"
      : "Left streamed · Right buffered";

  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll" ref={scroll}>
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          style={{ minWidth: width * 0.88, maxWidth: width }}
          role="group"
          aria-label="SortMergeJoinExec flow"
          textAnchor="middle"
          fontSize="12"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect
                x={-outWidth / 2 - 8}
                y="30"
                width={outWidth + 16}
                height={TOP - 30}
              />
            </clipPath>
            <clipPath id={`${clip}-in-left`}>
              <rect
                x={-LANE_INNER / 2 - 4}
                y={BOTTOM}
                width={INPUT_TABLE + 8}
                height={PREVIEW}
              />
            </clipPath>
            <clipPath id={`${clip}-in-right`}>
              <rect
                x={LANE_INNER / 2 - INPUT_TABLE - 4}
                y={BOTTOM}
                width={INPUT_TABLE + 8}
                height={PREVIEW}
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
            const color = PARTITION_COLORS[p];
            const active = state.activePartition === p && !lane.ended;
            const status = lane.ended
              ? "Complete"
              : active
                ? "Active"
                : lane.leftReceived.length || lane.rightReceived.length
                  ? "Scanning"
                  : "Waiting";
            const leftCx = -LANE_INNER / 2 + INPUT_TABLE / 2;
            const rightCx = LANE_INNER / 2 - INPUT_TABLE / 2;

            const leftPreview = inputPositions(
              run.inputs[p].left,
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter((pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW);
            const rightPreview = inputPositions(
              run.inputs[p].right,
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter((pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW);

            const emitted = run.outputs[p].filter((b) => b.at <= time);
            const outPos = outputPositions(
              emitted,
              time,
              TOP,
              MOTION.flow.output,
              reduced,
            ).filter((pos) => pos.y + pos.height > 30 && pos.y < TOP);

            const cmpFill =
              lane.comparison === "equal"
                ? COLORS.successSurface
                : lane.comparison === "null-mismatch"
                  ? COLORS.warningSurface
                  : COLORS.surface;
            const cmpStroke =
              lane.comparison === "equal"
                ? COLORS.successBorder
                : lane.comparison === "null-mismatch"
                  ? COLORS.warningBorder
                  : COLORS.border;
            const cmpInk =
              lane.comparison === "equal"
                ? COLORS.success
                : lane.comparison === "null-mismatch"
                  ? COLORS.warning
                  : COLORS.muted;

            const renderCursorList = (
              rows: typeof lane.leftReceived,
              cursor: number,
              ended: boolean,
              cx: number,
              sideColor: string,
              sideLabel: string,
            ) => {
              const visibleStart = Math.max(
                0,
                Math.min(cursor - 1, rows.length - 4),
              );
              const visible = rows.slice(visibleStart, visibleStart + 4);
              return (
                <g transform={`translate(${cx} ${WORK_TOP + 78})`}>
                  <text
                    y="0"
                    fontSize="11"
                    fontWeight="600"
                    fill={dataInk(sideColor)}
                  >
                    {sideLabel} {ended ? "· EOF" : ""}
                  </text>
                  <rect
                    x={-INPUT_TABLE / 2 + 4}
                    y="6"
                    width={INPUT_TABLE - 8}
                    height="94"
                    rx="6"
                    fill={COLORS.surface}
                    stroke={COLORS.border}
                  />
                  {visible.length === 0 ? (
                    <text y="56" fontSize="11" fill={COLORS.muted}>
                      {ended ? "Empty stream" : "No rows read"}
                    </text>
                  ) : (
                    visible.map((row, idx) => {
                      const absIdx = visibleStart + idx;
                      const isCursor = !lane.ended && absIdx === cursor;
                      const passed = lane.ended || absIdx < cursor;
                      const y = 24 + idx * 21;
                      return (
                        <g key={`${sideLabel}-${absIdx}`}>
                          {isCursor && (
                            <rect
                              x={-INPUT_TABLE / 2 + 8}
                              y={y - 13}
                              width={INPUT_TABLE - 16}
                              height="18"
                              rx="4"
                              fill={sideColor}
                              fillOpacity="0.16"
                            />
                          )}
                          <text
                            y={y}
                            fontSize="11.5"
                            fontWeight={isCursor ? "700" : "500"}
                            fill={
                              isCursor
                                ? dataInk(sideColor)
                                : passed
                                  ? COLORS.muted
                                  : COLORS.ink
                            }
                          >
                            {isCursor ? "▸ " : ""}
                            {fmtKey(row.k)}
                            {row.v ? ` · ${row.v}` : ""}
                          </text>
                        </g>
                      );
                    })
                  )}
                </g>
              );
            };

            const bufText = lane.bufferedGroup.length
              ? `Key buffer (k=${fmtKey(lane.bufferedKey)}): ${lane.bufferedGroup.map((r) => r.v ?? fmtKey(r.k)).join(", ")}`
              : "Key buffer: empty";

            return (
              <g
                key={p}
                transform={`translate(${laneX(p)} 0)`}
                role="group"
                aria-label={`Partition ${p}`}
              >
                {/* Output header and emerging batches */}
                <text y="20" fontWeight="600" fill={dataInk(color)}>
                  P{p} · OUTPUT · {lane.returned}{" "}
                  {lane.returned === 1 ? "row" : "rows"}
                </text>
                {!emitted.length && (
                  <text y={TOP / 2 + 12} fill={COLORS.muted}>
                    {lane.ended ? "0 matching rows" : "No batch returned yet"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outPos.map((pos) =>
                    outputTable(pos.batch, pos.y, pos.index),
                  )}
                </g>

                {/* Partition work area inside operator box */}
                <rect
                  x={-LANE_INNER / 2}
                  y={WORK_TOP}
                  width={LANE_INNER}
                  height={WORK_HEIGHT}
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={active ? color : COLORS.border}
                  strokeWidth={active ? 2 : 1}
                />
                <text
                  y={WORK_TOP + 19}
                  fontWeight="650"
                  fill={dataInk(color)}
                  data-testid="smj-lane"
                >
                  P{p} · {status}
                </text>
                <text y={WORK_TOP + 35} fontSize="11" fill={COLORS.muted}>
                  {roleText}
                </text>

                {/* Comparison badge */}
                <rect
                  x={-LANE_INNER / 2 + 10}
                  y={WORK_TOP + 43}
                  width={LANE_INNER - 20}
                  height="22"
                  rx="5"
                  fill={cmpFill}
                  stroke={cmpStroke}
                />
                <text
                  y={WORK_TOP + 58}
                  fontSize="11"
                  fontWeight="600"
                  fill={cmpInk}
                  data-testid="smj-compare"
                >
                  {lane.comparisonNote}
                </text>

                {/* Left & Right cursor lists */}
                {renderCursorList(
                  lane.leftReceived,
                  lane.leftCursor,
                  lane.leftEnded,
                  leftCx,
                  LEFT_COLOR,
                  "Left (l)",
                )}
                {renderCursorList(
                  lane.rightReceived,
                  lane.rightCursor,
                  lane.rightEnded,
                  rightCx,
                  RIGHT_COLOR,
                  "Right (r)",
                )}

                {/* Bounded key group buffer */}
                <rect
                  x={-LANE_INNER / 2 + 10}
                  y={WORK_TOP + 188}
                  width={LANE_INNER - 20}
                  height="36"
                  rx="6"
                  fill={
                    lane.bufferedGroup.length
                      ? COLORS.accentSurface
                      : COLORS.surface
                  }
                  stroke={
                    lane.bufferedGroup.length
                      ? COLORS.accentBorder
                      : COLORS.border
                  }
                  strokeDasharray={
                    lane.bufferedGroup.length ? "4 3" : undefined
                  }
                />
                <text
                  y={WORK_TOP + 210}
                  fontSize="11.5"
                  fontWeight="600"
                  fill={
                    lane.bufferedGroup.length ? COLORS.accent : COLORS.muted
                  }
                  data-testid="smj-buffer"
                >
                  {bufText}
                </text>

                {/* Input previews below operator box */}
                <g clipPath={`url(#${clip}-in-left)`}>
                  {leftPreview.map((pos) =>
                    inputTable(pos.batch, leftCx, pos.y),
                  )}
                </g>
                {!leftPreview.length && (
                  <text
                    x={leftCx}
                    y={BOTTOM + PREVIEW / 2}
                    fontSize="11"
                    fill={COLORS.muted}
                  >
                    {lane.leftEnded ? "End of left" : "Left read"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-in-right)`}>
                  {rightPreview.map((pos) =>
                    inputTable(pos.batch, rightCx, pos.y),
                  )}
                </g>
                {!rightPreview.length && (
                  <text
                    x={rightCx}
                    y={BOTTOM + PREVIEW / 2}
                    fontSize="11"
                    fill={COLORS.muted}
                  >
                    {lane.rightEnded ? "End of right" : "Right read"}
                  </text>
                )}

                <text
                  x={leftCx}
                  y={HEIGHT - 10}
                  fontWeight="600"
                  fill={dataInk(LEFT_COLOR)}
                >
                  P{p} · LEFT SORTED
                </text>
                <text
                  x={rightCx}
                  y={HEIGHT - 10}
                  fontWeight="600"
                  fill={dataInk(RIGHT_COLOR)}
                >
                  P{p} · RIGHT SORTED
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
          SortMergeJoinExec
        </text>
      </svg>
    </div>
  );
};
