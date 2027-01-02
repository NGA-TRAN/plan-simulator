import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type joinPreviewFrame,
  joinRideFocus,
  type BranchId,
  type JoinPreview,
} from "../../core/fullPlans/joinPreview.ts";
import { prepareMemoryScan, scanFrame } from "../../core/memoryScanFrame.ts";
import { transferPositions } from "../../presentation/batchFlow.ts";
import {
  COLORS,
  dataInk,
  PARTITION_COLORS,
} from "../../presentation/colors.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { InspectMark } from "../common/Inspection.tsx";
import { bufferCaption } from "../common/OutputBuffer.tsx";
import { StationRows } from "../common/StationFlow.tsx";
import type { FullPlanLessonProps } from "../../fullPlans/contract.ts";
import { StationJoinScene } from "../lessons/hashJoin/StationJoinScene.tsx";
import { MemoryScanFlow } from "../lessons/source/MemoryScanFlow.tsx";
import {
  PlanFocus,
  PeakOperatorScene,
  inspectPeakBatch,
} from "./PeakFocus.tsx";
import { PlanShell, PlanViewport } from "./PlanViewport.tsx";
import type { ZoomView } from "./DiagramZoom.tsx";
import { HashRoutes, routingHeight, rowCount } from "./PeakDiagram.tsx";
import {
  LayoutChoice,
  usePlanNavigation,
  useReducedMotion,
} from "./PlanTransport.tsx";
import { JoinExchange, inspectExchangeBatch } from "./JoinExchange.tsx";
import { usePlanInspector, type OpenInspector } from "./usePlanInspector.tsx";
import {
  JoinControls,
  JoinComparison,
  joinSample,
  useJoinPlan,
  type PaneActions,
  type JoinPlan,
} from "./JoinControls.tsx";

const detailsFor = ({ layout }: JoinPreview): Record<BranchId, string> => ({
  stations:
    layout === "ranges" ? "stations · sorted by id" : "stations · one batch",
  scan:
    layout === "ranges" ? "rides · station, hour" : "rides · mixed stations",
  count:
    layout === "ranges"
      ? "COUNT · SinglePartitioned"
      : "COUNT · FinalPartitioned",
  "partial-count": "COUNT · Partial",
  "hash-count": "Hash(station_id, start_hour)",
  "hash-stations": "Hash(id)",
  "hash-trips": "Hash(station_id)",
  trips: "hourly counts · trips",
  join: "Inner · Partitioned · id = station_id",
  max: "MAX · SinglePartitioned",
  result: "id, name, busiest_hour_trips",
});
function rideScanExplanation(layout: JoinPreview["layout"], frame: Frame) {
  if (!frame.parts.some((part) => part.ready)) {
    return layout === "ranges"
      ? "Waiting for HashJoinExec to index the stations. Each ride scan starts when its own partition’s index is ready."
      : "Waiting for HashJoinExec to finish its first station index. Its first request to RepartitionExec can start all four ride scans.";
  }
  return layout === "ranges"
    ? "Each ride scan starts when its own station lookup is ready. The four ranges contain the same station IDs on both sides."
    : "The scan redistributes existing batches at planning time. It does not group rides by station.";
}

const explainFor = (
  { layout, rides }: JoinPreview,
  frame: Frame,
): Record<BranchId, string> => ({
  stations:
    layout === "original"
      ? "One scan returns all 24 stations. RepartitionExec sends each station to its build partition."
      : "The four station scans start together in this example. Each returns one batch for its own HashJoinExec index.",
  scan: rideScanExplanation(layout, frame),
  "partial-count": rides.pressure
    ? "Simulated pressure clears the table after each batch. The same station and hour can appear again in a later batch."
    : "Count each station and hour within one scan partition. Other partitions may have rides for the same hour.",
  "hash-count": rides.pressure
    ? `Combine partial counts for the same station and hour in one partition. Each output returns ${fmt(rides.batchSize)} rows at a time, then its remainder at end of input.`
    : "Send partial counts for the same station and hour to one partition so they can be added together.",
  "hash-stations":
    "Route the station IDs to four build partitions. The probe side uses the same assignment.",
  "hash-trips":
    "Hours for one station may be in different partitions. Route all its counts to the partition holding its station index.",
  count:
    layout === "original"
      ? "Combine the partial counts for each station and hour before projecting trips."
      : "A new station or hour closes the previous count. The last count closes when this partition runs out of rides.",
  trips:
    "Keep station_id and the count, called trips. Dropping the hour does not move rows to a different partition.",
  join: "Each probe shows one row from its current batch or its latest completed batch. Matches enter the buffer after lookup. Each partition returns its buffer at end of input.",
  max:
    layout === "ranges"
      ? "Group by id and name. Only id is ordered, so a change of id closes the previous station’s MAX."
      : "Group by id and name. Each station’s matches arrive in one partition, but there is no ordering to close a group early.",
  result:
    "Return the station id, name and highest hourly count. Stations with no rides did not match the inner join.",
});
type Frame = ReturnType<typeof joinPreviewFrame>;
const width = 920;
const gap = 82;
const height = 78;
const joinCardY = 84;
const joinCardHeight = 76;
const joinHeight = joinCardY + joinCardHeight + 10;
const column = 446;
const token = 22;
const top = 108;
const cell = (column - 16) / 4;
const partitionX = (p: number) => 8 + (p + 0.5) * cell;
const probeX = width - column;
const singleScan = (run: JoinPreview, id: BranchId) =>
  id === "stations" && run.layout === "original";
