import { useEffect, useId, useState, type ReactNode } from "react";
import type {
  MemoryScanFrame,
  TimedBatch,
} from "../../../core/memoryScanFrame.ts";
import {
  inputPositions,
  outputPositions,
  transferPositions,
} from "../../../presentation/batchFlow.ts";
import { COLORS, PARTITION_COLORS } from "../../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { inspectAction } from "../../common/inspectAction.ts";
import { InspectMark } from "../../common/Inspection.tsx";
import { OutputBuffer } from "../../common/OutputBuffer.tsx";
import type { RideFilter } from "../../../core/memoryScan.ts";

const tokenWidth = 84;
const tokenHeight = 32;
const gap = 12;
const tokenPitch = tokenHeight + gap;
const trackWidth = tokenWidth + 18;
// Leave space for three scan batches and two filter returns at rest.
const outputStart = 26;
const top = outputStart + 3 * tokenPitch + gap;
const bottom = top + 148;
const queueEnd = bottom + 3 * tokenPitch + gap;
const filterBottom = top - 144;
const filterTop = filterBottom - 142;
const filterStart = filterTop - 2 * tokenPitch - gap;
const pitch = 184;
const center = (p: number) => 8 + pitch * (p + 0.5);

function visibleReturns(
  outputs: TimedBatch[],
  time: number,
  reduced: boolean,
  consumer?: RideFilter["partitions"][number],
  transferDuration?: number,
) {
  if (!consumer) {
    // Full Plans can have overlapping returns on the same edge. Use the
    // plan's transfer window and the compact scan token's actual geometry.
    if (transferDuration !== undefined)
      return transferPositions(
        outputs,
        time,
        transferDuration,
        top,
        top - outputStart,
        () => tokenHeight,
        reduced,
      );
    return outputPositions(
      outputs,
      time,
      top,
      MOTION.scan.outputMin,
      reduced,
      tokenHeight,
      gap,
    ).filter(({ y, height }) => y + height > outputStart);
  }

  // The filter consumes each return before the next poll. Only that live
  // handoff belongs between operators, never the scan's return history.
  const batch = outputs.at(-1);
  const transfer = consumer.inFlight;
  if (!batch || !transfer || batch.id !== transfer.id) return [];
  const start = top - tokenPitch;
  const end = filterBottom - tokenHeight;
  const progress = reduced
    ? 0.4
    : progressWithin(time, batch.at, transfer.consumeAt - batch.at);
  return [{ batch, y: start + (end - start) * progress }];
}

const shortId = (id: string, edge = 5) =>
  id.length > 2 * edge + 2 ? `${id.slice(0, edge)}…${id.slice(-edge)}` : id;

const sourceIds = (ids: string[]) =>
  ids.length > 2 ? `${ids[0]}–${ids.at(-1)}` : ids.join("+");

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

const ScanFilterBuffer = ({
  filter,
  partition,
  ended,
  inspect,
}: {
  filter: RideFilter;
  partition: number;
  ended: boolean;
  inspect: (content: ReactNode) => void;
}) => {
  const { held, pending } = filter.partitions[partition];
  const open = () =>
    inspect(
      <>
        <h2>P{partition} · Filter output buffer</h2>
        <p>
          {filter.unit === "percent"
            ? `Modeled fill: ${held}% of a batch. Row count unknown.`
            : `${held} ${held === 1 ? "row" : "rows"} held toward a target of ${filter.capacity.toLocaleString("en-US")}.`}
        </p>
        <p>
          From {pending.join(", ")}. These matches have not been returned yet.
        </p>
      </>,
    );
  return (
    <g
      {...(held > 0 && inspectAction(open))}
      aria-label={held ? `Inspect P${partition} filter buffer` : undefined}
    >
      {held > 0 && (
        <title>
          Inspect P{partition} filter buffer and contributing batches
        </title>
      )}
      <OutputBuffer
        x={0}
        y={filterTop + 62}
        width={154}
        held={held}
        target={filter.capacity}
        unit={filter.unit}
      >
        <text y={filterTop + 93} fontSize="12">
          {pending.length
            ? `From ${sourceIds(pending)}`
            : ended
              ? "Drained"
              : "Empty"}
        </text>
      </OutputBuffer>
      {held > 0 && <InspectMark x={67} y={filterTop + 73} size={12} />}
    </g>
  );
};

