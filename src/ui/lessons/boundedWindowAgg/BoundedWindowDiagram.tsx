import { useEffect, useId, useState, type ReactNode } from "react";
import type {
  BoundedWindowRunResult,
  RetainedState,
  WindowInputRow,
  WindowOutputRow,
} from "../../../core/boundedWindowAggRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import {
  COLORS,
  dataInk,
  PARTITION_COLORS,
} from "../../../presentation/colors.ts";
import { MOTION } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { DataTable } from "../../common/OperatorFrame.tsx";

const TOP = 210;
const BOTTOM = TOP + 276;
const INPUT_HEIGHT = 206;
const HEIGHT = BOTTOM + INPUT_HEIGHT + 44;
const LANE_WIDTH = 420;
const CENTER_X = 210;
const BATCH_WIDTH = 330;

function retainedBanner(
  retained: RetainedState,
  ended: boolean,
  readBatches: number,
) {
  if (retained.kind === "sliding") {
    const noun = retained.rows.length === 1 ? "row" : "rows";
    return {
      fill: COLORS.accentSurface,
      stroke: COLORS.accentBorder,
      ink: COLORS.accent,
      title: `Retained sliding buffer · group ${retained.grp}`,
      detail: `Keeping ${retained.rows.length} preceding ${noun}: ${retained.rows.map((r) => `${r.id}(${r.val ?? "NULL"})`).join(", ")}`,
    };
  }
  if (retained.kind === "running") {
    return {
      fill: COLORS.successSurface,
      stroke: COLORS.successBorder,
      ink: COLORS.success,
      title: `Running accumulator · group ${retained.grp}`,
      detail: `sum = ${retained.sum ?? "NULL"} (${retained.count} rows) · 0 past rows buffered`,
    };
  }
  if (retained.kind === "lookahead") {
    const ctx = retained.context.length
      ? ` · prev: ${retained.context.map((r) => r.id).join(", ")}`
      : "";
    return {
      fill: COLORS.warningSurface,
      stroke: COLORS.warningBorder,
      ink: COLORS.warning,
      title: `Waiting for 1 FOLLOWING · group ${retained.grp}`,
      detail: `Held: ${retained.waiting.map((r) => r.id).join(", ")}${ctx}`,
    };
  }
  return {
    fill: COLORS.lane,
    stroke: COLORS.border,
    ink: COLORS.muted,
    title: ended
      ? "Stream complete · partition state pruned"
      : readBatches === 0
        ? "No buffered state yet"
        : "Partition state pruned",
    detail: ended
      ? "All rows emitted before or at end of input"
      : "Sorted input lets BoundedWindowAggExec drop closed groups",
  };
}

const WindowWorkTable = ({
  rows,
  mode,
}: {
  rows: readonly (WindowInputRow | WindowOutputRow)[];
  mode: "reading" | "emitted";
}) => (
  <g textAnchor="middle">
    {["Row", "Val", "Frame", "Sum"].map((label, i) => (
      <text
        key={label}
        x={[62, 118, 224, 344][i]}
        y={16}
        fill={i === 3 ? COLORS.computed : COLORS.muted}
        fontSize="12"
        fontWeight={i === 3 ? "600" : undefined}
      >
        {label}
      </text>
    ))}
    {rows.slice(0, 4).map((row, i) => {
      const output = "winSum" in row ? row : null;
      return (
        <g
          key={row.id}
          transform={`translate(0 ${24 + i * 26})`}
          data-window-row={row.id}
        >
          <rect x="30" width="360" height="23" rx="5" fill={COLORS.lane} />
          <text x="62" y="16" fontSize="13" fontWeight="600">
            {row.id}
          </text>
          <text x="118" y="16" fontSize="13">
            {row.val ?? "NULL"}
          </text>
          <text x="224" y="16" fontSize="12" fill={COLORS.muted}>
            {mode === "emitted" && output
              ? output.frameIds.join(", ")
              : "Evaluating frame…"}
          </text>
          {mode === "emitted" && output ? (
            <>
              <rect
                x="306"
                y="2"
                width="76"
                height="19"
                rx="5"
                fill={COLORS.computedSurface}
                stroke={COLORS.computedBorder}
              />
              <text
                x="344"
                y="16"
                fontSize="13"
                fontWeight="600"
                fill={COLORS.computed}
              >
                {output.winSum ?? "NULL"}
              </text>
            </>
          ) : (
            <text x="344" y="16" fontSize="12" fill={COLORS.muted}>
              —
            </text>
          )}
        </g>
      );
    })}
  </g>
);

type DiagramProps = {
  run: BoundedWindowRunResult;
  time: number;
  inspect: (content: ReactNode) => void;
};

