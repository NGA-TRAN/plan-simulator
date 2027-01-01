import { useId } from "react";
import { InspectMark } from "../common/Inspection.tsx";
import { PlanViewport, type PlanControls } from "./PlanViewport.tsx";
export { initialView } from "./PlanViewport.tsx";
import type {
  PeakEvent,
  PeakNode,
  peakSnapshot,
} from "../../core/fullPlans/hourlyPeak.ts";
import type {
  PeakFrame,
  PeakPlayback,
  TimedPeakEvent,
} from "../../core/fullPlans/peakPlayback.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../presentation/colors.ts";
import { transferPositions } from "../../presentation/batchFlow.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { bufferCaption } from "../common/OutputBuffer.tsx";

export const number = (value: number) => value.toLocaleString("en-US");
export const rowCount = (rows: number) =>
  `${number(rows)} ${rows === 1 ? "row" : "rows"}`;
export const shortMode = (
  node:
    PeakNode | { op: "AggregateExec"; fn: "MAX"; mode: "SinglePartitioned" },
) => {
  switch (node.op) {
    case "AggregateExec":
      return `${node.fn} · ${node.mode}`;
    case "RepartitionExec":
      return `Hash(${node.keys.join(", ")})`;
    case "ProjectionExec":
      return `AS ${node.alias}`;
    case "DataSourceExec":
      return "In-memory · partitions=4";
  }
};

type Snapshot = ReturnType<typeof peakSnapshot>;
function activity(id: PeakNode["id"], snapshot: Snapshot, frame: PeakFrame) {
  const parts = snapshot.nodes[id];
  // One stable lifecycle per operator. Individual transfers overlap work and
  // can be shorter than a frame; show their detail only in the diagram.
  if (frame.flights.some((event) => event.node === id)) return "Active";
  if (parts.every((p) => p.ended)) return "Done";
  if (
    frame.working.some((event) => event.node === id) ||
    parts.some((p) => p.inputRows || p.returned || p.ended)
  )
    return "Active";
  return "Waiting";
}

const treeDetail = (node: PeakNode) => {
  if (node.op === "DataSourceExec") return "rides · in memory";
  if (node.op === "ProjectionExec") return node.alias;
  return shortMode(node);
};

const partitionX = (p: number) => 344 + p * 166;
const height = 62;
const gap = 96;
const pitch = height + gap;
export const routingHeight = 76;
const width = 932;
const inputSpace = 96;
const outputSpace = 112;
const tokenHeight = 22;
const inputStride = 64;
const caption = (
  node: PeakNode,
  state: Snapshot["nodes"][string][number],
  assigned: number,
  working: boolean,
  sending: boolean,
) => {
  if (state.ended) return sending ? "Sending final batch" : "End of stream";
  if (node.id === "scan") return `${state.returned}/${assigned} batches`;
  if (working && !state.inputRows && !state.returned) {
    if (node.op === "AggregateExec") return "Aggregating";
    if (node.op === "RepartitionExec") return "Routing";
    return "Projecting";
  }
  if (state.pressureFlush) return "Flushed · table cleared";
  if (
    node.op === "AggregateExec" &&
    node.clustering === "Full" &&
    state.open.length
  ) {
    const group = state.open[0];
    const key =
      group.hour === undefined
        ? `Station ${group.station}`
        : `S${group.station} ${String(group.hour).padStart(2, "0")}:00`;
    return `${key} · ${number(group.trips)} so far`;
  }
  if (state.open.length)
    return `${number(state.inputRows)} read · ${number(state.open.length)} open`;
  if (!state.returned) return "Waiting";
  return `${state.returned} ${state.returned === 1 ? "batch" : "batches"}`;
};

export type Inspect = (event: PeakEvent, pending?: boolean) => void;

