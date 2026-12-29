import { DataBatch } from "../../common/DataBatch.tsx";
import { MOTION } from "../../../presentation/motion.ts";
import { COLORS } from "../../../presentation/colors.ts";
import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { bufferPermitCost, bufferUsage } from "../../../core/buffer.ts";
import type { BufferMachine } from "../../../core/buffer.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import type { SmallBatch } from "../../../core/lessonTrace.ts";
import { FLOW_COLORS } from "../../common/OperatorFlow.tsx";
import { bufferActivity } from "./bufferPresentation.ts";

const TOP = 135;
const BOTTOM = 558;
const INPUT_BOTTOM = 710;
const QUEUE_TOP = 280;
const ROW_STEP = 19;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

const Batch = ({
  batch,
  x,
  y,
  width,
  color,
  where,
  inspect,
  front = false,
  active = false,
  opacity = 1,
}: {
  batch: SmallBatch;
  x: number;
  y: number;
  width: number;
  color: string;
  where: string;
  inspect: (content: ReactNode) => void;
  front?: boolean;
  active?: boolean;
  opacity?: number;
}) => {
  const open = () =>
    inspect(
      <>
        <h2>{batch.id}</h2>
        <p>
          {where} · {batch.rows} rows · {batch.bytes} B (declared size).
        </p>
        <p>Buffer preserves this batch&apos;s identity, rows and FIFO order.</p>
      </>,
    );
  const queued = where === "queued";
  return (
    <DataBatch
      x={x}
      y={y}
      width={width}
      height={queued ? 17 : 24}
      color={color}
      emphasis={active ? COLORS.accent : front ? COLORS.success : undefined}
      opacity={opacity}
      label={`Inspect ${where} ${batch.id}`}
      title={`${batch.id}: ${batch.rows} rows, ${batch.bytes} declared bytes. ${where}.`}
      className="flow-token"
      data-buffer-batch={batch.id}
      data-buffer-front={front}
      onInspect={open}
    >
      <text
        x={width / 2}
        y={queued ? 12 : 16}
        textAnchor="middle"
        fill={COLORS.ink}
        fontSize="10"
      >
        {batch.id} · {batch.bytes} B
      </text>
    </DataBatch>
  );
};