export const BoundedWindowDiagram = ({ run, time, inspect }: DiagramProps) => {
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
      aria-label="BoundedWindowAggExec lesson"
      data-testid="bounded-window-lesson"
    >
      <div className="operator-flow-scroll">
        <svg
          className="bounded-window-flow"
          data-lanes={lanes.length}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="group"
          aria-label="BoundedWindowAggExec flow"
          textAnchor="middle"
          fontSize="14"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect x="20" y="34" width="380" height={TOP - 34} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="20" y={BOTTOM} width="380" height={INPUT_HEIGHT} />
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
            const laneEvents = run.events.filter((e) => e.partition === p);
            const inputs = laneEvents.filter((e) => e.kind === "input");
            const emitted = laneEvents.filter(
              (e) => e.kind === "output" && e.at <= time,
            );
            const latestLaneEvent = laneEvents
              .filter((e) => e.at <= time)
              .at(-1);
            const pending = inputs.length - lane.readBatches;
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
            const color = PARTITION_COLORS[p];
            const showReading =
              latestLaneEvent?.kind === "input" && lane.latestInput.length > 0;
            const tableRows = showReading
              ? lane.latestInput
              : lane.latestOutput;
            const tableMode = showReading ? "reading" : "emitted";
            const banner = retainedBanner(
              lane.retained,
              lane.ended,
              lane.readBatches,
            );

            const renderInputBatch = (
              index: number,
              y: number,
              height: number,
            ) => {
              const rows = run.inputs[p][index];
              const label = `P${p} input batch ${index + 1}`;
              return (
                <DataBatch
                  key={`in-${index}`}
                  x={CENTER_X}
                  y={y}
                  width={BATCH_WIDTH}
                  height={height}
                  color={color}
                  data-flow-input={label}
                  marker={false}
                  className="flow-token"
                  title={label}
                  label={`Inspect ${label}`}
                  onInspect={() =>
                    inspect(
                      <>
                        <h2>{label}</h2>
                        <DataTable columns={["grp", "ts", "val"]} rows={rows} />
                      </>,
                    )
                  }
                >
                  <path
                    d={`M0 25 H${BATCH_WIDTH}`}
                    stroke={COLORS.batchBorder}
                  />
                  <text x="64" y="17" fontSize="12" fontWeight="600">
                    row
                  </text>
                  <text x="165" y="17" fontSize="12" fontWeight="600">
                    grp · ts
                  </text>
                  <text x="272" y="17" fontSize="12" fontWeight="600">
                    val
                  </text>
                  {rows.map((row, i) => (
                    <g
                      key={row.id}
                      transform={`translate(0 ${26 + i * 22})`}
                      fontSize="13"
                      data-row-id={row.id}
                    >
                      <rect
                        x="2"
                        width={BATCH_WIDTH - 4}
                        height="21"
                        fill={color}
                        fillOpacity={i % 2 ? ".12" : ".06"}
                      />
                      <text x="64" y="16" fontWeight="600">
                        {row.id}
                      </text>
                      <text x="165" y="16">
                        {row.grp} · {row.ts}
                      </text>
                      <text x="272" y="16">
                        {row.val ?? "NULL"}
                      </text>
                    </g>
                  ))}
                </DataBatch>
              );
            };

            const renderOutputBatch = (
              index: number,
              y: number,
              height: number,
            ) => {
              const rows = lane.output[index];
              const label = `P${p} output batch ${index + 1}`;
              return (
                <DataBatch
                  key={`out-${index}`}
                  x={CENTER_X}
                  y={y}
                  width={BATCH_WIDTH}
                  height={height}
                  color={color}
                  data-flow-output={label}
                  marker={false}
                  className="flow-token"
                  title={label}
                  label={`Inspect ${label}`}
                  onInspect={() =>
                    inspect(
                      <>
                        <h2>{label}</h2>
                        <DataTable
                          columns={["id", "grp", "ts", "val", "frame", "sum"]}
                          rows={rows.map((row) => ({
                            id: row.id,
                            grp: row.grp,
                            ts: row.ts,
                            val: row.val,
                            frame: row.frameIds.join(", "),
                            sum: row.winSum,
                          }))}
                        />
                      </>,
                    )
                  }
                >
                  <path
                    d={`M0 25 H${BATCH_WIDTH}`}
                    stroke={COLORS.batchBorder}
                  />
                  <text x="60" y="17" fontSize="12" fontWeight="600">
                    row
                  </text>
                  <text x="160" y="17" fontSize="12" fontWeight="600">
                    val
                  </text>
                  <text
                    x="270"
                    y="17"
                    fontSize="12"
                    fontWeight="600"
                    fill={COLORS.computed}
                  >
                    win_sum
                  </text>
                  {rows.map((row, i) => (
                    <g
                      key={row.id}
                      transform={`translate(0 ${26 + i * 22})`}
                      fontSize="13"
                      data-row-id={row.id}
                    >
                      <rect
                        x="2"
                        width={BATCH_WIDTH - 4}
                        height="21"
                        fill={color}
                        fillOpacity={i % 2 ? ".12" : ".06"}
                      />
                      <rect
                        x="216"
                        width="110"
                        height="21"
                        fill={COLORS.computedSurface}
                      />
                      <text x="60" y="16" fontWeight="600">
                        {row.id}
                      </text>
                      <text x="160" y="16">
                        {row.val ?? "NULL"}
                      </text>
                      <text
                        x="270"
                        y="16"
                        fontWeight="600"
                        fill={COLORS.computed}
                      >
                        {row.winSum ?? "NULL"}
                      </text>
                    </g>
                  ))}
                </DataBatch>
              );
            };

            return (
              <g
                key={p}
                transform={`translate(${p * LANE_WIDTH + 10} 0)`}
                role="group"
                aria-label={`Partition ${p}`}
              >
                <text x={CENTER_X} y="22" fill={dataInk(color)} fontSize="13">
                  P{p} · EMITTED OUTPUT · {emitted.length}{" "}
                  {emitted.length === 1 ? "batch" : "batches"} ·{" "}
                  {lane.emittedRows} {lane.emittedRows === 1 ? "row" : "rows"}
                </text>
                {!emitted.length && (
                  <text x={CENTER_X} y="118" fill={COLORS.muted}>
                    {lane.ended ? "No rows emitted" : "No batch emitted yet"}
                  </text>
                )}
                <g clipPath={`url(#${clip}-out)`}>
                  {outputs.map(
                    ({ index, y, height }) =>
                      y + height > 34 &&
                      y < TOP &&
                      renderOutputBatch(index, y, height),
                  )}
                </g>

                <rect
                  x="20"
                  y={TOP + 38}
                  width="380"
                  height="224"
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={COLORS.border}
                />
                <text
                  x={CENTER_X}
                  y={TOP + 59}
                  fill={dataInk(color)}
                  fontWeight="600"
                  fontSize="13"
                >
                  P{p} · {lane.readRows} in · {lane.emittedRows} out
                  {lane.closedGroups.length
                    ? ` · pruned ${lane.closedGroups.join(", ")}`
                    : ""}
                </text>

                {tableRows.length > 0 ? (
                  <g transform={`translate(0 ${TOP + 66})`}>
                    <WindowWorkTable rows={tableRows} mode={tableMode} />
                  </g>
                ) : (
                  <text x={CENTER_X} y={TOP + 132} fill={COLORS.muted}>
                    Waiting for sorted input
                  </text>
                )}

                <g
                  transform={`translate(30 ${TOP + 206})`}
                  data-testid={`retained-state-p${p}`}
                >
                  <rect
                    width="360"
                    height="46"
                    rx="6"
                    fill={banner.fill}
                    stroke={banner.stroke}
                  />
                  <text
                    x="180"
                    y="18"
                    fontSize="12"
                    fontWeight="600"
                    fill={banner.ink}
                  >
                    {banner.title}
                  </text>
                  <text x="180" y="36" fontSize="12" fill={COLORS.ink}>
                    {banner.detail}
                  </text>
                </g>

                <g clipPath={`url(#${clip}-in)`}>
                  {incoming.map(({ index, y, height }) =>
                    renderInputBatch(index, y, height),
                  )}
                </g>
                {!pending && (
                  <text x={CENTER_X} y={BOTTOM + 92} fill={COLORS.muted}>
                    {lane.inputEnded
                      ? "End of sorted input"
                      : "All sorted batches received"}
                  </text>
                )}
                <text
                  x={CENTER_X}
                  y={HEIGHT - 24}
                  fontSize="12"
                  fill={COLORS.muted}
                >
                  {pending > incoming.length
                    ? `+${pending - incoming.length} more upstream`
                    : `${pending} upstream sorted ${pending === 1 ? "batch" : "batches"}`}
                </text>
                <text
                  x={CENTER_X}
                  y={HEIGHT - 6}
                  fontSize="13"
                  fill={dataInk(color)}
                >
                  P{p} · UPSTREAM SORTED INPUT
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
          y={`${(100 * (TOP + 24)) / HEIGHT}%`}
          textAnchor="middle"
        >
          BoundedWindowAggExec · {run.frameLabel}
        </text>
      </svg>
    </article>
  );
};
