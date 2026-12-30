import { useEffect, useId, useState, type ReactNode } from "react";
import type {
  MemoryScanFrame,
  TimedBatch,
} from "../../../core/memoryScanFrame.ts";
import {
  inputPositions,
  outputPositions,
} from "../../../presentation/batchFlow.ts";
import { COLORS, PARTITION_COLORS } from "../../../presentation/colors.ts";
import { MOTION } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import type { RideFilter } from "../../../core/memoryScan.ts";

const tokenWidth = 84;
const tokenHeight = 32;
const trackWidth = tokenWidth + 18;
// Leave space for three scan batches and two filter returns at rest.
const outputStart = 26;
const top = 138;
const bottom = top + 148;
const queueEnd = bottom + 136;
const filterTop = -104;
const filterStart = filterTop - 76;
const pitch = 184;
const center = (p: number) => 8 + pitch * (p + 0.5);

const shortId = (id: string, edge = 5) =>
  id.length > 2 * edge + 2 ? `${id.slice(0, edge)}…${id.slice(-edge)}` : id;

const TokenText = ({ id, rows }: { id: string; rows: string }) => (
  <>
    <text
      x={tokenWidth / 2}
      y="13"
      fontSize={id.length > 7 ? 10 : 12}
      fontWeight="600"
    >
      {id}
    </text>
    <text
      x={tokenWidth / 2}
      y="26"
      fill={COLORS.muted}
      fontSize="10.5"
      textLength={rows.length > 12 ? tokenWidth - 16 : undefined}
      lengthAdjust="spacingAndGlyphs"
    >
      {rows}
    </text>
  </>
);

