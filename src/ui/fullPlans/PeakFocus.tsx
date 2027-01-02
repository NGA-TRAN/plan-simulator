import { useId, useMemo, type ReactNode } from "react";
import { InspectHint } from "../common/Inspection.tsx";
import {
  peakGroupKey,
  type PeakEvent,
  type PeakNode,
  type pipelineSnapshot,
} from "../../core/fullPlans/hourlyPeak.ts";
import type {
  PeakFrame,
  PeakPlayback,
  TimedPeakEvent,
} from "../../core/fullPlans/peakPlayback.ts";
import { prepareMemoryScan, scanFrame } from "../../core/memoryScanFrame.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import {
  batchTableHeight,
  transferPositions,
} from "../../presentation/batchFlow.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { ProjectionColumnFlow } from "../common/ProjectionColumnFlow.tsx";
import { AggregateOperator } from "../lessons/aggregate/AggregateDiagram.tsx";
import { RepartitionOperator } from "../lessons/repartition/RepartitionDiagram.tsx";
import { useOperatorZoom, type ZoomView } from "./DiagramZoom.tsx";
import { PeakAggregate } from "./PeakAggregate.tsx";
import { exchangeBottom, PeakAssembly, PeakRoutes } from "./PeakExchange.tsx";
import { MemoryScanFlow } from "../lessons/source/MemoryScanFlow.tsx";
import { MemoryAssignments } from "../lessons/source/MemoryAssignments.tsx";
import { shortMode, number, rowCount, type Inspect } from "./PeakDiagram.tsx";
import type { JoinPreview } from "../../core/fullPlans/joinPreview.ts";
import type { OpenInspector } from "./usePlanInspector.tsx";

type StreamNode = JoinPreview["rides"]["nodes"][number];