const fmt = (n: number) => n.toLocaleString("en-US");

// Lay out each child from its consumer, so an exchange only lengthens
// its own branch. Its output batches start where the routing curves end.
function joinLayout(run: JoinPreview) {
  const bottoms = new Map<BranchId, number>();
  const entries = run.outline.map((entry) => {
    const { node, consumer } = entry;
    const y =
      (consumer ? bottoms.get(consumer.id)! + gap : top) +
      (node.op === "RepartitionExec" ? routingHeight : 0);
    bottoms.set(node.id, y + (node.id === "join" ? joinHeight : height));
    return { ...entry, y };
  });
  return { entries, height: Math.max(...bottoms.values()) + gap };
}

function routingRounds(run: JoinPreview, id: BranchId) {
  if (id === "hash-count") return run.rides.events.filter((e) => e.node === id);
  const exchange =
    id === "hash-stations" ? run.buildExchange : run.probeExchange;
  return exchange!.work.map(({ input, batch, routes }) => ({
    partition: input,
    start: batch.start,
    at: batch.at,
    until: batch.at + run.transfer,
    routes: routes.map((route) => ({ to: route.output! })),
  }));
}

function state(run: JoinPreview, id: BranchId, time: number) {
  const { start, end } = run.lifecycle.get(id)!;
  return time >= end ? "Done" : time >= start ? "Active" : "Waiting";
}

function inspectStations(
  run: JoinPreview,
  open: OpenInspector,
  p: number,
  pending: boolean,
) {
  const batch = run.stationBatches[p];
  open(
    `RecordBatch ${batch.id}`,
    <StationRows
      title={`P${p} · ${pending ? "Not yet read" : run.buildExchange ? "Returned to RepartitionExec" : "Returned to HashJoinExec"}`}
      columns={run.operator.plan.build.columns}
      rows={batch.rows}
    />,
  );
}

/** Resolve the clicked transfer, not the latest output of its producer. */
function inspectTransfer(
  run: JoinPreview,
  open: OpenInspector,
  { from, source, id }: JoinPreview["transfers"][number],
  pending: boolean,
) {
  if (from === "stations") return inspectStations(run, open, source, pending);
  if (from === "hash-stations" || from === "hash-trips") {
    // The two station exchanges each return one batch per partition.
    const exchange =
      from === "hash-stations" ? run.buildExchange! : run.probeExchange!;
    return inspectExchangeBatch(open, exchange.key, exchange.outputs[source]);
  }
  const event = run.rides.events.find(
    (e) => e.node === from && e.partition === source && e.output?.id === id,
  )!;
  inspectPeakBatch(run.rides.nodes, open, event, pending);
}

/** Each role enters its own side of the same join. The four colored
 * partitions keep their identities across both sources and all outputs. */
