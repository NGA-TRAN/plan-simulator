import { RowBatch } from "../../common/DataBatch.tsx";
import { OutputBuffer } from "../../common/OutputBuffer.tsx";
import { MOTION } from "../../../presentation/motion.ts";
import { COLORS } from "../../../presentation/colors.ts";
import { useId, type ReactNode } from "react";
import type {
  RepartitionComparison,
  RepartitionRun,
  Row,
} from "../../../core/repartition.ts";
import {
  OUTPUT_BATCH_TARGET,
  repartitionSnapshot,
} from "../../../core/repartition.ts";
import { repartitionActivity } from "./repartitionActivity.ts";
import {
  KEY_COLORS,
  laneX,
  OUTPUT_FLIGHT,
  OUTPUT_TRAVEL,
  BATCH_GAP,
  batchHeight,
  batchRowStep,
  ROUTE_TIME,
  INPUT_ROUTE_STAGGER,
  routingDisplayDelay,
  visiblePartitions,
  repartitionRouteRows,
} from "./repartitionPresentation.ts";
import type { BatchFlight } from "./repartitionPresentation.ts";

const OPERATOR_TOP = 190;
const OPERATOR_BOTTOM = 420;
const ASSEMBLY_TOP = OPERATOR_TOP + 82;
const INPUT_TOP = OPERATOR_BOTTOM + 25;
const INPUT_BOTTOM = 727;
const OUTPUT_HEIGHT = 90;
const ROW_WIDTH = 24;

export const RepartitionOperator = ({
  x,
  top,
  width,
  bottom,
  mode,
  children,
}: {
  x: number;
  top: number;
  width: number;
  bottom: number;
  mode: string;
  children?: ReactNode;
}) => (
  <>
    <rect
      x={x}
      y={top}
      width={width}
      height={bottom - top}
      rx="13"
      data-surface="operator"
      fill={COLORS.operatorSurface}
      stroke={COLORS.operatorBorder}
      data-testid="repartition-operator"
    />
    {children}
    <text
      x={x + width / 2}
      y={top + 24}
      textAnchor="middle"
      className="operator-title"
    >
      RepartitionExec
    </text>
    <text
      x={x + width / 2}
      y={top + 43}
      textAnchor="middle"
      className="repartition-mode-badge"
    >
      {mode}
    </text>
  </>
);

/** A single destination assembles pieces from all inputs. Standalone
 * examples animate through this tray; plans can keep it visible while
 * the next round is routing below it. */
export const RepartitionAssembly = ({
  x,
  top,
  width,
  output,
  held,
  target,
  done,
  routing,
  sent,
  title,
  heading,
  explanation,
  children,
  overlay = false,
}: {
  x: number;
  top: number;
  width: number;
  output: number;
  held: number;
  target: number;
  done: boolean;
  routing: boolean;
  sent?: "tail" | "whole" | "assembled";
  title: string;
  heading: string;
  explanation: string;
  children?: ReactNode;
  overlay?: boolean;
}) => (
  <g
    data-assembly-output={output}
    data-assembly-send={sent ?? "none"}
    data-assembly-routing={routing}
  >
    <title>{title}</title>
    <rect
      x={x - width / 2}
      y={top - 24}
      width={width}
      height="124"
      rx="6"
      data-surface="activity"
      fill={COLORS.activitySurface}
    />
    <text
      x={x}
      y={top - 9}
      textAnchor="middle"
      className="repartition-cue-heading"
    >
      {heading}
    </text>
    <g visibility={overlay && routing ? "hidden" : "visible"}>
      <OutputBuffer
        x={x}
        y={top - 4}
        width={width - 8}
        height={86}
        held={held}
        target={target}
      >
        {!held && (
          <text x={x} y={top + 49} className="repartition-assembly-label">
            {done ? "Drained" : "Empty"}
          </text>
        )}
      </OutputBuffer>
      <text
        x={x}
        y={top + 95}
        textAnchor="middle"
        className="repartition-cue-detail"
        data-assembly-reason="true"
      >
        {explanation}
      </text>
    </g>
    {children}
  </g>
);

