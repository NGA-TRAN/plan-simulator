import { useEffect, useId, useState } from "react";
import {
  BRANCH_LABELS,
  type InterleaveBatch,
  type InterleaveRun,
  type InterleaveState,
} from "../../../core/interleaveRecording.ts";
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

const PITCH = 216;
const TABLE = 186;
const TOP = 32 + (batchTableHeight(2) + 4) * 2;
const WORK_TOP = TOP + 40;
const SLOT_TOP = WORK_TOP + 42;
const BRANCH_TOP = SLOT_TOP + batchTableHeight(2) + 16;
const BOTTOM = BRANCH_TOP + 3 * 24 + 18;
const PREVIEW = batchTableHeight(2) + 14;
const HEIGHT = BOTTOM + PREVIEW + 42;

type Props = {
  run: InterleaveRun;
  state: InterleaveState;
  time: number;
  inspect: (title: string, batch: InterleaveBatch) => void;
};

export const InterleaveDiagram = ({ run, state, time, inspect }: Props) => {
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

  const width = PITCH * run.outputPartitions + 20;
  const isInterleave = run.config.mode === "interleave";
  const heading = isInterleave
    ? `InterleaveExec · preserves Hash([k], ${run.config.partitions})`
    : `UnionExec · UnknownPartitioning(${run.outputPartitions})`;

  const renderBatch = (
    batch: InterleaveBatch,
    y: number,
    stage: "input" | "received" | "output",
    index = 0,
  ) => {
    const color = PARTITION_COLORS[batch.branch];
    const branchLabel = BRANCH_LABELS[batch.branch];
    const label =
      stage === "output"
        ? `P${batch.outputPartition} output batch ${index + 1} from ${branchLabel}`
        : `P${batch.outputPartition} ${stage} batch from ${branchLabel} B${batch.number}`;
    return (
      <DataBatch
        key={`${stage}-${batch.outputPartition}-${batch.branch}-${batch.number}-${batch.at}`}
        x={0}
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
          <text x="26" y="17">
            k
          </text>
          <text x="78" y="17">
            total
          </text>
          <text x="142" y="17">
            From
          </text>
        </g>
        {batch.rows.map(({ k, total }, i) => (
          <g
            key={`${batch.branch}-${k}`}
            transform={`translate(0 ${42 + i * 22})`}
            data-row-id={`${branchLabel}-${k}`}
          >
            <rect
              x="6"
              y="-16"
              width={TABLE - 10}
              height="20"
              rx="4"
              fill={color}
              fillOpacity="0.08"
            />
            <text x="26" fontWeight="650">
              {k}
            </text>
            <text x="78">{total}</text>
            <text x="142" fontSize="12" fontWeight="600" fill={dataInk(color)}>
              {branchLabel} · B{batch.number}
            </text>
          </g>
        ))}
      </DataBatch>
    );
  };

  return (
    <div className="sort-diagram">
      <div className="operator-flow-scroll">
        <svg
          className="sort-flow"
          viewBox={`0 0 ${width} ${HEIGHT}`}
          style={{ minWidth: width * 0.88, maxWidth: width }}
          role="group"
          aria-label={`${run.operator} flow`}
          textAnchor="middle"
          fontSize="13"
          fill={COLORS.ink}
        >
          <defs>
            <clipPath id={`${clip}-out`}>
              <rect x="-100" y="32" width="200" height={TOP - 32} />
            </clipPath>
            <clipPath id={`${clip}-in`}>
              <rect x="-100" y={BOTTOM} width="200" height={PREVIEW} />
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
          <g className="sort-shared-heading">
            <text
              x={width / 2}
              y={TOP + 24}
              fontWeight="650"
              fontSize="13"
              fill={COLORS.ink}
            >
              {heading}
            </text>
          </g>

          {state.lanes.map((lane, p) => {
            const x = 10 + (p + 0.5) * PITCH;
            const contributors = run.contributors[p];
            const outputs = run.outputs[p].filter((b) => b.at <= time);
            const pendingBatches = run.inputs[p].filter((b) => b.at > time);
            const preview = inputPositions(
              run.inputs[p],
              time,
              BOTTOM,
              reduced,
              MOTION.flow.input,
            ).filter((pos) => pos.batch.at > time && pos.y < BOTTOM + PREVIEW);
            const hiddenPending = Math.max(
              0,
              pendingBatches.length - preview.length,
            );
            const current = lane.current;
            const travel =
              current && !reduced
                ? progressWithin(time, current.at, MOTION.flow.input)
                : 1;
            const activeY = SLOT_TOP + (1 - travel) * 28;
            const keysText = lane.keys.length
              ? `Keys: ${lane.keys.join(", ")}`
              : "No keys returned yet";

            return (
              <g
                key={p}
                transform={`translate(${x} 0)`}
                role="group"
                aria-label={`Output partition ${p}`}
              >
                <text y="20" fontWeight="600" data-testid="interleave-lane">
                  P{p} · {lane.returned} {lane.returned === 1 ? "row" : "rows"}
                </text>
                {!outputs.length && (
                  <text y={TOP / 2 + 16} fill={COLORS.muted} fontSize="12">
                    No batch yet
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
                    .filter((pos) => pos.y + pos.height > 32 && pos.y < TOP)
                    .map((pos) =>
                      renderBatch(pos.batch, pos.y, "output", pos.index),
                    )}
                </g>

                <rect
                  x={-TABLE / 2 - 4}
                  y={WORK_TOP}
                  width={TABLE + 8}
                  height={BOTTOM - WORK_TOP - 10}
                  rx="8"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={
                    current ? PARTITION_COLORS[current.branch] : COLORS.border
                  }
                />
                <text y={WORK_TOP + 18} fontWeight="600" fontSize="12">
                  {isInterleave
                    ? `Partition ${p}`
                    : `From ${BRANCH_LABELS[contributors[0].branch]} P${contributors[0].sourcePartition}`}
                </text>
                <text
                  y={WORK_TOP + 34}
                  fontSize="11.5"
                  fill={COLORS.muted}
                  data-testid="interleave-lane-keys"
                >
                  {keysText}
                </text>

                {current ? (
                  renderBatch(current, activeY, "received")
                ) : (
                  <text y={SLOT_TOP + 38} fontSize="12" fill={COLORS.muted}>
                    {lane.ended ? "Output ended" : "Waiting for batch"}
                  </text>
                )}

                {contributors.map((contributor, ci) => {
                  const branchState = lane.branches[ci];
                  const color = PARTITION_COLORS[contributor.branch];
                  const branchLabel = BRANCH_LABELS[contributor.branch];
                  const isActive = current?.branch === contributor.branch;
                  const status = branchState.ended
                    ? branchState.received
                      ? `Ended (${branchState.received})`
                      : "Empty"
                    : isActive
                      ? "Active"
                      : branchState.received
                        ? `Ready (${branchState.received})`
                        : "Waiting";
                  const rowY = BRANCH_TOP + ci * 24;
                  return (
                    <g
                      key={`${contributor.branch}-${contributor.sourcePartition}`}
                      transform={`translate(0 ${rowY})`}
                      data-testid="interleave-branch-status"
                    >
                      <rect
                        x={-TABLE / 2 + 4}
                        y="0"
                        width={TABLE - 8}
                        height="20"
                        rx="4"
                        fill={color}
                        fillOpacity={isActive ? "0.18" : "0.08"}
                        stroke={isActive ? color : "none"}
                      />
                      <text
                        x={-TABLE / 2 + 12}
                        y="14"
                        textAnchor="start"
                        fontSize="11.5"
                        fontWeight="600"
                        fill={dataInk(color)}
                      >
                        {branchLabel} P{contributor.sourcePartition}
                      </text>
                      <text
                        x={TABLE / 2 - 12}
                        y="14"
                        textAnchor="end"
                        fontSize="11.5"
                        fill={COLORS.ink}
                      >
                        {status}
                      </text>
                    </g>
                  );
                })}

                <g clipPath={`url(#${clip}-in)`}>
                  {preview.map((pos) => renderBatch(pos.batch, pos.y, "input"))}
                </g>
                {!pendingBatches.length ? (
                  <text
                    y={BOTTOM + PREVIEW / 2}
                    fontSize="12"
                    fill={COLORS.muted}
                  >
                    {lane.branches.every((b) => b.ended)
                      ? "All inputs ended"
                      : "No further batches"}
                  </text>
                ) : (
                  hiddenPending > 0 && (
                    <text
                      y={BOTTOM + PREVIEW + 18}
                      fontSize="11.5"
                      fill={COLORS.muted}
                    >
                      +{hiddenPending}{" "}
                      {hiddenPending === 1 ? "more batch" : "more batches"}
                    </text>
                  )
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