export function inspectPeakBatch(
  nodes: readonly StreamNode[],
  open: SceneProps["open"],
  event: PeakEvent,
  pending?: boolean,
) {
  const node = nodes.find((n) => n.id === event.node)!;
  const batch = event.output!;
  const { values, rows } = batch;
  const hourly = values[0].hour !== undefined;
  const named = values[0].name !== undefined;
  open(
    `RecordBatch ${batch.id}`,
    <>
      <p>
        {pending ? "Not yet read" : `Checkpoint ${event.step}`} · {node.op} · P
        {event.partition} · {rowCount(rows)}
      </p>
      {event.node === "scan" && (
        <p>
          {"source" in batch &&
            `Input partition ${batch.source} → scan partition ${event.partition}. `}
          Contributions grouped within this batch, not final hourly counts.
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>{named ? "id" : "station_id"}</th>
            {named && <th>name</th>}
            {hourly && <th>start_hour</th>}
            <th>
              {node.op === "ProjectionExec"
                ? node.alias
                : node.id === "join"
                  ? "trips"
                  : node.id === "scan"
                    ? "Rides in batch"
                    : node.stage === "count"
                      ? "COUNT"
                      : "MAX"}
            </th>
          </tr>
        </thead>
        <tbody>
          {values.map((row, i) => (
            <tr key={i}>
              <td>{row.station}</td>
              {named && <td>{row.name}</td>}
              {hourly && <td>{String(row.hour).padStart(2, "0")}:00</td>}
              <td>{number(row.trips)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>,
  );
}

type SceneProps = {
  run: Pick<
    PeakPlayback,
    | "events"
    | "scan"
    | "scanPlayback"
    | "data"
    | "layout"
    | "transfer"
    | "pressure"
    | "batchSize"
  >;
  node: Exclude<StreamNode, { id: "join" }>;
  frame: PeakFrame;
  reduced: boolean;
  playing: boolean;
  snapshot: ReturnType<typeof pipelineSnapshot>;
  inspect: Inspect;
  open: OpenInspector;
};

const Scan = ({
  run,
  frame,
  open,
  inspect,
}: Pick<SceneProps, "run" | "frame" | "open" | "inspect">) => {
  const { plan, schedule } = run.scanPlayback;
  const prepared = useMemo(() => prepareMemoryScan(plan), [plan]);
  const show = (content: ReactNode) => open("RecordBatch", content);
  return (
    <>
      <p className="fp-source">
        {run.data.sourcePartitions} input partitions → {plan.partitions} scan
        partitions · partition_sizes=[{plan.partitionSizes.join(", ")}]
        {run.data.rangeLayout && (
          <>
            <br />
            Last batch sizes:{" "}
            {run.data.lastBatchRows
              .map((rows, p) => `P${p}: ${rowCount(rows)}`)
              .join(" · ")}
          </>
        )}
      </p>
      <MemoryScanFlow
        frame={scanFrame(prepared, schedule, frame.time)}
        transferDuration={run.transfer}
        inspect={show}
        inspectBatch={(p, batch, pending) =>
          inspect(
            run.events.find(
              (e) =>
                e.node === "scan" &&
                e.partition === p &&
                e.output?.id === batch.id,
            )!,
            pending,
          )
        }
      />
      {run.layout === "original" && (
        <details>
          <summary>How did two input partitions become four?</summary>
          <MemoryAssignments batches={plan.batches} inspect={show} />
        </details>
      )}
    </>
  );
};

type Value = NonNullable<PeakEvent["open"]>[number];
function key(row: Value) {
  if (row.name) return `${row.station} · ${row.name}`;
  return row.hour === undefined
    ? `Station ${row.station}`
    : `Station ${row.station} · ${String(row.hour).padStart(2, "0")}:00`;
}

/** Show a sample of values, not a different batch or a second clock. */
const BatchPreview = ({
  event,
  stage,
  y,
  inspect,
  limit,
}: {
  event: PeakEvent;
  stage: "output" | "transfer";
  y: number;
  inspect: Inspect;
  limit: number;
}) => {
  const batch = event.output!;
  const p = event.partition;
  const color = PARTITION_COLORS["source" in batch ? Number(batch.source) : p];
  const rows = batch.values.slice(0, limit);
  // Scan values summarize rides by station/hour. Only downstream values
  // correspond one-to-one to physical rows.
  const hidden = batch.values.length - rows.length;
  const unit = event.node === "scan" ? "group" : "row";
  const more = hidden
    ? `… ${number(hidden)} more ${unit}${hidden === 1 ? "" : "s"}`
    : "";
  const height = batchTableHeight(rows.length);
  const label = `${batch.id} · ${rowCount(batch.rows)}`;
  return (
    <DataBatch
      x={0}
      y={y}
      width={156}
      height={height}
      color={color}
      data-stage={stage}
      data-batch-id={batch.id}
      label={`Inspect ${label}`}
      title={label}
      className="fp-batch"
      onInspect={() => inspect(event)}
    >
      <text x={78} y={more ? 12 : 16} fontWeight="650" fontSize={11}>
        {event.node === "scan" ? `${batch.id} · ` : ""}
        {rowCount(batch.rows)}
      </text>
      {rows.map((row, i) => (
        <g
          key={i}
          transform={`translate(10 ${more ? 16 + 19 * i : 22 + 22 * i})`}
        >
          <rect width={140} height={more ? 17 : 20} fill={color} rx={3} />
          <text
            x={70}
            y={more ? 12 : 14}
            fontSize={11}
            fontWeight="600"
            fill={COLORS.onData}
          >
            {key(row)} · {row.trips}
          </text>
        </g>
      ))}
      {more && (
        <text x={78} y={height - 4} fontSize={11} fill={COLORS.muted}>
          {more}
        </text>
      )}
    </DataBatch>
  );
};

const StreamBatches = ({
  events,
  stage,
  bottom,
  distance,
  frame,
  run,
  reduced,
  inspect,
}: Pick<SceneProps, "frame" | "run" | "reduced" | "inspect"> & {
  events: TimedPeakEvent[];
  stage: "transfer" | "output";
  bottom: number;
  distance: number;
}) => {
  const limit = reduced && events.length > 1 ? 1 : 2;
  return transferPositions(
    events,
    frame.time,
    run.transfer,
    bottom,
    distance,
    (e) => batchTableHeight(Math.min(limit, e.output!.values.length)),
    reduced,
  ).map(({ batch: event, y }) => (
    <BatchPreview
      key={event.output!.id}
      {...{ event, stage, y, inspect, limit }}
    />
  ));
};

const Columns = ({
  node,
  event,
  partition,
  width,
  marker,
  returned,
  phase,
}: {
  node: Extract<StreamNode, { op: "ProjectionExec" }>;
  event?: PeakEvent;
  partition: number;
  width: number;
  marker: string;
  returned: number;
  phase: number;
}) => {
  const hourly = node.id === "trips";
  const named = "named" in node;
  const source = hourly ? "COUNT(*)" : "MAX(trips)";
  const inputColumns = named
    ? ["id", "name", source]
    : hourly
      ? ["station_id", "start_hour", source]
      : ["station_id", source];
  const inputs =
    event?.input?.values.slice(0, 3).map((row) => ({
      ...(named
        ? { id: row.station, name: row.name }
        : { station_id: row.station }),
      start_hour: row.hour,
      [source]: row.trips,
    })) ?? [];
  const batch = event?.output && {
    id: `P${partition} · projecting`,
    rows: event.output.values.slice(0, 3).map((row) => ({
      cells: {
        ...(named
          ? { id: row.station, name: row.name }
          : { station_id: row.station }),
        [node.alias]: row.trips,
      },
    })),
  };
  return (
    <ProjectionColumnFlow
      expressions={[
        ...(named ? ["id", "name"] : ["station_id"]).map((column) => ({
          kind: "column",
          input: column,
          output: column,
        })),
        { kind: "column", input: source, output: node.alias },
      ]}
      inputColumns={inputColumns}
      inputs={inputs}
      batch={batch}
      partition={partition}
      x={0}
      width={width}
      top={42}
      bottom={396}
      rowCount={3}
      returned={returned}
      phase={phase}
      marker={marker}
      color={PARTITION_COLORS[partition]}
    />
  );
};

const Streams = ({
  run,
  node,
  frame,
  reduced,
  playing,
  snapshot,
  inspect,
  open,
}: SceneProps) => {
  const marker = useId().replace(/:/g, "");
  const pitch =
    node.op === "ProjectionExec" ? ("named" in node ? 372 : 292) : 242;
  const x = (p: number) => 8 + (p + 0.5) * pitch;
  const width = 16 + pitch * run.scan.length;
  const bottom =
    node.op === "ProjectionExec"
      ? 410
      : node.op === "AggregateExec"
        ? 378
        : exchangeBottom;
  const { time, flights, working } = frame;
  const inputs = run.events.filter(
    (e) => e.node === node.input && e.output && e.step <= snapshot.step,
  );
  const history = run.events.filter(
    (e) => e.node === node.id && e.step <= snapshot.step,
  );
  const updates = working.filter((e) => e.node === node.id);
  // A checkpoint can land exactly on a batch's departure, when the moving
  // card is still clipped. Keep live previews readable while paused.
  const streamProps = { frame, run, reduced: reduced || !playing, inspect };
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        viewBox={`0 -146 ${width} ${bottom + 292}`}
        style={{ maxWidth: width, minWidth: width * 0.85 }}
        textAnchor="middle"
        role="group"
        aria-label={`${node.op} partitions`}
      >
        <defs>
          <clipPath id={`${marker}-entry`}>
            <rect x={-112} y={44} width={224} height={bottom - 56} />
          </clipPath>
          <clipPath id={`${marker}-out`}>
            <rect x={-85} y={-108} width={170} height={108} />
          </clipPath>
          <clipPath id={`${marker}-in`}>
            <rect x={-85} y={bottom} width={170} height={110} />
          </clipPath>
          <marker
            id={marker}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="4"
            markerHeight="4"
            orient="auto"
          >
            <path d="M0 0 L8 4 L0 8Z" fill={COLORS.edge} />
          </marker>
        </defs>
        {node.op === "AggregateExec" ? (
          <AggregateOperator
            x={8}
            top={0}
            width={width - 16}
            bottom={bottom}
            mode={node.mode}
            keys={node.keys.join(", ")}
            expression={node.fn === "COUNT" ? "COUNT(*)" : "MAX(trips)"}
          />
        ) : node.op === "RepartitionExec" ? (
          <RepartitionOperator
            x={8}
            top={0}
            width={width - 16}
            bottom={bottom}
            mode={`HASH · ${node.keys.join(", ")}`}
          />
        ) : (
          <>
            <rect
              x="8"
              y="0"
              width={width - 16}
              height={bottom}
              rx="12"
              data-surface="operator"
              fill={COLORS.operatorSurface}
              stroke={COLORS.operatorBorder}
            />
            <text x={width / 2} y="26" fontSize="16" fontWeight="650">
              {node.op} · {shortMode(node)}
            </text>
          </>
        )}
        {snapshot.nodes[node.id].map((state, p) => {
          const events = history.filter((e) => e.partition === p);
          const event = events.at(-1);
          const work = updates.find((e) => e.partition === p);
          const input = work?.input
            ? inputs.find((e) => e.output === work.input)
            : undefined;
          const incoming = flights.filter(
            (e) => e.node === node.input && e.partition === p,
          );
          const outgoing = flights.filter(
            (e) => e.node === node.id && e.partition === p,
          );
          const phase =
            work && !reduced
              ? progressWithin(time, work.start, work.at - work.start)
              : 0.9;
          const color = PARTITION_COLORS[p];
          return (
            <g key={p} data-partition={p} transform={`translate(${x(p)} 0)`}>
              <rect
                x={-86}
                y={-142}
                width={172}
                height={138}
                rx={9}
                fill={COLORS.lane}
              />
              <text y="-120" fill={dataInk(color)}>
                P{p} · {rowCount(state.outputRows)} returned
              </text>
              <g clipPath={`url(#${marker}-out)`}>
                <StreamBatches
                  {...streamProps}
                  events={outgoing}
                  stage="output"
                  bottom={0}
                  distance={108}
                />
              </g>
              {node.op === "AggregateExec" && (
                <PeakAggregate
                  {...{ node, event, input, inspect, phase, open, bottom }}
                  totals={state}
                  partition={p}
                  width={pitch - 12}
                  pendingPressure={!!work?.pressureFlush}
                  previous={events.at(-2)}
                />
              )}
              {node.op === "ProjectionExec" && (
                <Columns
                  node={node}
                  event={work}
                  partition={p}
                  width={pitch - 10}
                  marker={marker}
                  returned={state.returned}
                  phase={phase}
                />
              )}
              {node.op === "RepartitionExec" && (
                <>
                  <PeakAssembly
                    partition={p}
                    held={state.bufferedRows}
                    target={run.batchSize}
                    done={state.ended}
                    routing={updates.some((e) =>
                      e.routes?.some((r) => r.to === p),
                    )}
                    sent={outgoing.at(-1)?.output?.rows}
                  />
                  <text y={bottom - 20} fontWeight="650">
                    Input P{p} · {rowCount(state.inputRows)} routed
                  </text>
                </>
              )}
              <rect
                x={-86}
                y={bottom + 4}
                width={172}
                height={138}
                rx={9}
                fill={COLORS.lane}
              />
              <g clipPath={`url(#${marker}-in)`}>
                <StreamBatches
                  {...streamProps}
                  events={incoming}
                  stage="transfer"
                  bottom={bottom + 110}
                  distance={110}
                />
              </g>
              <text y={bottom + 130} fill={COLORS.muted}>
                P{p} ·{" "}
                {state.ended
                  ? "Input complete"
                  : `${rowCount(state.inputRows + (work?.input?.rows ?? 0))} read`}
              </text>
            </g>
          );
        })}
        {updates.map(
          (e) =>
            e.routes && (
              <PeakRoutes
                key={e.partition}
                from={e.partition}
                sourceX={x(e.partition)}
                targetX={x}
                routes={e.routes.map(({ from, to, values }) => ({
                  to,
                  count: values.length,
                  sample: {
                    id: `${from}-${to}`,
                    key: peakGroupKey(values[0]),
                    batchId: e.input!.id,
                  },
                }))}
                progress={
                  reduced ? 1 : progressWithin(time, e.start, e.at - e.start)
                }
                inspect={() =>
                  inspect(inputs.find((i) => i.output === e.input)!)
                }
              />
            ),
        )}
      </svg>
    </div>
  );
};

export const PlanFocus = <Id extends string>({
  node,
  zoomView,
  detail,
  options,
  back,
  switchOperator,
  explanation,
  children,
}: {
  node: { id: Id; op: string };
  zoomView: ZoomView;
  detail: string;
  options: { id: Id; label: string }[];
  back: () => void;
  switchOperator: (id: Id) => void;
  explanation: string;
  children: ReactNode;
}) => {
  const { panel, style, controls } = useOperatorZoom(node.id, zoomView);
  return (
    <section
      ref={panel}
      style={style}
      className="fp-panel fp-focus"
      aria-label="Operator details"
    >
      <div className="fp-heading">
        <button
          autoFocus
          className="button secondary"
          onClick={back}
          aria-label="Back to plan"
        >
          ← Back to plan
        </button>
        <h2>{node.op}</h2>
        <span className="fp-direction">{detail}</span>
        <select
          aria-label="Focus operator"
          className="fp-switch-operator"
          value=""
          onChange={(e) => switchOperator(e.target.value as Id)}
        >
          <option value="" disabled>
            Jump to operator…
          </option>
          {options.map((option) => (
            <option
              key={option.id}
              value={option.id}
              disabled={option.id === node.id}
            >
              {option.label}
            </option>
          ))}
        </select>
        {controls}
      </div>
      <p className="fp-explanation">{explanation}</p>
      <InspectHint />
      {children}
    </section>
  );
};

export const PeakOperatorScene = (props: SceneProps) => {
  const { node } = props;
  return node.id === "scan" ? (
    <Scan {...props} />
  ) : (
    <>
      <Streams {...props} />
      <p className="fp-note">
        Batch previews show up to two values ·{" "}
        {node.op === "ProjectionExec"
          ? "First three rows inside the projection"
          : node.op === "RepartitionExec"
            ? "One example key per route · illustrative destinations"
            : `Group by ${node.keys.join(", ")}`}
        .
      </p>
    </>
  );
};

export const PeakFocus = (
  props: SceneProps & {
    run: PeakPlayback;
    zoomView: ZoomView;
    back: () => void;
    switchOperator: (id: PeakNode["id"]) => void;
    explanation: string;
  },
) => {
  const { node, back, explanation, run, switchOperator } = props;
  return (
    <PlanFocus
      {...{ node, back, explanation, switchOperator }}
      zoomView={props.zoomView}
      detail={shortMode(node)}
      options={run.outline.map(({ node }) => ({
        id: node.id,
        label: `${node.op} · ${shortMode(node)}`,
      }))}
    >
      <PeakOperatorScene {...props} />
    </PlanFocus>
  );
};