const BatchStack = ({
  rows,
  x,
  y,
  rowStep = batchRowStep(rows.length),
  opacity = 1,
  label,
  kind = "record-batch",
  onSelect,
  width = ROW_WIDTH,
  color,
  description,
}: {
  rows: Row[];
  x: number;
  y: number;
  rowStep?: number;
  opacity?: number;
  label?: string;
  kind?: "record-batch" | "batch-fragment" | "row";
  onSelect: (rows: Row[]) => void;
  width?: number;
  color?: string;
  description?: string;
}) => {
  const height = rowStep * rows.length;
  const kindName =
    kind === "batch-fragment"
      ? "Batch fragment"
      : kind === "row"
        ? "Row"
        : "RecordBatch";
  return (
    <RowBatch
      rows={rows.map((r) => ({
        id: r.id,
        text: r.key,
        color: color ?? KEY_COLORS[r.key],
        textColor: COLORS.onData,
      }))}
      x={x}
      y={y}
      width={width}
      rowStep={rowStep}
      kind={kind}
      opacity={opacity}
      label={
        description ??
        `${label ?? kindName}: ${rows.length} rows; inspect row IDs`
      }
      title={description ?? rows.map((r) => `${r.id} (${r.key})`).join(", ")}
      className="repartition-batch"
      onInspect={() => onSelect(rows)}
    >
      <rect
        x="-2"
        y={label ? -15 : -2}
        width={width + 4}
        height={height + (label ? 17 : 4)}
        fill="transparent"
        pointerEvents="all"
      />
      {label && (
        <text x={width / 2} y={-5} textAnchor="middle" className="batch-id">
          {label}
        </text>
      )}
    </RowBatch>
  );
};

export const RepartitionRoute = ({
  rows,
  sourceRows,
  source,
  target,
  progress,
  whole,
  ...appearance
}: {
  rows: Row[];
  sourceRows: Row[];
  source: { x: number; bottom: number; step: number };
  target: { x: number; top: number; step: number };
  progress: number;
  whole?: boolean;
  opacity?: number;
  onSelect: (rows: Row[]) => void;
  color?: string;
  width?: number;
  description?: string;
}) => {
  const routed = repartitionRouteRows(
    rows,
    sourceRows,
    progress,
    source,
    target,
  );
  if (whole && routed.length) {
    const { x, y, step } = routed[0];
    return (
      <BatchStack {...appearance} rows={rows} x={x} y={y} rowStep={step} />
    );
  }
  return routed.map(({ row, x, y, step }) => (
    <BatchStack
      key={row.id}
      {...appearance}
      rows={[row]}
      kind="row"
      x={x}
      y={y}
      rowStep={step}
    />
  ));
};

