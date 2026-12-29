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

const top = 132;
const bottom = top + 148;
const height = bottom + 176;
const pitch = 184;

const shortId = (id: string) =>
  id.length > 12 ? `${id.slice(0, 5)}…${id.slice(-5)}` : id;

export const MemoryScanFlow = ({
  frame,
  inspect,
}: {
  frame: MemoryScanFrame;
  inspect: (content: ReactNode) => void;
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
  return (
    <>
      {ordering && (
        <p className="merge-decision">
          Ordered in each lane:{" "}
          {ordering.ascending.map((key) => `${key} ASC`).join(", ")}
        </p>
      )}
      <div className="sort-diagram">
        <div className="operator-flow-scroll">
          <svg
            className="sort-flow"
            viewBox={`0 0 ${width} ${height}`}
            style={{ minWidth: width * 0.9, maxWidth: width }}
            role="group"
            aria-label="Memory scan lanes"
            textAnchor="middle"
            fontSize="13"
            fill={COLORS.ink}
          >
            <defs>
              <clipPath id={`${clip}-in`}>
                <rect x="-85" y={bottom} width="170" height="118" />
              </clipPath>
              <clipPath id={`${clip}-out`}>
                <rect x="-85" y="26" width="170" height={top - 26} />
              </clipPath>
            </defs>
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
                    width={150}
                    height={48}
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
                              ? `Assigned to P${p} as ${batch.ids[0]}. Input history is unknown.`
                              : `Supplied in S${batch.lineage.partition} as ${batch.lineage.batchId}. Assigned to P${p} before execution.`}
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
                    <text x="75" y="19" fontWeight="600">
                      {shortId(batch.id)}
                    </text>
                    <text x="75" y="36" fill={COLORS.muted} fontSize="12">
                      {rows}
                    </text>
                  </DataBatch>
                );
              };
              return (
                <g key={p} transform={`translate(${8 + pitch * (p + 0.5)},0)`}>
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
                    )
                      .filter(({ y, height }) => y + height > 26)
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
                    )
                      .filter(
                        ({ batch, y }) => batch.at > time && y < bottom + 118,
                      )
                      .map(({ batch, y }) => token(batch, y, "input"))}
                  </g>
                  <text y={height - 32} fill={COLORS.muted}>
                    {inputs.length - lane.read} waiting
                  </text>
                  <text y={height - 10} className="partition-label">
                    P{p} · MEMORY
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
            y={`${(100 * (top + 26)) / height}%`}
            textAnchor="middle"
          >
            DataSourceExec
          </text>
        </svg>
      </div>
    </>
  );
};