const Streams = ({
  run,
  frame,
  id,
  reduced,
  open,
}: {
  run: JoinPreview;
  frame: Frame;
  id: BranchId;
  reduced: boolean;
  open: OpenInspector;
}) => {
  const clip = useId().replace(/:/g, "");
  const source = id === "scan" || id === "stations";
  const exchange =
    id === "hash-count" || id === "hash-trips" || id === "hash-stations";
  const { time } = frame;
  return (
    <g
      data-streams={id}
      transform={`translate(${id === "join" ? probeX : 0} ${exchange ? -routingHeight : 0})`}
    >
      <clipPath id={clip}>
        <rect y={-gap} width={width} height={gap} />
        {source && <rect y={height} width={column} height={50} />}
      </clipPath>
      {frame.parts.map((_, p) => {
        if (singleScan(run, id) && p > 0) return null;
        const x = singleScan(run, id) ? column / 2 : partitionX(p);
        const outgoing = frame.flights.filter(
          (b) => b.from === id && b.source === p,
        );
        const next = source
          ? run.transfers
              .filter((b) => b.from === id && b.source === p && b.at > time)
              .slice(0, 2)
          : [];
        const glyph = (
          b: JoinPreview["transfers"][number],
          y: number,
          pending = false,
        ) => (
          <DataBatch
            key={b.id}
            x={x}
            y={y}
            width={90}
            height={token}
            color={PARTITION_COLORS[p]}
            className="fp-batch"
            label={`Inspect ${pending ? "input" : detailsFor(run)[id]} P${p} ${b.id} · ${rowCount(b.rows)}`}
            title={`${detailsFor(run)[id]} · ${b.id} · ${rowCount(b.rows)}`}
            data-stage={pending ? "input" : "transfer"}
            data-batch-id={b.id}
            onInspect={() => inspectTransfer(run, open, b, pending)}
          >
            <text
              x={45}
              y={15}
              textAnchor="middle"
              fontSize={12}
              fontWeight="600"
            >
              {rowCount(b.rows)}
            </text>
          </DataBatch>
        );
        return (
          <g key={p}>
            <path
              data-stream={p}
              d={`M${x} 0v-${gap - 2}m-4 5 4-5 4 5`}
              stroke={COLORS.edge}
              fill="none"
            />
            <g clipPath={`url(#${clip})`}>
              {transferPositions(
                outgoing,
                time,
                run.transfer,
                0,
                gap,
                () => token,
                reduced,
              ).map(({ batch, y }) => glyph(batch, y))}
              {next.map((b, index) => {
                const progress = reduced ? 1 : Math.min(1, next[0].at - time);
                const y = height + (progress + index) * 50 - token;
                return y < height + 50 ? glyph(b, y, true) : null;
              })}
            </g>
          </g>
        );
      })}
      {source && (
        <text
          x={column / 2}
          y={height + 65}
          textAnchor="middle"
          fill={COLORS.muted}
        >
          In memory · {id === "stations" ? "24 stations" : "81,920 rides"}
        </text>
      )}
    </g>
  );
};

function probeSummary(frame: Frame) {
  const received = frame.probeBatches + frame.working.probe.length;
  return `${received} ${received === 1 ? "batch" : "batches"} in · ${frame.joinBatches} out`;
}

