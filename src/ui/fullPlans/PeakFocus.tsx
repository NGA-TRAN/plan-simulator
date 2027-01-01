import { useId, useMemo, type ReactNode } from "react";
import { InspectHint } from "../common/Inspection.tsx";
import {
  peakAggregateInput,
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
import {
  RoutingPaths,
  SourceRowChips,
} from "../common/AggregateStateParts.tsx";
import { DataBatch, RowBatch } from "../common/DataBatch.tsx";
import { ProjectionColumnFlow } from "../common/ProjectionColumnFlow.tsx";
import { repartitionRouteRows } from "../lessons/repartition/repartitionPresentation.ts";
import { MemoryScanFlow } from "../lessons/source/MemoryScanFlow.tsx";
import { MemoryAssignments } from "../lessons/source/MemoryAssignments.tsx";
import { shortMode, number, rowCount, type Inspect } from "./PeakDiagram.tsx";
import type { JoinPreview } from "../../core/fullPlans/joinPreview.ts";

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
        {pending ? "Not yet read" : `Step ${event.step}`} · {node.op} · P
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
  snapshot: ReturnType<typeof pipelineSnapshot>;
  inspect: Inspect;
  open: (title: string, content: ReactNode) => void;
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

type Aggregate = Extract<StreamNode, { op: "AggregateExec" }>;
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
  const label = `${batch.id} · ${rowCount(batch.rows)}`;
  return (
    <DataBatch
      x={0}
      y={y}
      width={156}
      height={batchTableHeight(rows.length)}
      color={color}
      data-stage={stage}
      data-batch-id={batch.id}
      label={`Inspect ${label}`}
      title={label}
      className="fp-batch"
      onInspect={() => inspect(event)}
    >
      <text x={78} y={16} fontWeight="650" fontSize={11}>
        {event.node === "scan" ? `${batch.id} · ` : ""}
        {rowCount(batch.rows)}
      </text>
      {rows.map((row, i) => (
        <g key={i} transform={`translate(10 ${22 + 22 * i})`}>
          <rect width={140} height={20} fill={color} rx={3} />
          <text
            x={70}
            y={14}
            fontSize={11}
            fontWeight="600"
            fill={COLORS.onData}
          >
            {key(row)} · {row.trips}
          </text>
        </g>
      ))}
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

/** Explain one real group update, including partial states and key boundaries.
 * The resulting value comes from the event, never a second aggregation. */
const GroupUpdate = ({
  node,
  event,
  previous,
  input,
  inspect,
  phase,
  marker,
}: {
  node: Aggregate;
  event?: PeakEvent;
  previous?: PeakEvent;
  input?: PeakEvent;
  inspect: Inspect;
  phase: number;
  marker: string;
}) => {
  const arriving = input?.output;
  const group =
    event?.output?.values[0] ?? event?.open?.[0] ?? arriving?.values[0];
  if (!group)
    return (
      <text y="144">
        {event?.ended ? "End of stream" : "Waiting for input"}
      </text>
    );
  const same = (v: Value) =>
    v.station === group.station &&
    v.hour === group.hour &&
    v.name === group.name;
  const before = previous?.open?.find(same);
  const inputs = event?.input?.values.filter(same) ?? [];
  const values = [...(before ? [before] : []), ...inputs].map((r) => r.trips);
  const formula =
    node.fn === "COUNT"
      ? values.map(number).join(" + ")
      : `MAX(${values.map(number).join(", ")})`;
  const returned = !!event?.output;
  // The incoming key may differ from the first retained group (especially
  // in a hash table). Never point a lookup at an unrelated example row.
  const lookup = arriving?.values[0];
  const retained = lookup
    ? event?.open?.find(
        (v) => v.station === lookup.station && v.hour === lookup.hour,
      )
    : event?.open?.[0];
  const target =
    event && lookup && (returned || !same(lookup))
      ? lookup
      : returned
        ? retained
        : undefined;
  // The scan summary represents ride contributions, not individual ride IDs.
  const chips = arriving
    ? arriving.values
        .slice(0, 4)
        .map((_, i) => peakAggregateInput(node, arriving, i))
    : [];
  const color = PARTITION_COLORS[event?.partition ?? input!.partition];
  const focusKey = peakGroupKey(lookup ?? group);
  const sourceX = (i: number) => -104 + (208 * (i + 0.5)) / chips.length;
  const colorForKey = () => ({ fill: color, text: COLORS.onData });
  return (
    <>
      <RoutingPaths
        inputRows={chips}
        focus={focusKey}
        x={0}
        width={224}
        rowWidth={176}
        sourceY={264}
        targetY={target ? 217 : 134}
        phase={phase}
        markerId={marker}
        sourceX={sourceX}
        colorForKey={colorForKey}
      />
      <rect x={-88} y={118} width={176} height={24} rx={4} fill={color} />
      <text y="108" fill={COLORS.muted}>
        {!event
          ? "Grouping input"
          : event.pressureFlush
            ? "Pressure flush · first state"
            : returned
              ? "Last update · first result"
              : "First open group"}
      </text>
      <text y="134" fill={COLORS.onData} fontWeight="650">
        {key(group)}
      </text>
      <rect
        x={-91}
        y={150}
        width={182}
        height={30}
        rx={5}
        fill={COLORS.activitySurface}
        stroke={COLORS.border}
      />
      <text y="170" fill={COLORS.accent} fontWeight="650">
        {!event
          ? `Updating ${node.fn}…`
          : `${values.length > 1 && formula.length <= 23 ? formula : node.fn} = ${number(group.trips)}`}
      </text>
      <text y="201">
        {event?.ended
          ? "End of stream"
          : event?.pressureFlush
            ? "Table cleared · 0 groups"
            : event
              ? `${event.open?.length ?? 0} open ${event.open?.length === 1 ? "group" : "groups"}`
              : "Reading first batch"}
      </text>
      {target && (
        <text y="221" fill={COLORS.muted}>
          {key(target)} · {retained ? number(retained.trips) : "new key"}
        </text>
      )}
      {input && chips.length > 0 && (
        <>
          <text y={250} fill={COLORS.muted} fontSize={11}>
            {node.mode === "FinalPartitioned"
              ? node.fn === "COUNT"
                ? "Station@hour · partial count"
                : "Station · partial max"
              : node.fn === "COUNT"
                ? "Station@hour · rides"
                : "Station · trips"}
          </text>
          <SourceRowChips
            inputRows={chips}
            focus={focusKey}
            phase={phase}
            width={220}
            sourceY={264}
            clipId={`${marker}-entry`}
            sourceX={sourceX}
            colorForKey={colorForKey}
            onSelect={() => inspect(input)}
          />
        </>
      )}
    </>
  );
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

/** Illustrate each non-empty route with one of its actual keys. The
 * destinations come from the plan's event, not the standalone fixture. */
const Routes = ({
  event,
  x,
  marker,
  time,
  reduced,
  inspect,
  input,
}: {
  event: TimedPeakEvent;
  x: (p: number) => number;
  marker: string;
  time: number;
  reduced: boolean;
  inspect: Inspect;
  input: PeakEvent;
}) => {
  const routes = event.routes!;
  const samples = routes.map((r) => ({
    id: `${r.from}-${r.to}`,
    key: peakGroupKey(r.values[0]),
    batchId: input.output!.id,
  }));
  const progress = reduced
    ? 1
    : progressWithin(time, event.start, event.at - event.start);
  return (
    <>
      {routes.map(({ from, to, values }, index) => {
        const sample = samples[index];
        const source = { x: x(from), bottom: 274, step: 18 };
        const target = { x: x(to), top: 76 + 18 * from, step: 18 };
        const [point] = repartitionRouteRows(
          [sample],
          samples,
          progress,
          source,
          target,
        );
        const color = PARTITION_COLORS[from];
        const label = `Input P${from} → output P${to} · ${rowCount(values.length)}`;
        return (
          <g key={sample.id} data-route={sample.id}>
            <path
              d={`M${source.x} ${source.bottom - (samples.length - index) * source.step} L${target.x} ${target.top}`}
              stroke={color}
              strokeWidth={1.5}
              opacity=".52"
              fill="none"
              markerEnd={`url(#${marker})`}
            >
              <title>{label}</title>
            </path>
            <RowBatch
              x={point.x}
              y={point.y}
              width={44}
              rowStep={point.step}
              kind="row"
              className="repartition-batch"
              rows={[
                {
                  id: sample.id,
                  key: sample.key,
                  text: sample.key,
                  color,
                  textColor: COLORS.onData,
                },
              ]}
              label={`Inspect source batch for ${label}`}
              title={label}
              onInspect={() => inspect(input)}
            />
          </g>
        );
      })}
    </>
  );
};

const Streams = ({
  run,
  node,
  frame,
  reduced,
  snapshot,
  inspect,
}: Pick<
  SceneProps,
  "run" | "node" | "frame" | "reduced" | "snapshot" | "inspect"
>) => {
  const marker = useId().replace(/:/g, "");
  const pitch =
    node.op === "ProjectionExec" ? ("named" in node ? 372 : 292) : 242;
  const x = (p: number) => 8 + (p + 0.5) * pitch;
  const width = 16 + pitch * run.scan.length;
  const bottom = node.op === "ProjectionExec" ? 410 : 310;
  const { time, flights, working } = frame;
  const inputs = run.events.filter(
    (e) => e.node === node.input && e.output && e.step <= snapshot.step,
  );
  const history = run.events.filter(
    (e) => e.node === node.id && e.step <= snapshot.step,
  );
  const updates = working.filter((e) => e.node === node.id);
  const streamProps = { frame, run, reduced, inspect };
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
                <>
                  <rect
                    x={-pitch / 2 + 6}
                    y="44"
                    width={pitch - 12}
                    height={bottom - 56}
                    data-surface="activity"
                    rx="8"
                    fill={COLORS.activitySurface}
                    stroke={
                      node.clustering !== "None"
                        ? COLORS.successBorder
                        : COLORS.border
                    }
                  />
                  <text y="74" fontWeight="650" fill={dataInk(color)}>
                    P{p} ·{" "}
                    {state.ended
                      ? outgoing.length
                        ? "Sending final batch"
                        : "Complete"
                      : node.clustering === "Partial([0])"
                        ? "Cluster by id"
                        : node.clustering === "Full"
                          ? "Active group"
                          : "Hash table"}
                  </text>
                  <GroupUpdate
                    node={node}
                    event={event}
                    previous={events.at(-2)}
                    {...{ input, inspect, phase, marker }}
                  />
                </>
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
                  <text y="60" fontWeight="650">
                    Output P{p} ·{" "}
                    {run.pressure && node.id === "hash-count"
                      ? `${number(state.bufferedRows)} / ${number(run.batchSize)} buffered`
                      : rowCount(state.outputRows)}
                  </text>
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
              <Routes
                key={e.partition}
                event={e}
                input={inputs.find((i) => i.output === e.input)!}
                {...{ x, marker, time, reduced, inspect }}
              />
            ),
        )}
      </svg>
    </div>
  );
};

export const PlanFocus = <Id extends string>({
  node,
  detail,
  options,
  back,
  switchOperator,
  explanation,
  children,
}: {
  node: { id: Id; op: string };
  detail: string;
  options: { id: Id; label: string }[];
  back: () => void;
  switchOperator: (id: Id) => void;
  explanation: string;
  children: ReactNode;
}) => {
  return (
    <section className="fp-panel fp-focus" aria-label="Operator details">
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
    back: () => void;
    switchOperator: (id: PeakNode["id"]) => void;
    explanation: string;
  },
) => {
  const { node, back, explanation, run, switchOperator } = props;
  return (
    <PlanFocus
      {...{ node, back, explanation, switchOperator }}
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