/** The same RecordBatch is inspectable before and after a memory scan. */
const PeakBatch = ({
  event,
  x,
  y,
  inspect,
  stage,
}: {
  event: TimedPeakEvent;
  x: number;
  y: number;
  inspect: Inspect;
  stage: "input" | "output" | "transfer";
}) => {
  const batch = event.output!;
  const pending = stage === "input";
  const memory = event.node === "scan";
  const origin = "source" in batch ? Number(batch.source) : event.partition;
  const rows = rowCount(batch.rows);
  const label = `${pending ? "input" : event.node} P${event.partition} ${batch.id}`;
  return (
    <DataBatch
      x={x}
      y={y}
      width={114}
      height={tokenHeight}
      color={PARTITION_COLORS[origin]}
      className="fp-batch"
      label={`Inspect ${label}`}
      data-stage={stage}
      data-batch-id={batch.id}
      onInspect={() => inspect(event, pending)}
      title={`${label} · ${rows}`}
    >
      <text x="54" y="15" textAnchor="middle" fontSize="11.5" fontWeight="600">
        {memory ? `${batch.id} · ` : `#${event.sequence} · `}
        {rows}
      </text>
    </DataBatch>
  );
};

// The fan-out belongs to the output side of the exchange. Fragments meet at
// their destination before the assembled batch travels to the final aggregate.
// Muted links show the topology, not traffic or observed hash buckets.
type RoutingRound = {
  partition: number;
  start: number;
  at: number;
  until: number;
  routes?: { to: number }[];
};

export const HashRoutes = ({
  id,
  events,
  time,
  reduced,
  outputX = partitionX,
  inputX = outputX,
}: {
  id: string;
  events: RoutingRound[];
  time: number;
  reduced: boolean;
  outputX?: (p: number) => number;
  inputX?: (p: number) => number;
}) => {
  // Successive pressure flushes reuse the same links. Draw each link
  // once, with only the current routing round's activity.
  const current = new Map<number, RoutingRound>();
  for (const event of events) {
    if (event.routes && (event.start <= time || !current.has(event.partition)))
      current.set(event.partition, event);
  }
  return (
    <g data-routing={id} pointerEvents="none">
      {[...current.entries()].flatMap(([from, event]) =>
        event.routes!.map(({ to }) => {
          const x = inputX(from),
            dest = outputX(to);
          const routing = time >= event.start && time < event.at;
          const active = time >= event.start && time < event.until;
          const progress = (time - event.start) / (event.at - event.start);
          const color = PARTITION_COLORS[from];
          const d = `M${x} 0 C${x} ${-routingHeight / 2} ${dest} ${-routingHeight / 2} ${dest} ${-routingHeight}`;
          return (
            <g key={`${from}-${to}`}>
              <path
                d={d}
                fill="none"
                stroke={active ? color : COLORS.edge}
                opacity={routing ? 0.7 : 0.35}
                strokeWidth={1.5}
              />
              {!reduced && routing && (
                <circle
                  r="3"
                  fill={color}
                  style={{
                    offsetPath: `path("${d}")`,
                    offsetDistance: `${progress * 100}%`,
                  }}
                />
              )}
            </g>
          );
        }),
      )}
    </g>
  );
};

