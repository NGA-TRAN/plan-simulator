import { useEffect, useId, useState } from "react";
import type { RecordedRow } from "../../../core/datafusionRecording.ts";
import type {
  sortBufferAt,
  SortLessonRun,
} from "../../../core/sortRecording.ts";
import {
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import {
  COLORS,
  DATA_COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../../presentation/colors.ts";
import { MOTION, staggeredSortProgress } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";

type Lane = SortLessonRun["lanes"][number];
type BufferState = ReturnType<typeof sortBufferAt>;
type Props = {
  run: SortLessonRun;
  buffers: BufferState[];
  time: number;
  direction: string;
  inspectBatch: (label: string, rows: RecordedRow[], lane: Lane) => void;
};

const TOP = 166;
const INPUT_HEIGHT = 154;
const COLUMN_ROWS = 12;
const ROW_STEP = 22;
const COLUMN_WIDTH = 156;
const TABLE_WIDTH = 176;
const DECISION_HEIGHT = 66;

const headers = (
  <g fontSize="12" fill={COLORS.muted} fontWeight="600">
    <text x="-46">k</text>
    <text>v</text>
    <text x="46">From</text>
  </g>
);

/** The same three fields stay together as a row moves through the buffer. */
const Row = ({ row, lane }: { row: RecordedRow; lane: Lane }) => {
  const batch = lane.batchByValue.get(row.v!)!;
  return (
    <>
      <text x="-46" data-sort-key="" fontWeight="600">
        {row.k ?? "NULL"}
      </text>
      <text>{row.v}</text>
      <text
        x="46"
        fill={dataInk(DATA_COLORS[batch - 1])}
        fontSize="12"
        fontWeight="600"
      >
        B{batch}
      </text>
    </>
  );
};

const rowLabel = (row: RecordedRow) => `${row.k ?? "NULL"} · ${row.v}`;

function decisionLabel(decision: BufferState["latest"]) {
  if (!decision) return "Checking batch";
  if (decision.filtered)
    return `Rejected · shared cutoff ${decision.sharedCutoff ?? "NULL"}`;
  if (decision.rejected) return "Rejected · local cutoff";
  if (decision.evicted) return `Kept · evicted ${rowLabel(decision.evicted)}`;
  return "Kept";
}

function laneStatus(
  topK: boolean,
  sorted: boolean,
  received: number,
  held: number,
  returned: number,
) {
  if (!received) return sorted ? "Empty input" : "Waiting";
  if (!sorted) return topK ? "Selecting" : "Buffering";
  if (held) return "Sorted";
  if (!topK) return "All rows returned";
  return returned ? "TopK returned" : "All rejected";
}

function forwardStatus(stopped: boolean, ended: boolean, received: number) {
  if (stopped) return "Fetch reached";
  if (ended) return received ? "Input ended" : "Empty input";
  return "Pass-through";
}

const TopKDetail = ({
  lane,
  buffer,
  time,
}: {
  lane: Lane;
  buffer: BufferState;
  time: number;
}) => {
  const { latest } = buffer;
  const sorted = time >= lane.sortAt;
  const batch = lane.input.filter((f) => f.at <= time).at(-1);
  const decision =
    latest && batch && latest.at >= batch.at ? latest : undefined;
  const row = decision?.incoming ?? batch?.rows[0];
  const cutoff = latest?.cutoff;
  return (
    <g
      transform={`translate(0 ${TOP + 84})`}
      data-testid="topk-detail"
      fontSize="12"
    >
      <text fill={COLORS.muted} data-testid="topk-cutoff">
        {sorted ? "Final" : "Local"} cutoff:{" "}
        {cutoff === undefined ? "none" : (cutoff ?? "NULL")}
      </text>
      {row && !sorted ? (
        <>
          <text y="21">
            Incoming: {rowLabel(row)} · B{lane.batchByValue.get(row.v!)}
          </text>
          <text
            y="42"
            fontWeight="600"
            fill={decision?.rejected ? COLORS.warning : COLORS.ink}
          >
            {decisionLabel(decision)}
          </text>
        </>
      ) : (
        <text y="24" fill={COLORS.muted}>
          {sorted
            ? buffer.held
              ? "Recorded return order"
              : "No candidates left"
            : "Candidates · best first"}
        </text>
      )}
    </g>
  );
};

const BufferRows = ({
  lane,
  buffer,
  fetch,
  time,
  reduced,
}: {
  lane: Lane;
  buffer: BufferState;
  fetch: number | null;
  time: number;
  reduced: boolean;
}) => {
  const capacity = Math.min(fetch ?? Infinity, lane.batchByValue.size);
  const columns = Math.ceil(capacity / COLUMN_ROWS);
  const columnX = (column: number) =>
    (column - (columns - 1) / 2) * COLUMN_WIDTH;
  const x = (slot: number) => columnX(Math.floor(slot / COLUMN_ROWS));
  const y = (slot: number) => (slot % COLUMN_ROWS) * ROW_STEP;
  return (
    <g
      transform={`translate(0 ${TOP + 98 + (fetch === null ? 0 : DECISION_HEIGHT)})`}
    >
      {Array.from({ length: columns }, (_, c) => (
        <g key={c} transform={`translate(${columnX(c)} -9)`}>
          {headers}
        </g>
      ))}
      {buffer.rows.map((row, i) => {
        const output = lane.sorted.get(row.v!);
        if (output && time >= output.emittedAt) return null;
        const slot = output?.slot ?? i;
        const boundary = i + 1 === fetch && time < lane.sortAt;
        const progress = reduced
          ? Number(time >= lane.sortAt)
          : staggeredSortProgress(time - lane.sortAt, slot, lane.sorted.size);
        // Moving rows take opposite arcs so a swapping pair can be followed.
        const arc = Math.sign(slot - i) * Math.sin(progress * Math.PI) * 12;
        const left = x(i) + (x(slot) - x(i)) * progress + arc;
        const top = y(i) + (y(slot) - y(i)) * progress;
        return (
          <g
            key={row.v}
            data-sort-chip={row.v}
            transform={`translate(${left} ${top})`}
          >
            <rect
              x="-71"
              width="142"
              height="20"
              rx="5"
              fill={COLORS.lane}
              stroke={boundary ? COLORS.warning : undefined}
            />
            <g transform="translate(0 15)">
              <Row row={row} lane={lane} />
            </g>
          </g>
        );
      })}
    </g>
  );
};

export const SortDiagram = ({
  run,
  buffers,
  time,
  direction,
  inspectBatch,
}: Props) => {
  const clip = useId().replace(/:/g, "");
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [media]);
  const topK = !run.inputOrdered && run.fetch !== null;
  const maxRows = Math.min(
    run.fetch ?? Infinity,
    Math.max(...run.lanes.map((lane) => lane.batchByValue.size)),
  );
  const laneWidth =
    !run.inputOrdered && maxRows > COLUMN_ROWS
      ? 360
      : run.lanes.length === 1
        ? 284
        : topK
          ? 218
          : 190;
  const width = laneWidth * run.lanes.length + 20;
  const bottom =
    TOP +
    136 +
    (topK ? DECISION_HEIGHT : 0) +
    (run.inputOrdered
      ? 0
      : ROW_STEP * Math.min(COLUMN_ROWS, Math.max(4, maxRows)));
  const height = bottom + INPUT_HEIGHT + 46;
  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll">
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${height}`}
          style={{ minWidth: width * 0.88, maxWidth: width }}
          role="group"
          aria-label="SortExec flow"
          textAnchor="middle"
          fontSize="13"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect x="-100" y="30" width="200" height={TOP - 30} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="-100" y={bottom} width="200" height={INPUT_HEIGHT} />
            </clipPath>
          </defs>
          <rect
            x="10"
            y={TOP}
            width={width - 20}
            height={bottom - TOP}
            rx="12"
            data-surface="operator"
            data-testid="flow-operator"
            fill={COLORS.operatorSurface}
            stroke={COLORS.operatorBorder}
          />
          {run.lanes.map((lane, p) => {
            const color = PARTITION_COLORS[p];
            const emitted = lane.output.filter((f) => f.at <= time);
            const pending = lane.input.filter((f) => f.at > time);
            const received = lane.input.length - pending.length;
            const returned = emitted.reduce((n, f) => n + f.rows.length, 0);
            const buffer = buffers[p];
            const { held } = buffer;
            const sorted = time >= lane.sortAt;
            const stopped = run.inputOrdered && returned === run.fetch;
            const latest = emitted.at(-1);
            const incoming = inputPositions(
              lane.input,
              time,
              bottom,
              reduced,
              topK ? MOTION.flow.input : Infinity,
            ).filter(
              ({ batch, y }) => batch.at > time && y < bottom + INPUT_HEIGHT,
            );
            const outgoing = outputPositions(
              emitted,
              time,
              TOP,
              MOTION.flow.output,
              reduced,
            ).filter(({ y, height }) => y + height > 30 && y < TOP);
            const status = run.inputOrdered
              ? forwardStatus(stopped, sorted, received)
              : laneStatus(topK, sorted, received, held, returned);
            const table = (
              side: "input" | "output",
              { batch, index, y, height }: (typeof incoming)[number],
            ) => {
              const label = `P${p} ${side} batch ${index + 1}`;
              return (
                <DataBatch
                  key={batch.id}
                  x={0}
                  y={y}
                  width={TABLE_WIDTH}
                  height={height}
                  color={color}
                  marker={false}
                  className="flow-token"
                  data-flow-input={side === "input" ? label : undefined}
                  data-flow-output={side === "output" ? label : undefined}
                  label={`Inspect ${label}`}
                  title={label}
                  onInspect={() => inspectBatch(label, batch.rows, lane)}
                >
                  <path
                    d={`M0 25 H${TABLE_WIDTH}`}
                    stroke={COLORS.batchBorder}
                  />
                  <g transform={`translate(${TABLE_WIDTH / 2} 17)`}>
                    {headers}
                  </g>
                  {batch.rows.map((row, i) => (
                    <g
                      key={row.v}
                      transform={`translate(${TABLE_WIDTH / 2} ${42 + i * ROW_STEP})`}
                    >
                      <rect
                        x={-TABLE_WIDTH / 2 + 2}
                        y="-16"
                        width={TABLE_WIDTH - 4}
                        height="21"
                        fill={color}
                        fillOpacity={i % 2 ? ".1" : ".04"}
                      />
                      <Row row={row} lane={lane} />
                    </g>
                  ))}
                </DataBatch>
              );
            };
            return (
              <g
                key={p}
                role="group"
                aria-label={`Partition ${p}`}
                transform={`translate(${10 + (p + 0.5) * laneWidth} 0)`}
              >
                <text y="21" fill={dataInk(color)} fontWeight="600">
                  P{p} · OUTPUT · {returned} {returned === 1 ? "row" : "rows"}
                </text>
                {!emitted.length && (
                  <text y="102" fill={COLORS.muted}>
                    {sorted && !held
                      ? "No rows to return"
                      : "No batch returned yet"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outgoing.map((pos) => table("output", pos))}
                </g>
                <g
                  data-testid={
                    run.inputOrdered ? "sort-forward" : "sort-buffer"
                  }
                  data-buffered={held}
                >
                  <rect
                    x={-laneWidth / 2 + 10}
                    y={TOP + 39}
                    width={laneWidth - 20}
                    height={bottom - TOP - 51}
                    rx="8"
                    data-surface="activity"
                    fill={COLORS.activitySurface}
                    stroke={COLORS.border}
                  />
                  <text
                    y={TOP + 63}
                    fill={dataInk(color)}
                    fontWeight="600"
                    data-testid="sort-caption"
                  >
                    P{p} · {status}
                    {topK
                      ? ` · ${held}/${run.fetch}`
                      : held > 0 && ` · ${held} held`}
                  </text>
                  {topK && (
                    <TopKDetail lane={lane} buffer={buffer} time={time} />
                  )}
                  {run.inputOrdered ? (
                    <text y={TOP + 86}>
                      {latest
                        ? `B${lane.batchByValue.get(latest.ids[0])} → ${latest.rows.length} of ${lane.input[received - 1].rows.length} rows`
                        : sorted
                          ? "No batch"
                          : "Waiting for input"}
                    </text>
                  ) : held > 0 ? (
                    <BufferRows
                      lane={lane}
                      buffer={buffer}
                      fetch={run.fetch}
                      time={time}
                      reduced={reduced}
                    />
                  ) : (
                    <text
                      y={
                        (TOP + bottom) / 2 +
                        18 +
                        (topK ? DECISION_HEIGHT / 2 : 0)
                      }
                      fill={COLORS.muted}
                    >
                      {sorted
                        ? "Buffer empty"
                        : topK && received
                          ? "No candidates"
                          : "Waiting for input"}
                    </text>
                  )}
                  <text
                    y={bottom - 24}
                    fill={COLORS.muted}
                    fontSize="12"
                    data-testid="sort-peak"
                  >
                    {run.inputOrdered
                      ? "No sort buffer"
                      : `Peak: ${buffer.peak} ${topK ? "candidate" : "row"}${buffer.peak === 1 ? "" : "s"}`}
                  </text>
                </g>
                <g clipPath={`url(#${clip}-in)`}>
                  {incoming.map((pos) => table("input", pos))}
                </g>
                {!pending.length && (
                  <text y={bottom + 82} fill={COLORS.muted}>
                    {stopped
                      ? "No more demand"
                      : sorted
                        ? "End of input"
                        : "All batches received"}
                  </text>
                )}
                <text y={height - 25} fill={COLORS.muted} fontSize="12">
                  {stopped && lane.unrequested > 0
                    ? `${lane.unrequested} ${lane.unrequested === 1 ? "batch" : "batches"} not requested`
                    : pending.length > incoming.length
                      ? `+${pending.length - incoming.length} more upstream`
                      : `${pending.length} upstream ${pending.length === 1 ? "batch" : "batches"}`}
                </text>
                <text y={height - 7} fill={dataInk(color)} fontWeight="600">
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
          y={`${(100 * (TOP + 26)) / height}%`}
          textAnchor="middle"
        >
          SortExec · {direction}
        </text>
      </svg>
    </div>
  );
};
