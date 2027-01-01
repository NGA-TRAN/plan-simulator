import { useEffect, useId, useState } from "react";
import type { SortRow } from "../../../core/sort.ts";
import type {
  MergeBatch,
  MergeRun,
  MergeState,
} from "../../../core/sortPreservingMergeRecording.ts";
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
import type { MergeActivity } from "./mergeActivity.ts";

const TABLE = 174;
const PITCH = 194;
const STEP = 22;
const headers = (
  <g fill={COLORS.muted} fontSize="12" fontWeight="600">
    <text x="-53">k</text>
    <text x="-10">v</text>
    <text x="42">From</text>
  </g>
);

const Row = ({
  row,
  partitions,
  y,
  head = false,
  picked = false,
  skipped = false,
}: {
  row: SortRow;
  partitions: number;
  y: number;
  head?: boolean;
  picked?: boolean;
  skipped?: boolean;
}) => {
  const p = row.inputBatch % partitions;
  const color = PARTITION_COLORS[p];
  return (
    <g
      transform={`translate(0 ${y})`}
      data-merge-row={row.v}
      data-head={head || undefined}
      data-picked={picked || undefined}
      data-skipped={skipped || undefined}
    >
      <rect
        x={-TABLE / 2 + 6}
        y="-16"
        width={TABLE - 10}
        height="20"
        rx="4"
        fill={color}
        fillOpacity={picked ? 0.24 : head ? 0.17 : 0.05}
        stroke={head || picked ? color : "none"}
        strokeWidth={picked ? 2 : 1}
      />
      <text x="-53" fontWeight="650">
        {row.k ?? "NULL"}
      </text>
      <text x="-10">{row.v}</text>
      {skipped && <path d="M-76 -5 H6" stroke={COLORS.ink} strokeWidth="1.6" />}
      <text x="42" fontSize="12" fontWeight="600" fill={dataInk(color)}>
        P{p} · B{row.inputBatch + 1}
      </text>
    </g>
  );
};

type Props = {
  run: MergeRun;
  state: MergeState;
  activity: MergeActivity;
  time: number;
  inspect: (title: string, rows: SortRow[]) => void;
};

function laneStatus(
  { lanes, pick, building }: MergeState,
  { stopped, waiting }: MergeActivity,
  p: number,
) {
  const { rows, received, ended } = lanes[p];
  if (ended) return received ? "Ended" : "Empty";
  const won =
    pick?.partition === p ? `Won ${building.at(-1)?.k ?? "NULL"} · ` : "";
  if (stopped)
    return !won && rows.length
      ? `Stopped · ${rows.length} left`
      : `${won}Stopped`;
  if (rows.length)
    return `${won ? `${won}Next` : "Head"} ${rows[0].k ?? "NULL"}`;
  return won + (waiting.includes(p) ? "Waiting" : "No head");
}

// The merge accepts each sorted batch at the return event. The original
// batches remain inspectable, but only the unread cursor stays in the flow.
const SortLane = ({
  run,
  state,
  time,
  p,
  top,
}: Pick<Props, "run" | "state" | "time"> & { p: number; top: number }) => {
  const color = PARTITION_COLORS[p];
  const read = run.sources[p]
    .filter((b) => b.at <= time)
    .reduce((n, b) => n + b.rows.length, 0);
  const lane = state.lanes[p];
  return (
    <g
      transform={`translate(0 ${top})`}
      role="group"
      aria-label={`Sort partition ${p}`}
    >
      <rect
        x={-PITCH / 2 + 6}
        y="35"
        width={PITCH - 12}
        height="50"
        rx="8"
        data-surface="activity"
        fill={COLORS.activitySurface}
        stroke={COLORS.border}
      />
      <text
        y="55"
        fontWeight="600"
        fill={dataInk(color)}
        data-testid="merge-sort-count"
      >
        P{p} · {read} read · {lane.received} out
      </text>
      <text y="74" fill={COLORS.muted} fontSize="12">
        {lane.ended
          ? "Sort ended"
          : state.sourceEnded[p]
            ? "Input ended"
            : "Awaiting input or end"}
      </text>
    </g>
  );
};

