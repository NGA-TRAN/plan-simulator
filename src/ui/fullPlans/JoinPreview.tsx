import { useId, useState } from "react";
import {
  joinPreview,
  joinPreviewFrame,
  type BranchId,
  type JoinPreview,
} from "../../core/fullPlans/joinPreview.ts";
import { transferPositions } from "../../presentation/batchFlow.ts";
import {
  COLORS,
  dataInk,
  PARTITION_COLORS,
} from "../../presentation/colors.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { usePlayback } from "../common/usePlayback.ts";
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
    "Each partition builds a local lookup from one batch of stations. The lookup stays in the join while it processes hourly counts.",
  scan: "Each ride scan starts when its own station lookup is ready. The four ranges contain the same station IDs on both sides.",
  count:
    "A new station or hour closes the previous count. The last count closes when this partition runs out of rides.",
  trips:
    "Keep station_id and the count, called trips. Dropping the hour does not move rows to a different partition.",
  join: "Each hourly count finds one station. Matches stay in the local output buffer until this partition finishes probing.",
};
type Frame = ReturnType<typeof joinPreviewFrame>;
const width = 920;
const gap = 82;
const height = 78;
const ports = 24;
const column = 446;
const pitch = gap + height;
const token = 22;
const top = 94;
const cellWidth = (id: BranchId) => ((id === "join" ? width : column) - 16) / 4;
const fmt = (n: number) => n.toLocaleString("en-US");

function partitionLabel(id: BranchId, part: Frame["parts"][number]) {
  if (id !== "join") return fmt(part.rows[id]);
  if (part.returned) return `${part.returned} returned`;
  if (part.matched) return `${part.buffered} buffered`;
  if (part.ready) return "Build ready";
  return part.building ? "Building" : "Waiting";
}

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
  const step = cellWidth(id);
  return (
    <g>
      <clipPath id={clip}>
        <rect y={-gap} width={width} height={gap} />
        {source && <rect y={height} width={column} height={50} />}
      </clipPath>
      {frame.parts.map((_, p) => {
        const x = 8 + (p + 0.5) * step;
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

const Buffers = ({ frame, target }: { frame: Frame; target: number }) => {
  return (
    <g transform={`translate(18 ${top + ports + 2 * pitch + 16})`}>
      <text fontSize="16" fontWeight="650">
        Inside HashJoinExec
      </text>
      <text y="24" fill={COLORS.muted}>
        Matches waiting for a batch of {fmt(target)} rows
      </text>
      {frame.parts.map((part, p) => (
        <g key={p} transform={`translate(0 ${59 + p * 34})`}>
          <text fontWeight="650" fill={dataInk(PARTITION_COLORS[p])}>
            P{p}
          </text>
          <rect
            x="34"
            y="-10"
            height="10"
            width="244"
            rx="4"
            fill={COLORS.border}
          />
          <rect
            x="34"
            y="-10"
            height="10"
            width={(244 * part.buffered) / target}
            rx="2"
            fill={PARTITION_COLORS[p]}
          />
          <text x="292">
            {part.returned
              ? `${part.returned} returned`
              : `${part.buffered} buffered`}
          </text>
        </g>
      ))}
      <text y="206" fill={COLORS.muted}>
        No partition fills a batch. Each sends its remaining
      </text>
      <text y="226" fill={COLORS.muted}>
        matches to MAX when its own probe input ends.
      </text>
      <text y="260" fontWeight="650">
        Probe batches processed: {frame.probeBatches} · Join batches returned:{" "}
        {frame.joinBatches}
      </text>
    </g>
  );
};

const OperatorDetail = ({
  run,
  frame,
  id,
  back,
}: {
  run: JoinPreview;
  frame: Frame;
  id: BranchId;
  back: () => void;
}) => {
  return (
    <section className="fp-panel fp-focus">
      <div className="fp-heading">
        <button autoFocus className="button secondary" onClick={back}>
          ← Back to plan
        </button>
        <h2>{run.outline.find(({ node }) => node.id === id)!.node.op}</h2>
        <strong>{details[id]}</strong>
      </div>
      <div
        className="fp-dialog-body"
        style={{ padding: "16px 20px", overflowX: "auto" }}
      >
        <p>{explain[id]}</p>
        <table>
          <thead>
            <tr>
              <th>Partition</th>
              {id === "join" && (
                <>
                  <th>Build</th>
                  <th>Matched</th>
                  <th>Buffered</th>
                </>
              )}
              <th>Rows returned</th>
              <th>Batches returned</th>
            </tr>
          </thead>
          <tbody>
            {frame.parts.map((part, p) => (
              <tr key={p}>
                <th style={{ color: dataInk(PARTITION_COLORS[p]) }}>P{p}</th>
                {id === "join" && (
                  <>
                    <td>{part.ready ? "Ready" : "Pending"}</td>
                    <td>{part.matched}</td>
                    <td>{part.buffered}</td>
                  </>
                )}
                <td>{fmt(part.rows[id])}</td>
                <td>{part.batches[id]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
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
              <OperatorDetail {...{ run, frame, back }} id={selected} />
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
                  height: target === "join" ? height + ports : height,
                  margin: gap,
                  horizontal: true,
                  bottom: target === "scan",
                }}
                h={top + ports + 4 * pitch}
              >
                {(nodeProps) => (
                  <>
                    <text
                      x={width / 2}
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
                      const x = branch === "probe" ? width - column : 0;
                      const cell = cellWidth(id);
                      return (
                        <g
                          key={id}
                          transform={`translate(${x} ${top + depth * pitch + (root ? 0 : ports)})`}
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
                              height={root ? height + ports : height}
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
                            {frame.parts.map((part, p) => (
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
                                  {partitionLabel(id, part)}
                                </text>
                              </g>
                            ))}
                            {root &&
                              outline
                                .filter((e) => e.role)
                                .map(({ node, role }) => (
                                  <g
                                    key={role}
                                    transform={`translate(${role === "build" ? 0 : width - column} ${height + 12})`}
                                  >
                                    {frame.parts.map((_, p) => (
                                      <text
                                        key={p}
                                        textAnchor="middle"
                                        x={8 + (p + 0.5) * cellWidth(node.id)}
                                        fontWeight="600"
                                        fill={dataInk(PARTITION_COLORS[p])}
                                      >
                                        {role === "build" ? "Build" : "Probe"} P
                                        {p}
                                      </text>
                                    ))}
                                  </g>
                                ))}
                          </g>
                        </g>
                      );
                    })}
                    <Buffers frame={frame} target={run.batchSize} />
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