export const MemoryScanFlow = ({
  frame,
  inspect,
  filter,
}: {
  frame: MemoryScanFrame;
  inspect: (content: ReactNode) => void;
  filter?: RideFilter;
}) => {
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
  const { lanes, ordering, time } = frame;
  const width = lanes.length * pitch + 16;
  const trackStart = filter ? filterStart : outputStart;
  const offset = filter ? 8 - filterStart : 0;
  const height = queueEnd + 52 + offset;
  return (
    <>
      {ordering && (
        <p className="merge-decision">
          Ordered in each partition:{" "}
          {ordering.ascending.map((key) => `${key} ASC`).join(", ")}
        </p>
      )}
      <div className="sort-diagram">
        <div className="operator-flow-scroll">
          <svg
            className="sort-flow"
            viewBox={`0 ${-offset} ${width} ${height}`}
            style={{ minWidth: width * 0.9, maxWidth: width }}
            role="group"
            aria-label="Memory scan partitions and output streams"
            textAnchor="middle"
            fontSize="13"
            fill={COLORS.ink}
          >
            <defs>
              <clipPath id={`${clip}-in`}>
                <rect
                  x={-trackWidth / 2}
                  y={bottom}
                  width={trackWidth}
                  height={queueEnd - bottom}
                />
              </clipPath>
              <clipPath id={`${clip}-out`}>
                <rect
                  x={-trackWidth / 2}
                  y={outputStart}
                  width={trackWidth}
                  height={top - outputStart}
                />
              </clipPath>
              <clipPath id={`${clip}-filter`}>
                <rect
                  x={-trackWidth / 2}
                  y={filterStart}
                  width={trackWidth}
                  height={filterTop - filterStart}
                />
              </clipPath>
            </defs>
            {lanes.map((_, p) => (
              <rect
                key={p}
                x={center(p) - trackWidth / 2}
                y={trackStart}
                width={trackWidth}
                height={queueEnd - trackStart}
                rx="10"
                fill={COLORS.lane}
              />
            ))}
            {filter && (
              <>
                <rect
                  x="8"
                  y={filterTop}
                  width={width - 16}
                  height="98"
                  rx="12"
                  data-surface="operator"
                  fill={COLORS.operatorSurface}
                  stroke={COLORS.operatorBorder}
                />
                {filter.partitions.map(({ batches, held }, p) => {
                  const history = batches.map((batch) => ({
                    ...batch,
                    ids: batch.from,
                  }));
                  return (
                    <g
                      key={p}
                      transform={`translate(${center(p)},0)`}
                      data-filter-partition={p}
                    >
                      <g clipPath={`url(#${clip}-filter)`}>
                        {outputPositions(
                          history,
                          time,
                          filterTop,
                          MOTION.scan.outputMin,
                          reduced,
                          tokenHeight,
                        )
                          .filter(({ y, height }) => y + height > filterStart)
                          .map(({ batch, index, y }) => (
                            <DataBatch
                              key={index}
                              x={0}
                              y={y}
                              width={tokenWidth}
                              height={tokenHeight}
                              marker={false}
                              className="flow-token"
                              title={`From ${batch.from.join(" + ")} · ${batch.rows} rows`}
                              label={`Inspect P${p} filter output ${index + 1} · ${batch.rows} rows`}
                              onInspect={() =>
                                inspect(
                                  <>
                                    <h2>FilterExec · Partition {p}</h2>
                                    <p>
                                      {batch.rows} even ride IDs from{" "}
                                      {batch.from.join(" and ")}. Returned at
                                      step {batch.at}.
                                    </p>
                                  </>,
                                )
                              }
                            >
                              <TokenText
                                id={batch.from.join("+")}
                                rows={`${batch.rows.toLocaleString("en-US")} rows`}
                              />
                            </DataBatch>
                          ))}
                      </g>
                      <rect
                        x="-85"
                        y="-69"
                        width="170"
                        height="54"
                        rx="8"
                        data-surface="activity"
                        fill={COLORS.activitySurface}
                      />
                      <text y="-48" fontWeight="600">
                        P{p} · {batches.length} returned
                      </text>
                      <text y="-27">{held} rows held</text>
                    </g>
                  );
                })}
              </>
            )}
            <rect
              x="8"
              y={top}
              width={width - 16}
              height={bottom - top}
              rx="12"
              data-surface="operator"
              fill={COLORS.operatorSurface}
              stroke={COLORS.operatorBorder}
            />
            {lanes.map((lane, p) => {
              const { inputs, outputs } = lane;
              const latest = outputs.at(-1);
              const token = (
                batch: TimedBatch,
                y: number,
                stage: "input" | "output",
              ) => {
                const rows =
                  batch.rows === undefined
                    ? "Rows unknown"
                    : `${batch.rows.toLocaleString("en-US")} rows`;
                const label = `P${p} ${stage} ${batch.id} · ${rows}`;
                return (
                  <DataBatch
                    key={batch.id}
                    x={0}
                    y={y}
                    width={tokenWidth}
                    height={tokenHeight}
                    marker={batch.id.length <= 5}
                    label={`Inspect ${label}`}
                    title={label}
                    className="flow-token"
                    data-stage={stage}
                    color={
                      !batch.lineage
                        ? undefined
                        : PARTITION_COLORS[
                            batch.lineage.partition % PARTITION_COLORS.length
                          ]
                    }
                    onInspect={() =>
                      inspect(
                        <>
                          <h2>{label}</h2>
                          <p>
                            {!batch.lineage
                              ? `Assigned to scan partition ${p} as ${batch.ids[0]}. Input history is unknown.`
                              : `Input partition ${batch.lineage.partition} · ${batch.lineage.batchId}. Assigned to scan partition ${p} before execution.`}
                          </p>
                          <p>
                            {stage === "input"
                              ? "Not yet read."
                              : `Returned at step ${batch.at}.`}
                          </p>
                        </>,
                      )
                    }
                  >
                    <TokenText id={shortId(batch.id, 3)} rows={rows} />
                  </DataBatch>
                );
              };
              return (
                <g key={p} transform={`translate(${center(p)},0)`}>
                  <text y="18" className="partition-label">
                    P{p} · {outputs.length} returned
                  </text>
                  <g clipPath={`url(#${clip}-out)`}>
                    {outputPositions(
                      outputs,
                      time,
                      top,
                      MOTION.scan.outputMin,
                      reduced,
                      tokenHeight,
                    )
                      .filter(({ y, height }) => y + height > outputStart)
                      .map(({ batch, y }) => token(batch, y, "output"))}
                  </g>
                  <rect
                    x="-85"
                    y={top + 42}
                    width="170"
                    height="94"
                    rx="8"
                    data-surface="activity"
                    fill={COLORS.activitySurface}
                  />
                  <text y={top + 64} fontWeight="600">
                    P{p} · {inputs.length} assigned
                  </text>
                  <text y={top + 88} fill={COLORS.muted}>
                    {inputs.some((b) => b.id.length > 8)
                      ? `${lane.read} read`
                      : inputs.length > 1
                        ? `${inputs[0].id} – ${inputs.at(-1)!.id}`
                        : (inputs[0]?.id ?? "Empty input")}
                  </text>
                  <text y={top + 117} fontWeight="600">
                    {lane.ended
                      ? "End of stream"
                      : lane.read > 0 &&
                          inputs[lane.read - 1].id !== latest?.ids[0]
                        ? "Await return"
                        : latest
                          ? `Returned ${shortId(latest.id)}`
                          : "Await first poll"}
                  </text>
                  <g clipPath={`url(#${clip}-in)`}>
                    {inputPositions(
                      inputs,
                      time,
                      bottom,
                      reduced || inputs[lane.read]?.at === Infinity,
                      MOTION.flow.input,
                      tokenHeight,
                    )
                      .filter(({ batch, y }) => batch.at > time && y < queueEnd)
                      .map(({ batch, y }) => token(batch, y, "input"))}
                  </g>
                  <text y={queueEnd + 20} fill={COLORS.muted}>
                    {inputs.length - lane.read} waiting
                  </text>
                  <text y={queueEnd + 42} className="partition-label">
                    Scan partition {p}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <svg className="sort-shared-heading" aria-hidden="true">
          {filter && (
            <text
              className="operator-title"
              x="50%"
              y={`${(100 * (offset + filterTop + 24)) / height}%`}
              textAnchor="middle"
            >
              FilterExec
            </text>
          )}
          <text
            className="operator-title"
            x="50%"
            y={`${(100 * (offset + top + 26)) / height}%`}
            textAnchor="middle"
          >
            DataSourceExec
          </text>
        </svg>
      </div>
    </>
  );
};