export const MergeDiagram = ({
  run,
  state,
  activity,
  time,
  inspect,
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
  const { partitions, rowsPerBatch } = run.config;
  const { mergeFetch: fetch, limit } = run;
  const { lanes, pick, building, returned } = state;
  const { ready, stopped, emitted, event, pending: limitReady } = activity;
  const width = PITCH * partitions + 20;
  const center = width / 2;
  const x = (p: number) => 10 + (p + 0.5) * PITCH;
  const tableHeight = batchTableHeight(rowsPerBatch);
  const builderHeight = ready ? batchTableHeight(building.length) : tableHeight;
  const builderTitle = `${activity.builder} · not returned`;
  // Leave space for a short fetch tail without slicing through the preceding row.
  const remainder = fetch ? fetch % rowsPerBatch : 0;
  const outputHeight =
    tableHeight + 34 + (remainder ? batchTableHeight(remainder) + 4 : 0);
  const resultTop = outputHeight;
  const limitBottom = resultTop + 70 + tableHeight;
  const top = limit ? limitBottom + 40 : outputHeight;
  const builder = top + 59;
  const work = builder + tableHeight + 35;
  const bottom = work + tableHeight + 49;
  const sortTop = bottom + 14;
  const inputY = limit ? sortTop + 94 : bottom;
  const height = inputY + tableHeight + 72;
  const held = limitReady ? emitted.at(-1) : undefined;
  const progress =
    pick && event && !reduced
      ? progressWithin(time, event.at, MOTION.merge.pick)
      : 1;
  const drawBatch = (
    label: string,
    { batch, y, height }: { batch: MergeBatch; y: number; height: number },
    input?: number,
  ) => (
    <DataBatch
      key={batch.at}
      x={0}
      y={y}
      height={height}
      width={TABLE}
      color={PARTITION_COLORS[input ?? 0]}
      marker={false}
      className="flow-token"
      data-flow-input={input !== undefined ? label : undefined}
      data-flow-output={input === undefined ? label : undefined}
      title={label}
      label={`Inspect ${label}`}
      onInspect={() => inspect(label, batch.rows)}
    >
      <g transform={`translate(${TABLE / 2} 17)`}>
        {headers}
        {batch.rows.map((row, i) => (
          <Row
            key={row.v}
            row={row}
            partitions={partitions}
            y={25 + i * STEP}
            skipped={batch === held && i < batch.rows.length - limitReady}
          />
        ))}
      </g>
    </DataBatch>
  );
  const outputLane = () => {
    const batches = limit
      ? run.limitOutputs.filter((b) => b.at <= time)
      : emitted;
    const count = limit ? state.delivered : returned;
    const cap = run.config.fetch;
    const id = `${clip}-out`;
    const positions = outputPositions(
      batches,
      time,
      outputHeight,
      MOTION.flow.output,
      reduced,
    );
    return (
      <g
        transform={`translate(${center} 0)`}
        role="group"
        aria-label={limit ? "GlobalLimit output P0" : "Merged output P0"}
      >
        <clipPath id={id}>
          <rect x="-94" y={30} width="188" height={outputHeight - 30} />
        </clipPath>
        <text y={21} fill={dataInk(PARTITION_COLORS[0])} fontWeight="600">
          P0 · {limit ? "RESULT" : "OUTPUT"} ·{" "}
          {cap === null
            ? `${count} ${count === 1 ? "row" : "rows"}`
            : `${count} / ${cap} rows`}{" "}
          · {batches.length} {batches.length === 1 ? "batch" : "batches"}
        </text>
        {!batches.length && (
          <text y={outputHeight / 2 + 14} fill={COLORS.muted}>
            {state.status === "complete"
              ? "No output rows"
              : "No batch returned yet"}
          </text>
        )}
        <g clipPath={`url(#${id})`}>
          {positions
            .filter((pos) => pos.y + pos.height > 30)
            .map((pos) =>
              drawBatch(
                `${limit ? "Result batch L" : "Merged batch M"}${pos.index + 1}`,
                pos,
              ),
            )}
        </g>
      </g>
    );
  };
  const box = (y: number, end: number) => (
    <rect
      x="10"
      y={y}
      width={width - 20}
      height={end - y}
      rx="12"
      data-surface="operator"
      data-testid="flow-operator"
      fill={COLORS.operatorSurface}
      stroke={COLORS.operatorBorder}
    />
  );
  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll">
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${height}`}
          style={{ minWidth: width * 0.88, maxWidth: width }}
          role="group"
          aria-label="SortPreservingMergeExec flow"
          textAnchor="middle"
          fontSize="13"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-in`}>
              <rect x="-94" y={inputY} width="188" height={tableHeight + 22} />
            </clipPath>
          </defs>
          {outputLane()}
          {limit && (
            <>
              {box(resultTop, limitBottom)}
              <text
                x={center}
                y={resultTop + 49}
                data-testid="merge-limit-status"
              >
                {state.skipped} skipped ·{" "}
                {limitReady > 0 && `${limitReady} ready · `}
                {state.delivered} returned
              </text>
              <g
                transform={`translate(${center} ${resultTop + 60})`}
                role="group"
                aria-label="GlobalLimit input"
              >
                {held ? (
                  drawBatch(`Merged batch M${emitted.length}`, {
                    batch: held,
                    y: 0,
                    height: batchTableHeight(held.rows.length),
                  })
                ) : (
                  <text y={tableHeight / 2 + 5} fill={COLORS.muted}>
                    No batch pending
                  </text>
                )}
              </g>
              <text
                x={center}
                y={top - 15}
                fill={dataInk(PARTITION_COLORS[0])}
                fontWeight="600"
              >
                P0 · MERGED · {returned}
                {fetch && ` / ${fetch}`}{" "}
                {returned === 1 && !fetch ? "row" : "rows"}
              </text>
              {box(sortTop, inputY)}
            </>
          )}
          {box(top, bottom)}
          {lanes.map((lane, p) => {
            const color = PARTITION_COLORS[p];
            const active = pick?.partition === p;
            const waiting = activity.waiting.includes(p);
            const upstream = limit ? run.sources[p] : run.inputs[p];
            const ended = limit ? state.sourceEnded[p] : lane.ended;
            const pending = upstream.filter((b) => b.at > time);
            const incoming = inputPositions(
              upstream,
              time,
              inputY,
              reduced,
              MOTION.flow.input,
            ).filter(
              (pos) => pos.batch.at > time && pos.y < inputY + tableHeight + 22,
            );
            return (
              <g
                key={p}
                transform={`translate(${x(p)} 0)`}
                role="group"
                aria-label={`Input partition ${p}`}
              >
                <path
                  d={`M0 ${work} L${center - x(p)} ${builder + builderHeight}`}
                  stroke={active ? color : COLORS.edge}
                  strokeWidth={active ? 2.5 : 1}
                  strokeDasharray={
                    !active && (lane.ended || waiting) ? "4 4" : undefined
                  }
                  fill="none"
                />
                <rect
                  x={-PITCH / 2 + 6}
                  y={work}
                  width={PITCH - 12}
                  height={tableHeight + 36}
                  rx="8"
                  data-surface={waiting ? "waiting" : "activity"}
                  fill={
                    waiting ? COLORS.warningSurface : COLORS.activitySurface
                  }
                  stroke={
                    active
                      ? color
                      : waiting
                        ? COLORS.warningBorder
                        : COLORS.border
                  }
                  strokeWidth={active ? 2.5 : 1}
                />
                <text
                  y={work + 21}
                  fontWeight="600"
                  data-testid="merge-lane"
                  fill={waiting ? COLORS.warning : dataInk(color)}
                >
                  P{p} · {laneStatus(state, activity, p)}
                </text>
                {lane.rows.length ? (
                  <g transform={`translate(0 ${work + 44})`}>
                    {headers}
                    {lane.rows.map((row, i) => (
                      <Row
                        key={row.v}
                        row={row}
                        partitions={partitions}
                        head={!stopped && i === 0}
                        y={25 + (i + (active ? 1 - progress : 0)) * STEP}
                      />
                    ))}
                  </g>
                ) : (
                  <text
                    y={work + tableHeight / 2 + 31}
                    fill={waiting ? COLORS.warning : COLORS.muted}
                    opacity={active && rowsPerBatch < 4 ? progress : 1}
                  >
                    {lane.ended
                      ? "End of stream"
                      : stopped
                        ? "End unknown"
                        : waiting
                          ? "Next batch or end?"
                          : "End not observed"}
                  </text>
                )}
                {limit && (
                  <SortLane
                    run={run}
                    state={state}
                    time={time}
                    p={p}
                    top={sortTop}
                  />
                )}
                <g clipPath={`url(#${clip}-in)`}>
                  {incoming.map((pos) =>
                    drawBatch(
                      `P${p} ${limit ? "source" : "input"} batch ${pos.index + 1}`,
                      pos,
                      p,
                    ),
                  )}
                </g>
                {!pending.length && (
                  <text y={inputY + tableHeight / 2 + 16} fill={COLORS.muted}>
                    {ended
                      ? "End of input"
                      : stopped
                        ? "No more demand"
                        : "No further preview"}
                  </text>
                )}
                <text y={height - 26} fill={COLORS.muted} fontSize="12">
                  {pending.length > incoming.length
                    ? `+${pending.length - incoming.length} more upstream`
                    : `${pending.length} pending ${pending.length === 1 ? "batch" : "batches"}`}
                </text>
                <text y={height - 8} fontWeight="600" fill={dataInk(color)}>
                  P{p} · {limit ? "SOURCE" : "INPUT"}
                </text>
              </g>
            );
          })}
          <text
            x={center}
            y={builder - 10}
            data-testid="merge-builder"
            fontWeight="650"
            fill={ready ? COLORS.success : COLORS.ink}
          >
            {activity.builder}
          </text>
          {building.length ? (
            <DataBatch
              x={center}
              y={builder}
              width={TABLE}
              height={builderHeight}
              kind={ready ? "record-batch" : "batch-fragment"}
              emphasis={ready ? COLORS.success : undefined}
              marker={false}
              label={`Inspect ${builderTitle}`}
              title={builderTitle}
              className="flow-token"
              onInspect={() => inspect(builderTitle, building)}
            >
              <g transform={`translate(${TABLE / 2} 17)`}>
                {headers}
                {building.map((row, i) => {
                  const travel =
                    pick && i === building.length - 1 ? 1 - progress : 0;
                  const dx = x(row.inputBatch % partitions) - center;
                  const dy = work + 69 - (builder + 42 + i * STEP);
                  return (
                    <g
                      key={row.v}
                      transform={`translate(${dx * travel} ${dy * travel})`}
                    >
                      {travel > 0 && (
                        <rect
                          x={-TABLE / 2 + 6}
                          y={9 + i * STEP}
                          width={TABLE - 10}
                          height="20"
                          rx="4"
                          fill={COLORS.batchSurface}
                        />
                      )}
                      <Row
                        row={row}
                        partitions={partitions}
                        y={25 + i * STEP}
                        picked={!!pick && i === building.length - 1}
                      />
                    </g>
                  );
                })}
              </g>
            </DataBatch>
          ) : (
            <g>
              <rect
                x={center - TABLE / 2}
                y={builder}
                width={TABLE}
                height={tableHeight}
                fill={COLORS.activitySurface}
                stroke={COLORS.border}
                rx="6"
                data-surface="activity"
              />
              <text
                x={center}
                y={builder + tableHeight / 2 + 5}
                fill={COLORS.muted}
              >
                {state.status === "complete" || stopped
                  ? "Nothing pending"
                  : "No rows selected"}
              </text>
            </g>
          )}
        </svg>
      </div>
      <svg className="sort-shared-heading" aria-hidden="true">
        {limit && (
          <>
            <text
              className="operator-title"
              x="50%"
              y={`${(100 * (resultTop + 25)) / height}%`}
              textAnchor="middle"
            >
              GlobalLimitExec · Skip {limit.skip} ·{" "}
              {limit.fetch ? `Fetch ${limit.fetch}` : "All rows"}
            </text>
            <text
              className="operator-title"
              x="50%"
              y={`${(100 * (sortTop + 25)) / height}%`}
              textAnchor="middle"
            >
              SortExec{fetch && ` (TopK) · Fetch ${fetch}`}
            </text>
          </>
        )}
        <text
          className="operator-title"
          x="50%"
          y={`${(100 * (top + 25)) / height}%`}
          textAnchor="middle"
        >
          SortPreservingMergeExec{limit && fetch && ` · Fetch ${fetch}`}
        </text>
      </svg>
    </div>
  );
};