export const MemoryScanFlow = ({
  frame,
  inspect,
  inspectBatch,
  filter,
  transferDuration,
}: {
  frame: MemoryScanFrame;
  inspect: (content: ReactNode) => void;
  /** A connected plan can supply the actual rows or grouped contributions. */
  inspectBatch?: (
    partition: number,
    batch: TimedBatch,
    pending: boolean,
  ) => void;
  filter?: RideFilter;
  /** When connected to a downstream consumer, do not park output history. */
  transferDuration?: number;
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
  const scanOutputStart = filter ? filterBottom : outputStart;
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
                  y={scanOutputStart}
                  width={trackWidth}
                  height={top - scanOutputStart}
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
                  height={filterBottom - filterTop}
                  rx="12"
                  data-surface="operator"
                  fill={COLORS.operatorSurface}
                  stroke={COLORS.operatorBorder}
                />
                {filter.partitions.map(({ batches, lastRead }, p) => {
                  const assumed = filter.unit === "percent";
                  const history = batches.map((batch) => ({
                    ...batch,
                    ids: batch.from,
                    amount:
                      batch.rows === undefined
                        ? `${batch.fillPercent}% full`
                        : `${batch.rows} rows`,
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
                          reduced || lanes[p].ended,
                          tokenHeight,
                          gap,
                        )
                          .filter(({ y, height }) => y + height > filterStart)
                          .map(({ batch, index, y }) => (
                            <DataBatch
                              key={index}
                              x={0}
                              y={y}
                              width={tokenWidth}
                              height={tokenHeight}
                              className="flow-token"
                              title={`From ${batch.from.join(" + ")} · ${batch.amount}`}
                              label={`Inspect P${p} filter output ${index + 1} · ${batch.amount}`}
                              onInspect={() =>
                                inspect(
                                  <>
                                    <h2>FilterExec · Partition {p}</h2>
                                    <p>
                                      {assumed
                                        ? `Modeled batch: ${batch.amount}. Row count unknown.`
                                        : `${batch.rows} matching rides.`}{" "}
                                      Input from {batch.from.join(" and ")}.
                                      Returned at step {batch.at}.
                                    </p>
                                  </>,
                                )
                              }
                            >
                              <TokenText
                                id={sourceIds(batch.from)}
                                rows={
                                  batch.rows === undefined
                                    ? batch.amount
                                    : `${batch.rows.toLocaleString("en-US")} rows`
                                }
                              />
                            </DataBatch>
                          ))}
                      </g>
                      <rect
                        x="-85"
                        y={filterTop + 35}
                        width="170"
                        height="98"
                        rx="8"
                        data-surface="activity"
                        fill={COLORS.activitySurface}
                      />
                      <text y={filterTop + 56} fontWeight="600">
                        P{p} · {batches.length}{" "}
                        {assumed ? "modeled" : "returned"}
                      </text>
                      <ScanFilterBuffer
                        filter={filter}
                        partition={p}
                        ended={lanes[p].ended}
                        inspect={inspect}
                      />
                      <text y={filterTop + 122} fill={COLORS.muted}>
                        {lanes[p].ended
                          ? "End of stream"
                          : lastRead
                            ? `${lastRead.id} · ${lastRead.kept}${assumed ? "%" : ""} kept`
                            : "Await input"}
                      </text>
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
                    label={`Inspect ${label}`}
                    title={label}
                    className="flow-token"
                    data-stage={stage}
                    data-batch-id={batch.id}
                    color={
                      !batch.lineage
                        ? COLORS.muted
                        : PARTITION_COLORS[
                            batch.lineage.partition % PARTITION_COLORS.length
                          ]
                    }
                    onInspect={() => {
                      if (inspectBatch)
                        return inspectBatch(p, batch, stage === "input");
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
                              : transferDuration === undefined
                                ? `Returned at step ${batch.at}.`
                                : `Returned in scan round ${batch.at}.`}
                          </p>
                        </>,
                      );
                    }}
                  >
                    <TokenText id={shortId(batch.id, 3)} rows={rows} />
                  </DataBatch>
                );
              };
              return (
                <g key={p} transform={`translate(${center(p)},0)`}>
                  {!filter && (
                    <text y="18" className="partition-label">
                      P{p} · {outputs.length} returned
                    </text>
                  )}
                  <g clipPath={`url(#${clip}-out)`}>
                    {visibleReturns(
                      outputs,
                      time,
                      reduced,
                      filter?.partitions[p],
                      transferDuration,
                    ).map(({ batch, y }) => token(batch, y, "output"))}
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
                    {filter
                      ? `${lane.read} read · ${outputs.length} returned`
                      : inputs.some((b) => b.id.length > 8)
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
                      gap,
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