export const RepartitionDiagram = ({
  comparison,
  run,
  time,
  flights,
  onInspect,
  onSelectRows,
}: {
  comparison: RepartitionComparison;
  run: RepartitionRun;
  time: number;
  flights: BatchFlight[];
  onInspect: (output: number) => void;
  onSelectRows: (rows: Row[]) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const { inputs, outputs } = comparison.input;
  const snapshot = repartitionSnapshot(run, time);
  const activity = repartitionActivity(run, time, inputs);
  const assembly = repartitionSnapshot(
    run,
    Math.max(-1, time - routingDisplayDelay(inputs)),
  );
  const selectedFlight = (output: number) =>
    flights.filter(
      (f) => f.event.output === output && f.start <= time && time <= f.end,
    );
  const routes = run.events.filter((e) => {
    if (
      e.kind !== "route" ||
      !visiblePartitions(inputs).includes(e.input!) ||
      !visiblePartitions(outputs).includes(e.output!)
    )
      return false;
    const start = e.at + e.input! * INPUT_ROUTE_STAGGER;
    return start <= time && time < start + ROUTE_TIME;
  });
  return (
    <svg
      className="repartition-diagram"
      viewBox="0 0 580 760"
      role="group"
      aria-label={`${run.mode} batch flow`}
    >
      <defs>
        <clipPath id={clip}>
          <rect
            x="12"
            y={OPERATOR_TOP - OUTPUT_HEIGHT}
            width="556"
            height={OUTPUT_HEIGHT}
          />
        </clipPath>
        <clipPath id={`${clip}-input`}>
          <rect
            x="12"
            y={OPERATOR_BOTTOM}
            width="556"
            height={INPUT_BOTTOM - OPERATOR_BOTTOM}
          />
        </clipPath>
      </defs>
      <text x="26" y="25" className="diagram-label">
        OUTPUT BATCHES
      </text>
      <text x="554" y="25" textAnchor="end" className="diagram-label">
        {outputs} {outputs === 1 ? "partition" : "partitions"}
      </text>
      {visiblePartitions(outputs).map((output, slot) => {
        const x = output === null ? 290 : laneX(output, outputs);
        if (output === null)
          return (
            <g
              key={`out-${slot}`}
              role="button"
              tabIndex={0}
              aria-label={`Inspect ${outputs - 4} hidden output streams`}
              onClick={() => onInspect(2)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onInspect(2);
                }
              }}
              className="partition-lane"
            >
              <text x={x} y="110" textAnchor="middle" className="stream-dots">
                ···
              </text>
              <text x={x} y="130" textAnchor="middle" className="omitted-label">
                {outputs - 4} more streams
              </text>
            </g>
          );
        const state = snapshot.outputs[output];
        const counts = "ABC"
          .split("")
          .filter((key) => state.rows.some((r) => r.key === key))
          .map(
            (key) => `${state.rows.filter((r) => r.key === key).length}${key}`,
          )
          .join(" · ");
        return (
          <g key={output}>
            <g
              role="button"
              tabIndex={0}
              aria-label={`Inspect output ${output}`}
              className="partition-lane"
              onClick={() => onInspect(output)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onInspect(output);
                }
              }}
            >
              <rect
                x={x - 42}
                y="37"
                width="84"
                height={OPERATOR_TOP - 45}
                rx="12"
                fill={COLORS.lane}
                className="lane-backdrop"
              />
              <text
                x={x}
                y="51"
                textAnchor="middle"
                className="partition-label"
              >
                O{output}
              </text>
              <text
                x={x}
                y="74"
                textAnchor="middle"
                className="repartition-row-count"
                data-testid={`output-${output}-rows`}
              >
                {state.rows.length} rows
              </text>
              <text
                x={x}
                y="89"
                textAnchor="middle"
                className="repartition-key-count"
              >
                {counts || "—"}
              </text>
            </g>
            <g clipPath={`url(#${clip})`}>
              {selectedFlight(output).map((f) => {
                const progress = (time - f.start) / OUTPUT_FLIGHT;
                return (
                  <g key={f.event.batchId} data-output-batch={f.event.batchId}>
                    <BatchStack
                      rows={f.event.rows!}
                      x={x}
                      y={OPERATOR_TOP - progress * OUTPUT_TRAVEL}
                      opacity={
                        progress > MOTION.repartition.fadeStart
                          ? (1 - progress) / (1 - MOTION.repartition.fadeStart)
                          : 1
                      }
                      onSelect={onSelectRows}
                    />
                  </g>
                );
              })}
            </g>
          </g>
        );
      })}
      <RepartitionOperator
        x={25}
        top={OPERATOR_TOP}
        width={530}
        bottom={OPERATOR_BOTTOM}
        mode={run.mode === "hash" ? "HASH · key" : "ROUND-ROBIN · batch"}
      >
        {visiblePartitions(outputs).map((output) => {
          if (output === null) return null;
          const x = laneX(output, outputs);
          const held = assembly.outputs[output].buffered;
          const sent = activity.outputs[output];
          const routing = routes.some((event) => event.output === output);
          const explanation = sent
            ? `Sent ${sent.event.rows!.length} · ${sent.kind === "tail" ? "EOF tail" : sent.kind === "whole" ? (run.mode === "round-robin" ? "whole batch" : "whole piece") : "assembled"}`
            : assembly.outputs[output].done
              ? assembly.outputs[output].rows.length
                ? "All inputs ended"
                : "Ended · no rows"
              : held.length
                ? activity.endedInputs
                  ? `Wait · ${activity.endedInputs}/${inputs} inputs ended`
                  : "Waiting for rows"
                : activity.received[output]
                  ? "Await more rows"
                  : "Await first rows";
          return (
            <RepartitionAssembly
              key={`assembly-${output}`}
              {...{ x, output, routing, explanation }}
              top={ASSEMBLY_TOP}
              width={112}
              held={held.length}
              target={OUTPUT_BATCH_TARGET}
              done={assembly.outputs[output].done}
              sent={sent?.kind}
              overlay
              title={`Output ${output}: ${held.length} rows held toward target ${OUTPUT_BATCH_TARGET}.${sent ? ` Last returned batch: ${sent.event.rows!.length} rows; ${sent.kind}.` : ""} ${activity.endedInputs} of ${inputs} inputs ended. An EOF tail waits for all senders.`}
              heading={`O${output}${
                routing
                  ? `${run.mode === "hash" && activity.keys[output].length ? ` · ${activity.keys[output].join("/")}` : ""} · routing`
                  : run.mode === "hash"
                    ? ` · ${activity.keys[output].length ? `key ${activity.keys[output].join("/")}` : "by key"}`
                    : " · assembly"
              }`}
            >
              {held.length > 0 && (
                <BatchStack
                  rows={held}
                  kind="batch-fragment"
                  x={x}
                  y={ASSEMBLY_TOP + 17}
                  onSelect={onSelectRows}
                />
              )}
            </RepartitionAssembly>
          );
        })}
        {routes.map((event) => {
          const progress =
            (time - event.at - event.input! * INPUT_ROUTE_STAGGER) / ROUTE_TIME;
          const batch = comparison.inputs[event.input!].find(
            (b) => b.id === event.batchId,
          )!;
          return (
            <g key={event.sequence} data-route-output={event.output}>
              <RepartitionRoute
                rows={event.rows!}
                sourceRows={batch.rows}
                progress={progress}
                source={{
                  x: laneX(event.input!, inputs),
                  bottom: OPERATOR_BOTTOM,
                  step: batchRowStep(batch.rows.length),
                }}
                target={{
                  x: laneX(event.output!, outputs),
                  top: ASSEMBLY_TOP,
                  step: batchRowStep(event.rows!.length),
                }}
                whole={run.mode === "round-robin"}
                opacity={Math.min(1, (1 - progress) * 5)}
                onSelect={onSelectRows}
              />
            </g>
          );
        })}
      </RepartitionOperator>
      {visiblePartitions(inputs).map((input, slot) => {
        const x = input === null ? 290 : laneX(input, inputs);
        if (input === null)
          return (
            <g
              key={`in-${slot}`}
              role="button"
              tabIndex={0}
              className="partition-lane"
              aria-label={`Inspect ${inputs - 4} hidden input streams`}
              onClick={() => onInspect(0)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onInspect(0);
                }
              }}
            >
              <rect
                x={x - 40}
                y="565"
                width="80"
                height="55"
                fill="transparent"
                pointerEvents="all"
              />
              <text x={x} y="591" textAnchor="middle" className="stream-dots">
                ···
              </text>
              <text x={x} y="608" textAnchor="middle" className="omitted-label">
                {inputs - 4} more streams
              </text>
            </g>
          );
        const queue = comparison.inputs[input].filter((b) => b.readyAt > time);
        const lastRoutes = activity.inputs[input];
        const last = lastRoutes[0];
        const routing =
          last && time < last.at + input * INPUT_ROUTE_STAGGER + ROUTE_TIME;
        const next = queue[0];
        const height = batchHeight(comparison.input.rowsPerBatch);
        const stride = height + BATCH_GAP;
        const progress = next
          ? Math.max(
              0,
              Math.min(
                1,
                (time - (next.readyAt - MOTION.repartition.input)) /
                  MOTION.repartition.input,
              ),
            )
          : 0;
        return (
          <g key={input} data-input-partition={input}>
            {queue
              .slice(0, Math.ceil((INPUT_BOTTOM - INPUT_TOP) / stride) + 1)
              .map((batch, index) => (
                <g
                  key={batch.id}
                  data-input-batch={batch.id}
                  clipPath={`url(#${clip}-input)`}
                >
                  <BatchStack
                    rows={batch.rows}
                    x={x}
                    y={
                      INPUT_TOP +
                      index * stride -
                      progress *
                        (index === 0
                          ? INPUT_TOP - OPERATOR_BOTTOM + height
                          : stride)
                    }
                    label={index === 0 && progress < 0.2 ? batch.id : undefined}
                    opacity={
                      index === 0 ? 1 : Math.max(0.4, 0.7 - index * 0.15)
                    }
                    onSelect={onSelectRows}
                  />
                </g>
              ))}
            <g
              pointerEvents="none"
              data-route-cue={input}
              data-route-active={!!routing}
            >
              <text
                x={x + 22}
                y={OPERATOR_BOTTOM + 27}
                className="repartition-cue-heading"
              >
                {last
                  ? `${routing ? "" : "Last "}${last.batchId}`
                  : `I${input} · waiting`}
              </text>
              <text
                x={x + 22}
                y={OPERATOR_BOTTOM + 41}
                className="repartition-cue-detail"
                data-route-destination="true"
              >
                {last
                  ? run.mode === "round-robin"
                    ? `→ O${last.output} · batch`
                    : `→ ${lastRoutes.length} outputs`
                  : ""}
              </text>
            </g>
            <text x={x} y="741" textAnchor="middle" className="partition-label">
              I{input} · {queue.length} queued
            </text>
          </g>
        );
      })}
      <text x="26" y="757" className="diagram-label">
        INPUT BATCHES
      </text>
      <text x="554" y="757" textAnchor="end" className="diagram-label">
        {inputs} {inputs === 1 ? "partition" : "partitions"}
      </text>
    </svg>
  );
};
