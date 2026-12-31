import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  joinPreview,
  joinPreviewFrame,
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
import { StationRows } from "../common/StationFlow.tsx";
import { usePlayback } from "../common/usePlayback.ts";
import { StationJoinScene } from "../lessons/hashJoin/StationJoinScene.tsx";
import { MemoryScanFlow } from "../lessons/source/MemoryScanFlow.tsx";
import {
  PlanFocus,
  PeakOperatorScene,
  inspectPeakBatch,
} from "./PeakFocus.tsx";
import { initialView, PlanViewport, type View } from "./PlanViewport.tsx";
import { PlanTransport, useReducedMotion } from "./PlanTransport.tsx";
import "./peakHour.css";
import "./joinPreview.css";

const details = {
  stations: "stations · sorted by id",
  scan: "rides · station, hour",
  count: "COUNT · SinglePartitioned",
  trips: "hourly counts · trips",
  join: "Inner · Partitioned · id = station_id",
};
const explain = {
  stations:
    "Each scan partition returns one batch of stations. HashJoinExec builds a local index from that batch.",
  scan: "Each ride scan starts when its own station lookup is ready. The four ranges contain the same station IDs on both sides.",
  count:
    "A new station or hour closes the previous count. The last count closes when this partition runs out of rides.",
  trips:
    "Keep station_id and the count, called trips. Dropping the hour does not move rows to a different partition.",
  join: "Each probe shows one lookup from its latest batch. Select it to inspect the matches. Each partition returns its buffered rows when its input ends.",
};
type Frame = ReturnType<typeof joinPreviewFrame>;
const width = 920;
const gap = 82;
const height = 78;
const joinCardY = 84;
const joinHeight = joinCardY + 70;
const column = 446;
const pitch = gap + height;
const token = 22;
const top = 108;
const cell = (column - 16) / 4;
const partitionX = (p: number) => 8 + (p + 0.5) * cell;
const probeX = width - column;
const fmt = (n: number) => n.toLocaleString("en-US");

function state(run: JoinPreview, id: BranchId, time: number) {
  const { start, end } = run.lifecycle.get(id)!;
  return time >= end ? "Done" : time >= start ? "Active" : "Waiting";
}

/** Each role enters its own side of the same join. The four colored
 * partitions keep their identities across both sources and all outputs. */
