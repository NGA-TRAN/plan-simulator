import {
  useId,
  useRef,
  useLayoutEffect,
  type Dispatch,
  type SetStateAction,
} from "react";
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

export const number = (value: number) => value.toLocaleString("en-US");
export const rowCount = (rows: number) =>
  `${number(rows)} ${rows === 1 ? "row" : "rows"}`;
export const shortMode = (node: PeakNode) => {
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
const routingHeight = 76;
const width = 932;
const inputSpace = 96;
const outputSpace = 112;
const tokenHeight = 22;
const inputStride = 64;
const caption = (
  node: PeakNode,
  state: Snapshot["nodes"][string][number],
  assigned: number,
) => {
  if (state.ended) return "End of stream";
  if (node.id === "scan") return `${state.returned}/${assigned} batches`;
  if (state.pressureFlush) return "Flushed · table cleared";
  if (state.bufferedRows) return `${number(state.bufferedRows)} buffered`;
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
const HashRoutes = ({
  events,
  time,
  reduced,
}: {
  events: TimedPeakEvent[];
  time: number;
  reduced: boolean;
}) => {
  // Successive pressure flushes reuse the same links. Draw each link
  // once, with only the current routing round's activity.
  const current = new Map<number, TimedPeakEvent>();
  for (const event of events) {
    if (event.routes && (event.start <= time || !current.has(event.partition)))
      current.set(event.partition, event);
  }
  return (
    <g data-routing={events[0].node} pointerEvents="none">
      {[...current.values()].flatMap((event) =>
        event.routes!.map(({ from, to }) => {
          const x = partitionX(from),
            dest = partitionX(to);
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

type View = {
  zoom: number;
  // Fractions of the scrollable extent survive a change in pane width.
  left: number;
  top?: number;
  follow: boolean;
  jump: number;
};
export const initialView = (follow: boolean): View => ({
  zoom: 1,
  left: 0,
  follow,
  jump: 0,
});

/** One scroll surface for every partition. Panning never seeks the model. */
export const PeakDiagram = ({
  run,
  snapshot,
  frame,
  reduced,
  selected,
  select,
  treeOpen,
  toggleTree,
  comparing,
  related,
  focus,
  restoreFocus,
  restoreTree,
  inspect,
  view,
  setView,
}: {
  run: PeakPlayback;
  snapshot: Snapshot;
  frame: PeakFrame;
  reduced: boolean;
  selected: PeakNode["id"];
  select: (node: PeakNode["id"]) => void;
  treeOpen: boolean;
  toggleTree: () => void;
  comparing: boolean;
  related?: PeakNode["stage"];
  focus: (node: PeakNode["id"], tree?: boolean) => void;
  restoreFocus: boolean;
  restoreTree: boolean;
  inspect: Inspect;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
}) => {
  const clip = useId().replace(/:/g, "");
  const viewport = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLElement>(null);
  const treeButton = useRef<HTMLButtonElement>(null);
  const treeTouch = useRef(false);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const moved = useRef(false);
  const touch = useRef(false);
  const { zoom } = view;
  const mode = `${comparing}-${treeOpen}`;
  const lastMode = useRef<string>();
  useLayoutEffect(() => {
    if (lastMode.current === mode) return;
    const mounted = lastMode.current === undefined;
    lastMode.current = mode;
    const el = viewport.current!;
    el.scrollTo(
      view.left * (el.scrollWidth - el.clientWidth),
      (view.top ?? 1) * (el.scrollHeight - el.clientHeight),
    );
    if (mounted && restoreFocus) {
      const card = el.querySelector<SVGGElement>(
        `[data-plan-node="${selected}"]`,
      )!;
      const entry =
        restoreTree &&
        tree.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      (entry || card).focus({ preventScroll: true });
      const bounds = card.getBoundingClientRect(),
        box = el.getBoundingClientRect();
      if (bounds.top < box.top || bounds.bottom > box.bottom)
        el.scrollBy({
          top: bounds.top - box.top - (box.height - bounds.height) / 2,
        });
    }
  }, [mode, restoreFocus, restoreTree, selected, view.left, view.top]);
  // Keep selection visible inside the outline without scrolling the host page.
  useLayoutEffect(() => {
    const list = tree.current;
    const entry = list?.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    if (!list || !entry) return;
    const box = list.getBoundingClientRect();
    const bounds = entry.getBoundingClientRect();
    if (bounds.top < box.top || bounds.bottom > box.bottom)
      list.scrollTop += bounds.top - box.top - (box.height - bounds.height) / 2;
  }, [selected, mode]);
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
  const previous = useRef({ target, follow: view.follow, jump: view.jump });
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { target, follow: view.follow, jump: view.jump };
    const jumping = last.jump !== view.jump;
    if (!jumping && (!view.follow || (last.follow && last.target === target)))
      return;
    const el = viewport.current!;
    const card = el
      .querySelector(`[data-plan-node="${target}"]`)!
      .getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const margin =
      (target === "result"
        ? outputSpace
        : target === "hash-count" || target === "hash-max"
          ? gap + routingHeight + height
          : gap) *
      (card.height / height);
    const behavior = reduced || jumping ? "instant" : "smooth";
    if (target === "scan") el.scrollTo({ top: el.scrollHeight, behavior });
    else if (card.top < box.top + margin - 1 || card.bottom > box.bottom)
      el.scrollBy({
        top: card.top - box.top - Math.max(margin, el.clientHeight / 3),
        behavior,
      });
  }, [target, reduced, view.follow, view.jump]);
  const explore = () => {
    if (!view.follow) return;
    const el = viewport.current!;
    el.scrollTo({ top: el.scrollTop, behavior: "instant" });
    setView((prev) => ({ ...prev, follow: false }));
  };
  const locate = (id: PeakNode["id"]) => {
    explore();
    select(id);
    const el = viewport.current!;
    const card = el
      .querySelector(`[data-plan-node="${id}"]`)!
      .getBoundingClientRect();
    const box = el.getBoundingClientRect();
    el.scrollBy({
      top: card.top - box.top - (box.height - card.height) / 2,
      // Keep the operator name in view when a whole row cannot fit.
      left: card.left - box.left - Math.max(12, (box.width - card.width) / 2),
      behavior: "instant",
    });
  };
  const scale = (value: number) => {
    setView((prev) => ({ ...prev, zoom: Math.max(0.25, Math.min(2, value)) }));
  };
  const offsets = [0];
  for (const node of run.nodes)
    offsets.push(
      offsets.at(-1)! +
        pitch +
        (node.op === "RepartitionExec" ? routingHeight : 0),
    );
  const h = outputSpace + offsets[run.nodes.length - 1] + height + inputSpace;
  const fit = () => {
    const el = viewport.current!;
    const maxHeight = parseFloat(getComputedStyle(el).maxHeight) - 16;
    const base = el.querySelector("svg")!.getBoundingClientRect().width / zoom;
    scale(
      Math.min(
        1,
        (el.clientWidth - 34) / base,
        (maxHeight * width) / (h * base),
      ),
    );
  };
  const scanBottom = h - inputSpace;
  return (
    <section className="fp-panel fp-plan" aria-label="Physical plan">
      <div className="fp-heading">
        <div className="fp-plan-title">
          <h2>Physical plan</h2>
          <button
            className="button secondary"
            ref={treeButton}
            aria-expanded={treeOpen}
            aria-controls={treeOpen ? `${clip}-tree` : undefined}
            onClick={toggleTree}
          >
            Plan tree
          </button>
        </div>
        <span className="fp-direction">
          ↑ Read bottom to top · Double-click an operator to focus
        </span>
        <label className="fp-follow">
          <input
            type="checkbox"
            checked={view.follow}
            onChange={(e) =>
              e.target.checked
                ? setView((prev) => ({ ...prev, follow: true }))
                : explore()
            }
          />
          Follow flow
        </label>
        <button className="button secondary" onClick={() => focus(selected)}>
          Inspect operator
        </button>
        <div className="fp-zoom">
          <button
            aria-label="Zoom out"
            disabled={zoom <= 0.25}
            onClick={() => scale(zoom - 0.25)}
          >
            −
          </button>
          <output>{Math.round(zoom * 100)}%</output>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 2}
            onClick={() => scale(zoom + 0.25)}
          >
            +
          </button>
          <button onClick={fit}>Fit plan</button>
        </div>
      </div>
      {treeOpen && (
        <nav
          className="fp-tree"
          aria-label="Physical operator tree"
          id={`${clip}-tree`}
          ref={tree}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              toggleTree();
              treeButton.current?.focus();
            }
          }}
        >
          <ol>
            {run.outline.map(({ node, depth, role }) => (
              <li key={node.id} style={{ marginLeft: depth * 7 }}>
                <button
                  data-tree-node={node.id}
                  aria-pressed={selected === node.id}
                  onPointerDown={(e) => {
                    treeTouch.current = e.pointerType === "touch";
                  }}
                  onClick={(e) => {
                    if (treeTouch.current || e.detail === 0) {
                      explore();
                      focus(node.id, true);
                    } else locate(node.id);
                  }}
                  onDoubleClick={() => focus(node.id, true)}
                >
                  <strong>
                    {role && `${role === "build" ? "Build" : "Probe"} · `}
                    {node.op}
                  </strong>
                  <span data-state={states.get(node.id)}>
                    {states.get(node.id)}
                  </span>
                  <small>{treeDetail(node)}</small>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div
        className="fp-viewport"
        ref={viewport}
        tabIndex={0}
        aria-label="Scrollable plan"
        onWheel={explore}
        onTouchMove={explore}
        onKeyDown={(e) => {
          if (
            [
              "ArrowUp",
              "ArrowDown",
              "PageUp",
              "PageDown",
              "Home",
              "End",
            ].includes(e.key)
          )
            explore();
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const dx = el.scrollWidth - el.clientWidth;
          const dy = el.scrollHeight - el.clientHeight;
          const left = dx ? el.scrollLeft / dx : view.left;
          const top = dy ? el.scrollTop / dy : view.top;
          setView((prev) => ({ ...prev, left, top }));
        }}
        onPointerDown={(e) => {
          moved.current = false;
          touch.current = e.pointerType === "touch";
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          const el = e.currentTarget;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: el.scrollLeft,
            top: el.scrollTop,
          };
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start || !(e.buttons & 1)) return;
          const dx = e.clientX - start.x,
            dy = e.clientY - start.y;
          if (!moved.current && Math.hypot(dx, dy) < 5) return;
          explore();
          moved.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.scrollTo(start.left - dx, start.top - dy);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClickCapture={(e) => {
          if (moved.current && e.detail) e.stopPropagation();
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${h}`}
          style={{
            width: comparing
              ? `calc(clamp(640px, 100%, ${width}px) * ${zoom})`
              : width * zoom,
          }}
          aria-label="Four physical partitions"
        >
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
                  role="button"
                  tabIndex={0}
                  aria-label={`${node.op} · ${shortMode(node)}`}
                  aria-pressed={selected === node.id}
                  data-plan-node={node.id}
                  data-related={linked || undefined}
                  className="fp-node"
                  onClick={() => {
                    explore();
                    // Switch on click, not pointerup: the tap must finish
                    // before an inspectable batch replaces the operator.
                    if (touch.current) focus(node.id);
                    else select(node.id);
                  }}
                  onDoubleClick={() => focus(node.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      focus(node.id);
                    }
                  }}
                >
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
                  {partitions.map((state, p) => {
                    const x = partitionX(p),
                      color = PARTITION_COLORS[p];
                    const work = updates.find((e) => e.partition === p);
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
                          x="0"
                          y="44"
                          fontSize="11.5"
                          textAnchor="middle"
                          fill={COLORS.muted}
                        >
                          {state.ended &&
                          transfers.some((e) => e.partition === p)
                            ? "Sending final batch"
                            : work && !state.inputRows && !state.returned
                              ? node.op === "AggregateExec"
                                ? "Aggregating"
                                : isHash
                                  ? "Routing"
                                  : "Projecting"
                              : caption(node, state, run.scan[p].length)}
                        </text>
                      </g>
                    );
                  })}
                </g>
                {isHash && (
                  <HashRoutes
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
        </svg>
      </div>
    </section>
  );
};
