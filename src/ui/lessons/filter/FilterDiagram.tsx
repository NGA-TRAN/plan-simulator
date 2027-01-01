import { useEffect, useId, useState, type ReactNode } from "react";
import {
  FILTER_BATCH_TARGET,
  type buildFilterRun,
  type FilterLane,
  type FilterRow,
  type Truth,
} from "../../../core/filter.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../../presentation/colors.ts";
import {
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import { MOTION } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { InspectMark } from "../../common/Inspection.tsx";
import { inspectAction } from "../../common/inspectAction.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { bufferCaption, OutputBuffer } from "../../common/OutputBuffer.tsx";

const TOP = 188;
const MASK_TOP = TOP + 140;
const BOTTOM = MASK_TOP + 162;
const INPUT_HEIGHT = 206;
const HEIGHT = BOTTOM + INPUT_HEIGHT + 42;
const LANE_WIDTH = 380;

const verdict = {
  TRUE: [COLORS.successSurface, COLORS.success, "Keep"],
  FALSE: [COLORS.lane, COLORS.muted, "Drop"],
  UNKNOWN: [COLORS.warningSurface, COLORS.warning, "Drop"],
} as const;

/** No predicate evaluation or inference from output values in the diagram. */
export const FilterMask = ({
  rows,
  decisions,
  column = "Amount",
}: {
  rows: { id: number | string; amount: number | string | null }[];
  decisions: Truth[];
  column?: string;
}) => {
  return (
    <g textAnchor="middle">
      {["Row", column, "Predicate", "Action"].map((label, i) => (
        <text
          key={i}
          x={[68, 145, 239, 331][i]}
          y={20}
          fill={COLORS.muted}
          fontSize="12"
        >
          {label}
        </text>
      ))}
      {rows.map(({ id, amount }, i) => {
        const result = decisions[i];
        const [background, ink, action] = result
          ? verdict[result]
          : [COLORS.lane, COLORS.muted, "—"];
        return (
          <g
            key={id}
            transform={`translate(0 ${29 + i * 30})`}
            data-filter-row={id}
          >
            <rect x="35" width="330" height="28" rx="5" fill={COLORS.lane} />
            <text x="68" y="19">
              R{id}
            </text>
            <text x="145" y="19">
              {amount ?? "NULL"}
            </text>
            <rect
              x="190"
              y="3"
              width="98"
              height="22"
              rx="6"
              fill={background}
            />
            <text x="239" y="18" fontSize="12" fontWeight="600" fill={ink}>
              {result ?? "—"}
            </text>
            <text x="331" y="19" fill={ink} fontWeight="600">
              {action}
            </text>
          </g>
        );
      })}
    </g>
  );
};

type DiagramProps = {
  run: ReturnType<typeof buildFilterRun>;
  time: number;
  inspect: (content: ReactNode) => void;
};

export const FilterBufferDetails = ({ lane }: { lane: FilterLane }) => (
  <>
    <h3>{bufferCaption(lane.buffered.length, FILTER_BATCH_TARGET)}</h3>
    <DataTable columns={["id", "amount"]} rows={lane.buffered} />
    <h3>Ready to return</h3>
    <DataTable columns={["id", "amount"]} rows={lane.ready.flat()} />
    <p>
      These stages are modeled. Only batches returned by DataFusion count toward
      output.
    </p>
  </>
);

const rowIds = (rows: FilterRow[]) =>
  rows.map((row) => `R${row.id}`).join(" · ");

export const FilterDiagram = ({ run, time, inspect }: DiagramProps) => {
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
  const { lanes } = lessonSnapshot(run, time);
  const width = lanes.length * LANE_WIDTH + 20;
  return (
    <article
      className="run-card operator-card filter-diagram"
      aria-label="Filter lesson"
    >
      <div className="operator-flow-scroll">
        <svg
          className="filter-flow"
          data-lanes={lanes.length}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="group"
          aria-label="FilterExec flow"
          textAnchor="middle"
          fontSize="14"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect x="25" y="32" width="350" height={TOP - 32} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="25" y={BOTTOM} width="350" height={INPUT_HEIGHT} />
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
          {lanes.map((lane, p) => {
            const events = run.events.filter((e) => e.partition === p);
            const inputs = events.filter((e) => e.kind === "input");
            const emitted = events.filter(
              (e) => e.kind === "output" && e.at <= time,
            );
            const pending = inputs.length - lane.read;
            const incoming = inputPositions(
              inputs,
              time,
              BOTTOM,
              reduced,
            ).filter(
              ({ batch, y }) => batch.at > time && y < BOTTOM + INPUT_HEIGHT,
            );
            const outputs = outputPositions(
              emitted,
              time,
              TOP,
              MOTION.flow.output,
              reduced,
            );
            const current = run.inputs[p][lane.read - 1];
            const decisions = lane.decisions[lane.read - 1] ?? [];
            const matches = decisions.filter((d) => d === "TRUE").length;
            const returned = lane.output.flat().length;
            const hasDetails =
              lane.buffered.length > 0 || lane.ready.length > 0;
            const color = PARTITION_COLORS[p];
            const table = (
              side: "input" | "output",
              index: number,
              y: number,
              height: number,
            ) => {
              const rows =
                side === "input" ? run.inputs[p][index] : lane.output[index];
              const label = `P${p} ${side} batch ${index + 1}`;
              return (
                <DataBatch
                  key={index}
                  x={200}
                  y={y}
                  width={290}
                  height={height}
                  color={color}
                  data-flow-input={side === "input" ? label : undefined}
                  data-flow-output={side === "output" ? label : undefined}
                  className="flow-token"
                  title={label}
                  label={`Inspect ${label}`}
                  onInspect={() =>
                    inspect(
                      <>
                        <h2>{label}</h2>
                        <DataTable columns={["id", "amount"]} rows={rows} />
                      </>,
                    )
                  }
                >
                  <path d="M0 25 H290" stroke={COLORS.batchBorder} />
                  <text x="75" y="17" fontSize="12" fontWeight="600">
                    id
                  </text>
                  <text x="215" y="17" fontSize="12" fontWeight="600">
                    amount
                  </text>
                  {rows.map(({ id, amount }, i) => (
                    <g
                      key={id}
                      transform={`translate(0 ${26 + i * 22})`}
                      fontSize="13"
                    >
                      <rect
                        x="2"
                        width="286"
                        height="21"
                        fill={color}
                        fillOpacity={i % 2 ? ".12" : ".06"}
                      />
                      <text x="75" y="16">
                        R{id}
                      </text>
                      <text x="215" y="16">
                        {amount ?? "NULL"}
                      </text>
                    </g>
                  ))}
                </DataBatch>
              );
            };
            return (
              <g
                key={p}
                transform={`translate(${p * LANE_WIDTH} 0)`}
                role="group"
                aria-label={`Partition ${p}`}
              >
                <text x="200" y="22" fill={dataInk(color)} fontSize="13">
                  P{p} · EMITTED OUTPUT · {emitted.length}{" "}
                  {emitted.length === 1 ? "batch" : "batches"}
                </text>
                {!emitted.length && (
                  <text x="200" y="110" fill={COLORS.muted}>
                    {lane.ended ? "No rows passed" : "No batch returned yet"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outputs.map(
                    ({ index, y, height }) =>
                      y + height > 32 &&
                      y < TOP &&
                      table("output", index, y, height),
                  )}
                </g>
                <rect
                  x="24"
                  y={TOP + 40}
                  width="352"
                  height={BOTTOM - TOP - 54}
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={COLORS.border}
                />
                <text
                  x="200"
                  y={TOP + 62}
                  fill={dataInk(color)}
                  fontWeight="600"
                >
                  P{p} · {lane.matched} matched · {returned} returned
                </text>
                <g
                  {...(hasDetails &&
                    inspectAction(() =>
                      inspect(
                        <>
                          <h2>P{p} · Filter output buffer</h2>
                          <FilterBufferDetails lane={lane} />
                        </>,
                      ),
                    ))}
                  aria-label={
                    hasDetails ? `Inspect P${p} output buffer` : undefined
                  }
                >
                  {hasDetails && (
                    <title>Inspect P{p} buffered and ready rows</title>
                  )}
                  <text x="200" y={TOP + 83} fontSize="13" fill={COLORS.muted}>
                    {lane.ready.length
                      ? `Ready to return · ${lane.ready.map(rowIds).join(" / ")}`
                      : lane.ended
                        ? "Output ended"
                        : "No batch ready"}
                  </text>
                  <OutputBuffer
                    x={200}
                    y={TOP + 91}
                    width={330}
                    height={44}
                    held={lane.buffered.length}
                    target={FILTER_BATCH_TARGET}
                  >
                    <text x="200" y={TOP + 125} fontSize="13">
                      {rowIds(lane.buffered) ||
                        (lane.inputEnded ? "Drained" : "Empty")}
                    </text>
                  </OutputBuffer>
                  {hasDetails && (
                    <InspectMark
                      x={353}
                      y={TOP + (lane.buffered.length ? 104 : 79)}
                    />
                  )}
                </g>
                {current ? (
                  <g transform={`translate(0 ${MASK_TOP})`}>
                    <FilterMask rows={current} decisions={decisions} />
                    <text x="200" y="137" fontSize="13" fill={COLORS.muted}>
                      Batch {lane.read} ·{" "}
                      {decisions.length
                        ? `${matches} of ${current.length} pass`
                        : "Evaluating…"}
                    </text>
                  </g>
                ) : (
                  <text x="200" y={MASK_TOP + 69} fill={COLORS.muted}>
                    Waiting for input
                  </text>
                )}
                <g clipPath={`url(#${clip}-in)`}>
                  {incoming.map(({ index, y, height }) =>
                    table("input", index, y, height),
                  )}
                </g>
                {!pending && (
                  <text x="200" y={BOTTOM + 88} fill={COLORS.muted}>
                    {lane.inputEnded
                      ? "End of input"
                      : "All input batches received"}
                  </text>
                )}
                <text x="200" y={HEIGHT - 23} fontSize="12" fill={COLORS.muted}>
                  {pending > incoming.length
                    ? `+${pending - incoming.length} more upstream`
                    : `${pending} upstream ${pending === 1 ? "batch" : "batches"}`}
                </text>
                <text
                  x="200"
                  y={HEIGHT - 6}
                  fontSize="13"
                  fill={dataInk(color)}
                >
                  P{p} · UPSTREAM INPUT
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <svg className="filter-shared-heading" aria-hidden="true">
        <text
          className="operator-title"
          x="50%"
          y={`${(100 * (TOP + 26)) / HEIGHT}%`}
          textAnchor="middle"
        >
          FilterExec · {run.predicate}
        </text>
      </svg>
    </article>
  );
};