const JoinSides = ({ frame, target }: { frame: Frame; target: number }) => (
  <>
    {/* Static index dependencies, distinct from the moving batch streams. */}
    {frame.parts.map((_, p) => {
      const x = partitionX(p);
      const to = probeX + x;
      const rail = joinCardY - 11 - p * 6;
      const color = PARTITION_COLORS[p];
      return (
        <g key={p} fill={color}>
          <title>
            Probe P{p} uses the Build P{p} station index
          </title>
          <path
            data-index-link={p}
            d={`M${x} ${joinCardY} V${rail} H${to} V${joinCardY - 4}`}
            stroke={color}
            strokeWidth="1.6"
            strokeDasharray="1 4"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx={x} cy={joinCardY - 2} r="2" />
          <path d={`M${to} ${joinCardY} l-4 -6 h8 Z`} />
        </g>
      );
    })}
    {(["build", "probe"] as const).map((side) => {
      const build = side === "build";
      return (
        <g
          key={side}
          data-join-side={side}
          data-follow-anchor={!build || undefined}
          transform={`translate(${build ? 0 : probeX} 0)`}
        >
          <text x="14" y="46" fontWeight="650">
            {build ? "Build · station index" : "Probe · buffered matches"}
          </text>
          <text
            x={column - 14}
            y="46"
            fill={COLORS.muted}
            textAnchor="end"
            fontSize="12"
          >
            {build ? "One index per partition" : probeSummary(frame)}
          </text>
          {frame.parts.map((part, p) => {
            const color = PARTITION_COLORS[p];
            const buildStatus = part.ready
              ? "Ready"
              : part.building
                ? "Indexing"
                : "Waiting";
            const probeStatus = frame.join.ended[p]
              ? "Done"
              : frame.working.probe.some(({ partition }) => partition === p)
                ? "Probing"
                : "Waiting";
            const meter = cell - 24;
            return (
              <g key={p} transform={`translate(${12 + p * cell} ${joinCardY})`}>
                <rect
                  data-surface="activity"
                  width={cell - 8}
                  height={joinCardHeight}
                  rx={5}
                  fill={COLORS.activitySurface}
                  stroke={COLORS.border}
                  strokeDasharray={!build && part.buffered ? "4 3" : undefined}
                />
                <text x={8} y={18} fill={dataInk(color)} fontWeight="650">
                  P{p}
                </text>
                <text
                  x={cell - 16}
                  y={18}
                  textAnchor="end"
                  fontSize="11.5"
                  fill={part.ready && build ? COLORS.success : COLORS.muted}
                >
                  {build ? buildStatus : probeStatus}
                </text>
                <text
                  x={8}
                  y={build ? 48 : 36}
                  fontSize="12"
                  fontWeight="600"
                  data-returned={build ? undefined : part.returned}
                >
                  {build
                    ? `${part.buildRows} stations`
                    : `${part.returned} returned`}
                </text>
                {!build && (
                  <g data-output-buffer={part.buffered}>
                    <text
                      data-buffer-caption=""
                      x={(cell - 8) / 2}
                      y={53}
                      textAnchor="middle"
                      fontSize="10"
                      textLength={cell - 18}
                      lengthAdjust="spacingAndGlyphs"
                    >
                      {bufferCaption(part.buffered, target)}
                    </text>
                    <rect
                      x={8}
                      y={61}
                      width={meter}
                      height={6}
                      rx={3}
                      fill={COLORS.border}
                    />
                    <rect
                      x={8}
                      y={61}
                      width={(meter * part.buffered) / target}
                      height={6}
                      rx={2}
                      fill={color}
                    />
                  </g>
                )}
              </g>
            );
          })}
        </g>
      );
    })}
  </>
);

const StationScan = ({
  run,
  time,
  open,
}: {
  run: JoinPreview;
  time: number;
  open: OpenInspector;
}) => {
  const { plan, schedule } = run.stations;
  const scan = useMemo(() => prepareMemoryScan(plan), [plan]);
  return (
    <>
      <p className="fp-source">
        Stations · {plan.partitions} scan partitions · partition_sizes=[
        {plan.partitionSizes.join(", ")}]
      </p>
      <MemoryScanFlow
        frame={scanFrame(scan, schedule, time)}
        transferDuration={run.transfer}
        inspect={(content) => open("RecordBatch", content)}
        inspectBatch={(p, _batch, pending) =>
          inspectStations(run, open, p, pending)
        }
      />
    </>
  );
};

const OperatorDetail = ({
  run,
  frame,
  zoomView,
  id,
  back,
  open,
  switchOperator,
  reduced,
}: {
  run: JoinPreview;
  frame: Frame;
  zoomView: ZoomView;
  id: BranchId;
  back: () => void;
  open: OpenInspector;
  switchOperator: (id: BranchId) => void;
  reduced: boolean;
}) => {
  const detail = useRef<HTMLDivElement>(null);
  const probing =
    frame.working.probe.length > 0 || frame.time >= run.firstMatch;
  useLayoutEffect(() => {
    const scroll = detail.current?.querySelector(".hashjoin-flow-scroll");
    if (!scroll || !probing || scroll.scrollLeft > 0) return;
    const probe = scroll
      .querySelector("[data-join-probe]")!
      .getBoundingClientRect();
    const box = scroll.getBoundingClientRect();
    if (probe.right > box.right) scroll.scrollLeft = probe.left - box.left - 12;
  }, [probing, id]);
  const node = run.outline.find((entry) => entry.node.id === id)!.node;
  const details = detailsFor(run);
  return (
    <PlanFocus
      {...{ node, back, switchOperator, zoomView }}
      detail={details[id]}
      explanation={explainFor(run, frame)[id]}
      options={run.outline.map(({ node }) => ({
        id: node.id,
        label: `${node.op} · ${details[node.id]}`,
      }))}
    >
      {node.id === "join" ? (
        <div ref={detail}>
          <StationJoinScene
            join={run.operator}
            state={frame.join}
            working={frame.working}
            time={frame.time}
            transfer={run.transfer}
            target={run.batchSize}
            inspect={(content) => open("Join data", content)}
          />
        </div>
      ) : node.id === "stations" ? (
        <StationScan run={run} time={frame.time} open={open} />
      ) : node.id === "hash-stations" || node.id === "hash-trips" ? (
        <JoinExchange
          exchange={
            node.id === "hash-stations"
              ? run.buildExchange!
              : run.probeExchange!
          }
          time={frame.time}
          {...{ reduced, open }}
        />
      ) : (
        <PeakOperatorScene
          {...joinRideFocus(run, frame.time)}
          {...{ node, reduced, open }}
          run={run.rides}
          inspect={(event, pending) =>
            inspectPeakBatch(run.rides.nodes, open, event, pending)
          }
        />
      )}
    </PlanFocus>
  );
};