const Streams = ({
  run,
  frame,
  id,
  reduced,
  inspect,
}: {
  run: JoinPreview;
  frame: Frame;
  id: BranchId;
  reduced: boolean;
  inspect: (id: BranchId) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const source = id === "scan" || id === "stations";
  const { time } = frame;
  return (
    <g
      data-streams={id}
      transform={`translate(${id === "join" ? probeX : 0} 0)`}
    >
      <clipPath id={clip}>
        <rect y={-gap} width={width} height={gap} />
        {source && <rect y={height} width={column} height={50} />}
      </clipPath>
      {frame.parts.map((_, p) => {
        const x = partitionX(p);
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
            marker={false}
            color={PARTITION_COLORS[p]}
            className="fp-batch"
            label={`${pending ? "Input" : details[id]} P${p} · ${fmt(b.rows)} rows`}
            title={`${b.id} · ${b.rows} rows`}
            data-stage={pending ? "input" : "transfer"}
            data-batch-id={b.id}
            onInspect={() => inspect(id)}
          >
            <text
              x={45}
              y={15}
              textAnchor="middle"
              fontSize={12}
              fontWeight="600"
            >
              {fmt(b.rows)} {b.rows === 1 ? "row" : "rows"}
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
            {build
              ? "One index per partition"
              : `${frame.probeBatches} ${frame.probeBatches === 1 ? "batch" : "batches"} in · ${frame.joinBatches} out`}
          </text>
          {frame.parts.map((part, p) => {
            const color = PARTITION_COLORS[p];
            const label = build
              ? part.ready
                ? "Ready"
                : part.building
                  ? "Indexing"
                  : "Waiting"
              : part.returned
                ? "Done"
                : part.ready
                  ? ""
                  : "Waiting";
            const meter = cell - 24;
            return (
              <g key={p} transform={`translate(${12 + p * cell} ${joinCardY})`}>
                <rect
                  data-surface="activity"
                  width={cell - 8}
                  height={60}
                  rx={5}
                  fill={COLORS.activitySurface}
                  stroke={COLORS.border}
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
                  {label}
                </text>
                <text x={8} y={build ? 43 : 36} fontSize="12" fontWeight="600">
                  {build
                    ? `${part.buildRows} stations`
                    : part.returned
                      ? `${part.returned} returned`
                      : `${part.buffered} / ${fmt(target)}`}
                </text>
                {!build && (
                  <g data-buffer={part.buffered}>
                    <rect
                      x={8}
                      y={45}
                      width={meter}
                      height={6}
                      rx={3}
                      fill={COLORS.border}
                    />
                    <rect
                      x={8}
                      y={45}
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
  open: (title: string, content: ReactNode) => void;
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
        inspectBatch={(p, batch, pending) =>
          open(
            `RecordBatch ${batch.id}`,
            <StationRows
              title={`P${p} · ${pending ? "Not yet read" : "Returned to HashJoinExec"}`}
              columns={run.operator.plan.build.columns}
              rows={run.operator.run.build.batches[p][0].rows}
            />,
          )
        }
      />
    </>
  );
};

const OperatorDetail = ({
  run,
  frame,
  id,
  back,
  pause,
  switchOperator,
  reduced,
}: {
  run: JoinPreview;
  frame: Frame;
  id: BranchId;
  back: () => void;
  pause: () => void;
  switchOperator: (id: BranchId) => void;
  reduced: boolean;
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const probing = frame.time >= run.firstMatch;
  useLayoutEffect(() => {
    const scroll = detail.current?.querySelector(".hashjoin-flow-scroll");
    if (!scroll || !probing || scroll.scrollLeft > 0) return;
    const probe = scroll
      .querySelector("[data-join-probe]")!
      .getBoundingClientRect();
    const box = scroll.getBoundingClientRect();
    if (probe.right > box.right) scroll.scrollLeft = probe.left - box.left - 12;
  }, [probing, id]);
  const [selection, setSelection] = useState<{
    title: string;
    content: ReactNode;
  }>();
  const open = (title: string, content: ReactNode) => {
    pause();
    setSelection({ title, content });
    dialog.current?.showModal();
  };
  const node = run.outline.find((entry) => entry.node.id === id)!.node;
  return (
    <PlanFocus
      {...{ node, back, switchOperator }}
      detail={details[id]}
      explanation={explain[id]}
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
            time={frame.time}
            transfer={run.transfer}
            target={run.batchSize}
            inspect={(content) => open("Join data", content)}
          />
        </div>
      ) : node.id === "stations" ? (
        <StationScan run={run} time={frame.time} open={open} />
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
      <dialog
        ref={dialog}
        aria-label={selection?.title}
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => setSelection(undefined)}
      >
        <div className="fp-heading">
          <h2>{selection?.title}</h2>
          <button
            className="button secondary"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <div className="fp-dialog-body">{selection?.content}</div>
      </dialog>
    </PlanFocus>
  );
};

const JoinPreviewPage = () => {
  const [run] = useState(() => joinPreview());
  const player = usePlayback(run.duration, run);
  const { time } = player;
  const frame = joinPreviewFrame(run, time);
  const reduced = useReducedMotion();
  const [selected, select] = useState<BranchId>("join");
  const [treeOpen, setTree] = useState(false);
  const [view, setView] = useState<View>(() => ({
    ...initialView(true),
    top: 0,
    zoom: 0.9,
  }));
  const [focused, setFocused] = useState(false);
  const [fromTree, setFromTree] = useState(false);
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
  const outline = run.outline.map((entry) => ({
    ...entry,
    detail: details[entry.node.id],
    state: state(run, entry.node.id, time),
  }));
  // Follow the initial build once, then the probe front. The retained
  // hash table must not keep stealing focus from the ride scan.
  const target = frame.matched
    ? "join"
    : ((["trips", "count", "scan"] as const).find(
        (id) => state(run, id, time) !== "Waiting",
      ) ?? "stations");
  let step = 0;
  while (step + 1 < run.stops.length && run.stops[step + 1] <= time) step++;
  return (
    <main className="fp-main fp-shell fp-join-preview">
      <div className="fp-page">
        <div
          className="fp-pane"
          onKeyDown={(e) => {
            if (focused && e.key === "Escape") back();
          }}
        >
          <div className="fp-intro">
            <div>
              <h1>Peak hour counts · Inside the join</h1>
              <p>
                4 sorted station ranges · DataFusion 56 · Modeled execution, not
                a recording. This preview stops at the input to MAX.
              </p>
            </div>
            <div className="fp-jumps">
              <button onClick={() => player.seek(run.firstMatch)}>
                First match
              </button>
              <button
                onClick={() => player.seek(run.firstReturn + run.transfer / 2)}
              >
                First batch to MAX
              </button>
            </div>
          </div>
          <PlanTransport
            player={player}
            step={step}
            end={run.stops.length - 1}
            seek={(i) => player.seek(run.stops[i])}
          />
          <div className="fp-summary" aria-label="Join progress">
            <span>
              <strong>
                {fmt(frame.parts.reduce((n, p) => n + p.rows.scan, 0))}
              </strong>{" "}
              rides read
            </span>
            <span>
              <strong>{frame.matched}</strong> matched ·{" "}
              <strong>{frame.buffered}</strong> buffered ·{" "}
              <strong>{frame.returned}</strong> returned to MAX
            </span>
          </div>
          <div className="fp-workspace">
            {focused ? (
              <OperatorDetail
                {...{ run, frame, back, reduced }}
                switchOperator={(id) => {
                  select(id);
                  setView((prev) => ({ ...prev, follow: false }));
                }}
                id={selected}
                pause={player.pause}
              />
            ) : (
              <PlanViewport
                {...{
                  reduced,
                  selected,
                  select,
                  treeOpen,
                  focus,
                  restoreFocus,
                  view,
                  setView,
                  outline,
                  width,
                }}
                comparing={false}
                restoreTree={fromTree}
                toggleTree={() => setTree(!treeOpen)}
                follow={{
                  id: target,
                  height: target === "join" ? joinHeight : height,
                  margin: gap,
                  horizontal: true,
                  bottom: target === "scan",
                }}
                h={top + joinHeight - height + 4 * pitch}
              >
                {(nodeProps) => (
                  <>
                    <text
                      x={probeX + column / 2}
                      y={14}
                      textAnchor="middle"
                      fontWeight="650"
                    >
                      To MAX · joined rows
                    </text>
                    {outline.map(({ node, depth, detail, state, branch }) => {
                      const id = node.id;
                      const root = id === "join";
                      const w = root ? width : column;
                      const x = branch === "probe" ? probeX : 0;
                      return (
                        <g
                          key={id}
                          transform={`translate(${x} ${top + depth * pitch + (root ? 0 : joinHeight - height)})`}
                        >
                          <Streams
                            {...{ run, frame, id, reduced }}
                            inspect={focus}
                          />
                          <g
                            {...nodeProps(id)}
                            aria-label={`${node.op} · ${detail}`}
                          >
                            <rect
                              data-surface="operator"
                              x={2}
                              width={w - 4}
                              height={root ? joinHeight : height}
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
                              x={w - 16}
                              y={23}
                              textAnchor="end"
                              fill={COLORS.muted}
                            >
                              {detail}
                            </text>
                            {root ? (
                              <JoinSides frame={frame} target={run.batchSize} />
                            ) : (
                              frame.parts.map((part, p) => (
                                <g
                                  key={p}
                                  transform={`translate(${12 + p * cell} 32)`}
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
                                    y={23}
                                    fill={dataInk(PARTITION_COLORS[p])}
                                    fontWeight="650"
                                  >
                                    P{p}
                                  </text>
                                  <text
                                    x={cell - 17}
                                    y={23}
                                    textAnchor="end"
                                    fontWeight="600"
                                  >
                                    {fmt(part.rows[id])}
                                  </text>
                                </g>
                              ))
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
        </div>
      </div>
    </main>
  );
};

export default JoinPreviewPage;