export const PeakDiagram = ({
  run,
  snapshot,
  frame,
  related,
  inspect,
  ...controls
}: PlanControls<PeakNode["id"]> & {
  run: PeakPlayback;
  snapshot: Snapshot;
  frame: PeakFrame;
  related?: PeakNode["stage"];
  inspect: Inspect;
}) => {
  const { selected, reduced } = controls;
  const clip = useId().replace(/:/g, "");
  const { time, flights, working } = frame;
  // Prefer work closest to the root, even when the scan is still running.
  const states = new Map(
    run.outline.map(({ node }) => [
      node.id,
      activity(node.id, snapshot, frame),
    ]),
  );
  const target =
    run.outline.find(({ node }) => states.get(node.id) !== "Waiting")?.node
      .id ?? "scan";
  const offsets = [0];
  for (const node of run.nodes)
    offsets.push(
      offsets.at(-1)! +
        pitch +
        (node.op === "RepartitionExec" ? routingHeight : 0),
    );
  const h = outputSpace + offsets[run.nodes.length - 1] + height + inputSpace;
  const scanBottom = h - inputSpace;
  const margin =
    target === "result"
      ? outputSpace
      : target === "hash-count" || target === "hash-max"
        ? gap + routingHeight + height
        : gap;
  return (
    <PlanViewport
      {...controls}
      width={width}
      h={h}
      follow={{ id: target, margin, height, bottom: target === "scan" }}
      outline={run.outline.map((entry) => ({
        ...entry,
        detail: treeDetail(entry.node),
        state: states.get(entry.node.id)!,
      }))}
    >
      {(nodeProps) => (
        <>
          <defs>
            <clipPath id={`${clip}-gap`}>
              <rect x="0" y={-gap} width={width} height={gap} />
            </clipPath>
            <clipPath id={`${clip}-root`}>
              <rect
                x="0"
                y={32 - outputSpace}
                width={width}
                height={outputSpace - 32}
              />
            </clipPath>
            <clipPath id={`${clip}-input`}>
              <rect
                x="0"
                y={scanBottom}
                width={width}
                height={inputSpace - 27}
              />
            </clipPath>
          </defs>
          <text x="20" y="29" fontWeight="650">
            Output streams
          </text>
          <text x="20" y="49" fill={COLORS.muted}>
            {rowCount(snapshot.stations)} returned
          </text>
          <text x="20" y={h - 43} fontWeight="650">
            In-memory RecordBatches
          </text>
          <text x="20" y={h - 23} fill={COLORS.muted}>
            {run.data.sourcePartitions} input partitions → {run.scan.length}{" "}
            scan partitions
          </text>
          {run.scan.map((batches, p) => {
            const x = partitionX(p);
            const queue = run.events.filter(
              (e) =>
                e.node === "scan" &&
                e.partition === p &&
                e.output &&
                e.at > time &&
                e.at <= time + 2,
            );
            const waiting = batches.length - snapshot.nodes.scan[p].returned;
            return (
              <g key={p}>
                <path
                  d={`M${x} ${scanBottom + 63}v-61m-4 5 4-5 4 5`}
                  fill="none"
                  stroke={COLORS.edge}
                />
                <g clipPath={`url(#${clip}-input)`}>
                  {queue.map((e, index) => {
                    // The second batch advances into the first one's exact
                    // position as the first passes under the operator edge.
                    const y =
                      scanBottom +
                      (reduced ? index + 1 : e.at - time) * inputStride -
                      tokenHeight;
                    if (y >= h - 27) return null;
                    return (
                      <PeakBatch
                        key={e.output!.id}
                        event={e}
                        stage="input"
                        x={x}
                        y={y}
                        inspect={inspect}
                      />
                    );
                  })}
                </g>
                <text x={x} textAnchor="middle" y={h - 10} fill={COLORS.muted}>
                  {waiting
                    ? `Input P${batches[0].source} · ${waiting} waiting`
                    : "All batches read"}
                </text>
              </g>
            );
          })}
          {run.nodes.map((node, i) => {
            const y = h - offsets[i] - height - inputSpace;
            const partitions = snapshot.nodes[node.id];
            const updates = working.filter((e) => e.node === node.id);
            const transfers = flights.filter((e) => e.node === node.id);
            const active = states.get(node.id) === "Active";
            const done = states.get(node.id) === "Done";
            const isHash = node.op === "RepartitionExec";
            const linked = node.stage === related;
            return (
              <g key={node.id} transform={`translate(0 ${y})`}>
                <g
                  {...nodeProps(node.id)}
                  aria-label={`${node.op} · ${shortMode(node)}`}
                  data-related={linked || undefined}
                >
                  <title>
                    Select {node.op} · Double-click or use the magnifier for
                    details
                  </title>
                  <rect
                    data-surface="operator"
                    x="3"
                    y="0"
                    width={width - 6}
                    height={height}
                    rx="9"
                    fill={
                      linked ? COLORS.accentSurface : COLORS.operatorSurface
                    }
                    stroke={
                      selected === node.id || linked
                        ? COLORS.accent
                        : COLORS.operatorBorder
                    }
                    strokeWidth={linked ? 3 : selected === node.id ? 2 : 1}
                  />
                  <circle
                    cx="21"
                    cy="21"
                    r="4"
                    fill={
                      done
                        ? COLORS.success
                        : active
                          ? COLORS.accent
                          : COLORS.edge
                    }
                  />
                  <text x="33" y="26" fontSize="15" fontWeight="650">
                    {node.op}
                  </text>
                  <text x="33" y="45" fill={COLORS.muted} fontSize="12">
                    {shortMode(node)}
                  </text>
                  <InspectMark x={20} y={41} size={20} />
                  {partitions.map((state, p) => {
                    const x = partitionX(p),
                      color = PARTITION_COLORS[p];
                    const work = updates.find((e) => e.partition === p);
                    const showBuffer =
                      state.bufferedRows > 0 ||
                      (run.pressure && node.id === "hash-count");
                    return (
                      <g key={p} transform={`translate(${x} 0)`}>
                        <rect
                          data-surface="activity"
                          x="-76"
                          y="8"
                          width="152"
                          height="46"
                          rx="5"
                          fill={COLORS.activitySurface}
                          stroke={COLORS.border}
                          strokeDasharray={
                            state.bufferedRows ? "4 3" : undefined
                          }
                        />
                        {work && !reduced && (
                          <circle
                            cx="-71"
                            cy={
                              height -
                              ((time - work.start) / (work.at - work.start)) *
                                height
                            }
                            r="3"
                            fill={color}
                          />
                        )}
                        <text
                          x="-65"
                          y="27"
                          fill={dataInk(color)}
                          fontWeight="700"
                        >
                          P{p}
                        </text>
                        <text x="65" y="27" textAnchor="end" fontWeight="600">
                          {rowCount(state.outputRows)}
                        </text>
                        <text
                          data-buffer-caption={showBuffer ? "" : undefined}
                          x="0"
                          y="44"
                          fontSize="11.5"
                          textAnchor="middle"
                          fill={COLORS.muted}
                        >
                          {showBuffer
                            ? bufferCaption(state.bufferedRows, run.batchSize)
                            : caption(
                                node,
                                state,
                                run.scan[p].length,
                                !!work,
                                transfers.some((e) => e.partition === p),
                              )}
                        </text>
                      </g>
                    );
                  })}
                </g>
                {isHash && (
                  <HashRoutes
                    id={node.id}
                    events={run.events.filter((e) => e.node === node.id)}
                    time={time}
                    reduced={reduced}
                  />
                )}
                {partitions.map((state, p) => {
                  const outgoing = transfers.filter((e) => e.partition === p);
                  const x = partitionX(p);
                  const color = PARTITION_COLORS[p];
                  const root = node.id === "result";
                  const distance = root ? outputSpace - 32 : gap;
                  return (
                    <g
                      key={p}
                      transform={
                        isHash ? `translate(0 ${-routingHeight})` : undefined
                      }
                    >
                      <path
                        d={`M${x} 0v-${distance - 2}m-4 5 4-5 4 5`}
                        stroke={COLORS.edge}
                        strokeWidth={1.25}
                        opacity={0.8}
                        fill="none"
                      />
                      {root && (
                        <text
                          x={x}
                          y={18 - outputSpace}
                          textAnchor="middle"
                          fill={dataInk(color)}
                        >
                          P{p} · {state.returned}{" "}
                          {state.returned === 1 ? "batch" : "batches"}
                        </text>
                      )}
                      <g clipPath={`url(#${clip}-${root ? "root" : "gap"})`}>
                        {transferPositions(
                          outgoing,
                          time,
                          run.transfer,
                          0,
                          distance,
                          () => tokenHeight,
                          reduced,
                        ).map(({ batch: event, y }) => (
                          <PeakBatch
                            key={event.output!.id}
                            event={event}
                            stage={root ? "output" : "transfer"}
                            x={x}
                            y={y}
                            inspect={inspect}
                          />
                        ))}
                      </g>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </>
      )}
    </PlanViewport>
  );
};