/** Byte permits and FIFO flow, drawn from the same trace as the inspector. */
export const BufferDiagram = ({
  run,
  time,
  inspect,
}: {
  run: BufferMachine;
  time: number;
  inspect: (content: ReactNode) => void;
}) => {
  const id = useId().replace(/:/g, "");
  const [reduced, setReduced] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const state = lessonSnapshot(run, time);
  const config = run.config;
  const laneWidth = 540 / config.partitions;
  const cardWidth = Math.min(220, laneWidth - 20);
  const batchWidth = Math.min(180, laneWidth - 46);
  const input = run.events.filter((event) => event.kind === "fetched");
  const output = run.events.filter((event) => event.kind === "output");
  return (
    <div className="operator-flow-scroll">
      <svg
        className="operator-flow buffer-flow"
        viewBox="0 0 600 746"
        role="group"
        aria-label="BufferExec flow"
        data-lanes={config.partitions}
      >
        <defs>
          <clipPath id={`${id}-out`}>
            <rect x="24" y="25" width="552" height={TOP - 25} />
          </clipPath>
          <clipPath id={`${id}-in`}>
            <rect
              x="24"
              y={BOTTOM}
              width="552"
              height={INPUT_BOTTOM - BOTTOM}
            />
          </clipPath>
          <clipPath id={`${id}-held`}>
            <rect x="24" y="482" width="552" height="28" />
          </clipPath>
        </defs>
        <text x="28" y="20" className="diagram-label">
          RETURNED BATCHES
        </text>
        <rect
          x="24"
          y={TOP}
          width="552"
          height={BOTTOM - TOP}
          rx="12"
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
          data-testid="flow-operator"
        />
        <text x="300" y="163" textAnchor="middle" className="operator-title">
          BufferExec
        </text>
        <text
          x="300"
          y="185"
          textAnchor="middle"
          className="repartition-mode-badge"
        >
          {config.capacity} B CAPACITY PER PARTITION
        </text>
        {state.queues.map((queue, p) => {
          const x = 30 + laneWidth * (p + 0.5);
          const color = FLOW_COLORS[p];
          const activity = bufferActivity(run, time, p);
          const usage = bufferUsage(state, config, p);
          const held = state.inFlight[p];
          const stopped =
            state.status === "failed" || state.status === "cancelled";
          const drained = state.inputEnded[p] && queue.length === 0 && !held;
          const motion =
            activity.transition && !reduced
              ? clamp((time - activity.transition.at) / MOTION.buffer.dequeue)
              : 1;
          const previousQueue = activity.transition?.before ?? [];
          const previousFront = previousQueue.findIndex(
            (batch) => batch.id === queue[0]?.id,
          );
          const removedFront =
            previousFront < 0 ? previousQueue.length : previousFront;
          const firstUnfetched = input.filter(
            (e) => e.partition === p && e.at > time,
          )[0];
          const progress =
            !reduced && firstUnfetched
              ? clamp(
                  (time - (firstUnfetched.at - config.producerDelay)) /
                    config.producerDelay,
                )
              : 0;
          const outputs = output
            .filter(
              (e) =>
                e.partition === p &&
                e.at <= time &&
                time < e.at + MOTION.buffer.output,
            )
            .slice(reduced ? -2 : 0);
          const admittedIndex = queue.findIndex(
            (b) => b.id === activity.queued?.batch.id,
          );
          const enqueuePhase = activity.queued
            ? clamp((time - activity.queued.at) / MOTION.buffer.enqueue)
            : 0;
          const releasePhase = activity.returned
            ? clamp((time - activity.returned.at) / MOTION.buffer.receipt)
            : 0;
          const consumer = stopped
            ? "Stopped"
            : activity.returned
              ? `${activity.returned.batch.id} out · releases ${activity.returned.released} B`
              : drained
                ? "Stream drained"
                : activity.consumerPending
                  ? "Waiting for data"
                  : time < config.consumerStart
                    ? `First poll at ${config.consumerStart}u`
                    : "Between polls";
          const producer = stopped
            ? "Stopped"
            : state.waiting[p]
              ? "Waiting for permits"
              : state.inputEnded[p]
                ? "Upstream ended"
                : "Reading ahead";
          return (
            <g key={p} data-buffer-partition={p}>
              <text x={x} y="204" className="buffer-flow-heading">
                P{p}
              </text>
              <path
                d={`M${x - cardWidth / 2} 495 H${x - cardWidth / 2 - 4} V412 H${x - cardWidth / 2} M${x - cardWidth / 2 - 7} 418 l3-4 3 4`}
                fill="none"
                stroke={COLORS.edge}
                strokeWidth="1.2"
              />
              {state.waiting[p] && (
                <path
                  d={`M${x - cardWidth / 2 - 7} 440 h6`}
                  stroke={COLORS.warning}
                  strokeWidth="3"
                />
              )}
              <rect
                x={x - cardWidth / 2}
                y="214"
                width={cardWidth}
                height="34"
                rx="6"
                fill={
                  activity.returned
                    ? COLORS.successSurface
                    : COLORS.activitySurface
                }
                stroke={
                  activity.returned ? COLORS.successBorder : COLORS.border
                }
              />
              <text x={x} y="226" className="buffer-flow-heading">
                Consumer
              </text>
              <text
                x={x}
                y="240"
                className="buffer-flow-detail"
                data-buffer-consumer="true"
              >
                {consumer}
              </text>
              <path
                d={`M${x} 258 V249 m-3 4 3-4 3 4`}
                fill="none"
                stroke={COLORS.edge}
              />
              <rect
                x={x - cardWidth / 2}
                y="258"
                width={cardWidth}
                height="162"
                rx="7"
                data-surface="activity"
                fill={COLORS.activitySurface}
                stroke={COLORS.border}
              />
              <text
                x={x}
                y="272"
                className="buffer-flow-heading"
                data-buffer-queue-summary="true"
              >
                FIFO · {queue.length} {queue.length === 1 ? "batch" : "batches"}{" "}
                · {usage.queuedBytes} B
              </text>
              {queue.length === 0 && (
                <text x={x} y="330" className="buffer-flow-detail">
                  {drained ? "Queue drained" : "Queue empty"}
                </text>
              )}
              {queue.map((batch, index) => {
                const before =
                  activity.transition?.before.findIndex(
                    (b) => b.id === batch.id,
                  ) ?? -1;
                const position =
                  before >= 0
                    ? before + (index - before) * motion
                    : index + (1 - motion) * (removedFront || 0.4);
                return (
                  <g key={batch.id} data-buffer-queued={batch.id}>
                    <Batch
                      key={batch.id}
                      batch={batch}
                      x={x}
                      y={QUEUE_TOP + position * ROW_STEP}
                      width={batchWidth}
                      color={color}
                      where="queued"
                      inspect={inspect}
                      front={index === 0}
                      active={activity.queued?.batch.id === batch.id}
                      opacity={before < 0 ? 0.4 + 0.6 * motion : 1}
                    />
                  </g>
                );
              })}
              <text x={x} y="414" className="buffer-flow-detail">
                front ↑ · FIFO order
              </text>
              <rect
                x={x - cardWidth / 2 + 10}
                y="428"
                width={cardWidth - 20}
                height="5"
                rx="2.5"
                fill={COLORS.border}
              />
              <rect
                x={x - cardWidth / 2 + 10}
                y="428"
                width={
                  config.capacity
                    ? ((cardWidth - 20) * usage.charged) / config.capacity
                    : 0
                }
                height="5"
                rx="2.5"
                fill={state.waiting[p] ? COLORS.warning : color}
              />
              <text
                x={x}
                y="446"
                className="buffer-flow-heading"
                data-buffer-permits="true"
              >
                {config.capacity
                  ? `${usage.charged}/${config.capacity} B permits`
                  : "0 B permits · unthrottled"}
              </text>
              <text
                x={x}
                y="459"
                className="buffer-flow-detail"
                data-buffer-permit-rule="true"
              >
                {config.capacity === 0
                  ? "Each batch costs 0 permits"
                  : config.batchBytes > config.capacity
                    ? `min(${config.batchBytes}, ${config.capacity}) = ${bufferPermitCost(config.batchBytes, config.capacity)} B`
                    : held
                      ? `Free ${usage.free} B · needs ${usage.heldCost} B`
                      : `Free ${usage.free} B`}
              </text>
              <rect
                x={x - cardWidth / 2}
                y="464"
                width={cardWidth}
                height="54"
                rx="6"
                fill={
                  state.waiting[p]
                    ? COLORS.warningSurface
                    : COLORS.activitySurface
                }
                stroke={state.waiting[p] ? COLORS.warningBorder : COLORS.border}
              />
              <text
                x={x}
                y="477"
                className="buffer-flow-heading"
                data-buffer-producer="true"
              >
                Producer · {producer}
              </text>
              {held ? (
                <g clipPath={`url(#${id}-held)`} data-buffer-held={held.id}>
                  <Batch
                    batch={held}
                    x={x}
                    y={
                      484 +
                      (reduced || activity.fetched?.batch.id !== held.id
                        ? 0
                        : (1 - clamp((time - activity.fetched.at) / 0.3)) * 28)
                    }
                    width={batchWidth}
                    color={color}
                    where="held outside queue"
                    inspect={inspect}
                  />
                </g>
              ) : (
                <text
                  x={x}
                  y="501"
                  className="buffer-flow-detail"
                  data-buffer-admitted="true"
                >
                  {activity.queued
                    ? `Queued ${activity.queued.batch.id}`
                    : state.inputEnded[p]
                      ? "No more input"
                      : "Fetch, then acquire permits"}
                </text>
              )}
              <text
                x={x}
                y="533"
                className="buffer-flow-detail"
                data-buffer-resident-parts="true"
              >
                {usage.queuedBytes} queued + {usage.heldBytes} held
              </text>
              <text
                x={x}
                y="547"
                className="buffer-flow-heading"
                data-buffer-resident="true"
              >
                = {usage.residentBytes} B here
              </text>
              {activity.returned && (
                <g data-buffer-release={activity.returned.batch.id}>
                  <path
                    d={`M${x + cardWidth / 2} 231 H${x + cardWidth / 2 + 4} V430 H${x + cardWidth / 2 - 4}`}
                    fill="none"
                    stroke={COLORS.success}
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                  {!reduced && (
                    <circle
                      cx={x + cardWidth / 2 + 4}
                      cy={231 + 199 * releasePhase}
                      r="3"
                      fill={COLORS.success}
                    />
                  )}
                </g>
              )}
              {activity.queued && admittedIndex >= 0 && (
                <g data-buffer-admission={activity.queued.batch.id}>
                  <path
                    d={`M${x - cardWidth / 2} 495 H${x - cardWidth / 2 - 4} V${QUEUE_TOP + admittedIndex * ROW_STEP + 8} H${x - batchWidth / 2}`}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                  {!reduced && (
                    <circle
                      cx={x - cardWidth / 2 - 4}
                      cy={
                        495 +
                        (QUEUE_TOP + admittedIndex * ROW_STEP + 8 - 495) *
                          enqueuePhase
                      }
                      r="3"
                      fill={color}
                    />
                  )}
                </g>
              )}
              <g clipPath={`url(#${id}-in)`}>
                {input
                  .filter((e) => e.partition === p && e.at > time)
                  .map((event, index) => (
                    <g
                      key={event.sequence}
                      data-flow-input={`fetched-${event.sequence}`}
                    >
                      <Batch
                        batch={event.state.inFlight[p]!}
                        x={x}
                        y={BOTTOM + 10 + index * 34 - progress * 34}
                        width={batchWidth}
                        color={color}
                        where="upstream"
                        inspect={inspect}
                      />
                    </g>
                  ))}
              </g>
              <g clipPath={`url(#${id}-out)`}>
                {outputs.map((event, index) => (
                  <g
                    key={event.sequence}
                    data-flow-output={`output-${event.sequence}`}
                  >
                    <Batch
                      batch={event.state.outputs[p].at(-1)!}
                      x={x}
                      y={
                        reduced
                          ? TOP - 30 - (outputs.length - 1 - index) * 31
                          : TOP +
                            2 -
                            ((time - event.at) * 140) / MOTION.buffer.output
                      }
                      width={batchWidth}
                      color={color}
                      where="returned"
                      inspect={inspect}
                    />
                  </g>
                ))}
              </g>
              <text
                x={x}
                y="724"
                className="partition-label"
                textAnchor="middle"
              >
                P{p} · {state.outputs[p].length}/6 returned
              </text>
            </g>
          );
        })}
        <text x="28" y="744" className="diagram-label">
          UPSTREAM BATCHES · declared sizes
        </text>
      </svg>
    </div>
  );
};