const JoinPane = ({
  plan,
  reduced,
  ...actions
}: PaneActions & { plan: JoinPlan; reduced: boolean }) => {
  const {
    run,
    player,
    frame,
    selected,
    select,
    view,
    setView,
    focused,
    setFocused,
    fromTree,
    setFromTree,
    workspace,
  } = plan;
  const { time } = player;
  const { open, dialog } = usePlanInspector(actions.pause);
  const details = detailsFor(run);
  const [restoreFocus, restore] = useState(false);
  const focus = (id: BranchId, tree = false) => {
    select(id);
    setFromTree(tree);
    setFocused(true);
  };
  const back = () => {
    restore(true);
    setFocused(false);
  };
  const layout = useMemo(() => joinLayout(run), [run]);
  const { counts } = plan.snapshot;
  const outline = layout.entries.map((entry) => ({
    ...entry,
    detail: details[entry.node.id],
    state: state(run, entry.node.id, time),
  }));
  // Follow the initial build once, then the probe front. The retained
  // hash table must not keep stealing focus from the ride scan.
  const target =
    outline.find(
      ({ node: { id }, state }) =>
        state !== "Waiting" && (id === "max" || id === "result"),
    )?.node.id ??
    (frame.matched
      ? "join"
      : (outline.find(
          ({ branch, state }) => branch === "probe" && state !== "Waiting",
        )?.node.id ??
        outline.find(
          ({ branch, state }) => branch === "build" && state !== "Waiting",
        )?.node.id ??
        "stations"));
  return (
    <div
      className="fp-pane"
      onKeyDown={(e) => {
        if (focused && e.key === "Escape") back();
      }}
    >
      <JoinControls plan={plan} open={open} {...actions} />
      <div className="fp-workspace" ref={workspace}>
        {focused ? (
          <OperatorDetail
            zoomView={plan}
            {...{ run, frame, back, reduced }}
            switchOperator={(id) => {
              select(id);
              setView((prev) => ({ ...prev, follow: false }));
            }}
            id={selected}
            open={open}
          />
        ) : (
          <PlanViewport
            {...{
              reduced,
              selected,
              select,
              focus,
              restoreFocus,
              view,
              setView,
              outline,
              width,
            }}
            comparing={!!actions.expand}
            restoreTree={fromTree}
            follow={{
              id: target,
              initial: "join",
              height: target === "join" ? joinHeight : height,
              margin:
                gap + (target.startsWith("hash-") ? routingHeight + height : 0),
              horizontal: true,
              bottom: target === "scan",
            }}
            h={layout.height}
          >
            {(nodeProps) => (
              <>
                <text
                  x={probeX + column / 2}
                  y={14}
                  textAnchor="middle"
                  fontWeight="650"
                >
                  Query result · {frame.results.length} stations
                </text>
                {outline.map(({ node, y, detail, state, branch }) => {
                  const id = node.id;
                  const isJoin = id === "join";
                  const w = isJoin ? width : column;
                  const x =
                    branch === "probe" || id === "max" || id === "result"
                      ? probeX
                      : 0;
                  const one = singleScan(run, id);
                  const showState =
                    counts &&
                    (id === "partial-count" ||
                      id === "hash-count" ||
                      id === "count");
                  return (
                    <g key={id} transform={`translate(${x} ${y})`}>
                      {node.op === "RepartitionExec" && (
                        <HashRoutes
                          {...{ id, time, reduced }}
                          events={routingRounds(run, id)}
                          inputX={
                            id === "hash-stations"
                              ? () => column / 2
                              : partitionX
                          }
                          outputX={partitionX}
                        />
                      )}
                      <Streams {...{ run, frame, id, reduced, open }} />
                      <g
                        {...nodeProps(id)}
                        aria-label={`${node.op} · ${detail}`}
                      >
                        <title>
                          Select {node.op} · Double-click or use the magnifier
                          for details
                        </title>
                        <rect
                          data-surface="operator"
                          x={2}
                          width={w - 4}
                          height={isJoin ? joinHeight : height}
                          rx={9}
                          fill={COLORS.operatorSurface}
                          stroke={
                            selected === id
                              ? COLORS.accent
                              : COLORS.operatorBorder
                          }
                          strokeWidth={selected === id ? 2 : 1}
                        />
                        <circle
                          cx={18}
                          cy={18}
                          r={4}
                          fill={
                            state === "Active"
                              ? COLORS.accent
                              : state === "Done"
                                ? COLORS.success
                                : COLORS.edge
                          }
                        />
                        <text x={30} y={23} fontSize={15} fontWeight="650">
                          {node.op}
                        </text>
                        <text
                          x={w - 34}
                          y={23}
                          textAnchor="end"
                          fill={COLORS.muted}
                        >
                          {detail}
                        </text>
                        <InspectMark x={w - 17} y={18} size={20} />
                        {isJoin ? (
                          <JoinSides frame={frame} target={run.batchSize} />
                        ) : (
                          frame.parts.map((part, p) =>
                            one && p > 0 ? null : (
                              <g
                                key={p}
                                transform={`translate(${12 + (one ? 1.5 : p) * cell} 32)`}
                              >
                                <rect
                                  data-surface="activity"
                                  width={cell - 8}
                                  height={36}
                                  rx={5}
                                  fill={COLORS.activitySurface}
                                  stroke={COLORS.border}
                                />
                                <text
                                  x={8}
                                  y={showState ? 15 : 23}
                                  fill={dataInk(PARTITION_COLORS[p])}
                                  fontWeight="650"
                                >
                                  P{p}
                                </text>
                                <text
                                  x={cell - 17}
                                  y={showState ? 15 : 23}
                                  textAnchor="end"
                                  fontWeight="600"
                                >
                                  {fmt(part.rows[id])}
                                </text>
                                {showState && (
                                  <text
                                    data-buffer-caption={
                                      id === "hash-count" ? "" : undefined
                                    }
                                    x={(cell - 8) / 2}
                                    y={30}
                                    textAnchor="middle"
                                    fontSize={10}
                                    fill={COLORS.muted}
                                    textLength={
                                      id === "hash-count"
                                        ? cell - 18
                                        : undefined
                                    }
                                    lengthAdjust="spacingAndGlyphs"
                                  >
                                    {id === "hash-count"
                                      ? bufferCaption(
                                          counts[id][p].bufferedRows,
                                          run.batchSize,
                                        )
                                      : counts[id][p].pressureFlush
                                        ? "Flushed · cleared"
                                        : `${fmt(counts[id][p].open.length)} open groups`}
                                  </text>
                                )}
                              </g>
                            ),
                          )
                        )}
                      </g>
                    </g>
                  );
                })}
              </>
            )}
          </PlanViewport>
        )}
      </div>
      {dialog}
    </div>
  );
};

const JoinPreviewPage = (props: FullPlanLessonProps) => {
  const plans = {
    original: useJoinPlan("original"),
    ranges: useJoinPlan("ranges"),
  };
  const reduced = useReducedMotion();
  const navigation = usePlanNavigation(
    props,
    plans.original.player.pause,
    plans.ranges.player.pause,
  );
  if (!props.active) return null;
  const { comparing, single, pause } = navigation;
  return (
    <PlanShell className="fp-join-preview">
      <div className={`fp-page${comparing ? " fp-compare" : ""}`}>
        <div className="fp-intro">
          <div>
            <h1>{joinSample.label}</h1>
            <p>
              Match hourly counts to station names, then find each station’s
              highest count.
            </p>
            <p>
              Modeled from the DataFusion physical plan, not a recorded run.
            </p>
          </div>
          <LayoutChoice navigation={navigation} layouts={joinSample.layouts} />
        </div>
        {comparing && (
          <JoinComparison mixed={plans.original} sorted={plans.ranges} />
        )}
        <div className="fp-plans">
          {(comparing
            ? [plans.original, plans.ranges]
            : [plans[props.layout]]
          ).map((plan) => (
            <JoinPane
              key={plan.run.layout}
              {...{ plan, reduced, pause }}
              expand={comparing ? () => single(plan.run.layout) : undefined}
              onOpenInQueryEngine={props.onOpenInQueryEngine}
            />
          ))}
        </div>
      </div>
    </PlanShell>
  );
};

export default JoinPreviewPage;
