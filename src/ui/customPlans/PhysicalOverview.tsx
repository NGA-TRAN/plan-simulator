import {
  transfer,
  type Stage,
  type Update,
} from "../../core/physical/types.ts";
import type { physicalFrame } from "../../core/physical/playback.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../presentation/colors.ts";
import { InspectMark } from "../common/Inspection.tsx";
import { OutputBuffer } from "../common/OutputBuffer.tsx";
import { HashRoutes, routingHeight } from "../fullPlans/PeakDiagram.tsx";
import { PlanViewport, type PlanControls } from "../fullPlans/PlanViewport.tsx";
import type { OpenInspector } from "../fullPlans/usePlanInspector.tsx";
import { PhysicalTransfer } from "./PhysicalBatch.tsx";
import type { PhysicalDescription } from "./physicalPresentation.ts";
import { rows, short } from "./presentation.ts";
import { WorkDot } from "./WorkDot.tsx";

function lane(stage: Stage, p: number, time: number) {
  const { op } = stage.node;
  let latest: Update | undefined;
  let work: Update | undefined;
  let received = 0;
  for (const u of stage.updates) {
    if (u.at <= time)
      for (const r of u.routes ?? []) if (r.to === p) received += r.rows.length;
    if (u.partition !== p || u.start > time || u.routes) continue;
    if (u.at <= time) {
      if (u.side !== "build") latest = u;
    } else work = u;
  }
  const sent = stage.batches[p].filter((b) => b.at <= time);
  const returned = sent.reduce((n, b) => n + b.rows.length, 0);
  const ended = stage.endAt[p] <= time;
  const buffered = latest?.buffered?.length ?? 0;
  const ready = latest?.readyRows?.length ?? 0;
  const held = buffered + ready;
  function status() {
    switch (op.operator) {
      case "DataSourceExec":
        return `${(work?.assignment ?? latest?.assignment ?? -1) + 1} / ${op.partitions[p].length} read`;
      case "FilterExec":
        return `${latest?.matched ?? 0} matched`;
      case "ProjectionExec":
        return work ? "Projecting…" : `${sent.length} projected`;
      case "AggregateExec":
        if (!op.keys.length)
          return returned
            ? "Returned"
            : work
              ? "Accumulating"
              : latest
                ? "State ready"
                : "Waiting";
        if (work?.phase === "Pressure flush") return "Flushing states";
        if (latest?.phase === "Pressure flush") return "States flushed";
        return `${latest?.groups?.length ?? 0} open groups`;
      case "HashJoinExec":
        if (time >= stage.readyAt![p]) return `${latest?.matched ?? 0} matched`;
        if (work?.phase === "Collect build") return "Collecting build";
        return time >=
          stage.children[0].endAt[op.mode === "CollectLeft" ? 0 : p] + transfer
          ? "Indexing"
          : "Waiting for build";
      case "RepartitionExec":
        return received > returned + held
          ? `${received - returned - held} ready`
          : `${received} routed here`;
      case "SortExec":
        if (op.inputOrdered) return `${sent.length} forwarded`;
        if (work?.phase === "Sort") return "Sorting";
        if (latest?.phase === "Sort") return "Sorted";
        return `${latest?.retained ?? 0} retained`;
      case "SortPreservingMergeExec":
        return `${latest?.mergePositions?.reduce((n, count) => n + count, 0) ?? 0} picked`;
      case "LocalLimitExec":
      case "GlobalLimitExec":
        return op.fetch === null
          ? `Skip ${op.skip}`
          : `${op.fetch - returned} remaining`;
      case "CoalescePartitionsExec":
        return work?.phase ?? latest?.phase ?? "Waiting";
    }
  }
  return {
    ended,
    work,
    returned,
    buffered,
    ready,
    action: status(),
    held:
      op.operator === "HashJoinExec" ||
      op.operator === "FilterExec" ||
      op.operator === "RepartitionExec"
        ? held
        : undefined,
  };
}

// Each child spans its own subtree, but the join's output spans both.
// Dotted links identify the index; only solid paths carry probe input.
const JoinRoutes = ({
  stage,
  boxes,
  center,
}: {
  stage: Stage;
  boxes: PhysicalDescription["boxes"];
  center: (s: Stage, p: number) => number;
}) => {
  const { op } = stage.node;
  if (op.operator !== "HashJoinExec") return null;
  const { x, height } = boxes.get(stage)!;
  return (
    <g transform={`translate(0 ${height - 28})`} textAnchor="middle">
      {stage.children.map((child, i) => {
        const build = i === 0;
        const shared = build && op.mode === "CollectLeft";
        const inputX = (p: number) =>
          boxes.get(child)!.x - x + center(child, p);
        return (
          <g key={i}>
            {child.batches.map((_, p) => (
              <text
                key={p}
                x={inputX(p)}
                y={18}
                fontWeight={600}
                fill={build ? COLORS.ink : dataInk(PARTITION_COLORS[p])}
              >
                {build ? "Build" : "Probe"} P{p}
                {shared ? " · shared index" : ""}
              </text>
            ))}
            {stage.batches.map((_, p) => {
              const from = inputX(shared ? 0 : p);
              const to = center(stage, p) - (build ? 24 : 0);
              const mid = -routingHeight / 2;
              const color = build ? COLORS.edge : dataInk(PARTITION_COLORS[p]);
              return (
                <g key={p}>
                  <path
                    data-probe-route={build ? undefined : p}
                    d={`M${from} 0 C${from} ${mid} ${to} ${mid} ${to} ${-routingHeight}`}
                    fill="none"
                    stroke={color}
                    strokeDasharray={build ? "4 4" : undefined}
                    strokeWidth={build ? 1.5 : 2}
                  />
                  {!build && (
                    <path
                      d={`M${to} ${-routingHeight - 3}l-5 8h10z`}
                      fill={color}
                    />
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
};

type Props = PlanControls<string> & {
  description: PhysicalDescription;
  frame: ReturnType<typeof physicalFrame>;
  batchSize: number;
  open: OpenInspector;
};
export const PhysicalOverview = ({
  description,
  frame,
  batchSize,
  open,
  ...controls
}: Props) => {
  const { time } = frame;
  const { boxes, width, height } = description;
  const center = (s: Stage, p: number) =>
    (boxes.get(s)!.width * (p + 0.5)) / s.node.partitions;
  const outline = description.outline.map((entry) => {
    const { stage, detail } = entry.node;
    const lanes = stage.batches.map((_, p) => lane(stage, p, time));
    const state = lanes.every((l) => l.ended)
      ? "Done"
      : stage.updates.some((u) => u.start <= time)
        ? "Active"
        : "Waiting";
    return { ...entry, ...boxes.get(stage)!, detail, lanes, state };
  });
  // Follow an active branch until it drains. Prefer a join's build input
  // at the start, even when the probe subtree is considerably deeper.
  const initial = outline.find((o) => o.node.op === "DataSourceExec")!;
  const latest = description.starts.filter((e) => e.at <= time).at(-1);
  const current = frame.done
    ? outline[0]
    : (outline.find((o) => o.node.id === latest?.id) ?? initial);
  return (
    <PlanViewport
      {...controls}
      outline={outline}
      width={width}
      h={height}
      diagramLabel="Physical plan with supplied inputs"
      follow={{
        id: current.node.id,
        initial: initial.node.id,
        horizontal: true,
        height: current.height,
        margin: 108,
      }}
    >
      {(nodeProps) => (
        <>
          {frame.results.map((part, p) => (
            <g
              key={p}
              transform={`translate(${center(outline[0].node.stage, p)} 10)`}
              textAnchor="middle"
            >
              <rect
                x={-92}
                width={184}
                height={36}
                rx={9}
                fill={COLORS.surface}
                stroke={COLORS.border}
              />
              <text
                y={23}
                fill={frame.ended[p] ? COLORS.success : COLORS.ink}
                fontWeight={600}
              >
                P{p} · Result ·{" "}
                {rows(part.reduce((n, b) => n + b.rows.length, 0))}
              </text>
            </g>
          ))}
          {outline.map(({ node, lanes, x, y, width: w, height: h }) => {
            const { id, stage, op, detail } = node;
            const pitch = w / lanes.length;
            const selected = controls.selected === id;
            return (
              <g key={id} transform={`translate(${x} ${y})`}>
                {lanes.map((_, p) => (
                  <PhysicalTransfer
                    key={p}
                    stage={stage}
                    time={time}
                    open={open}
                    reduced={controls.reduced}
                    p={p}
                    x={center(stage, p)}
                    y={-90}
                  />
                ))}
                <g {...nodeProps(id)} aria-label={`${op} · ${detail}`}>
                  <title>
                    {op} · {detail}
                  </title>
                  <rect
                    x={5}
                    width={w - 10}
                    height={h}
                    rx={12}
                    data-surface="operator"
                    fill={COLORS.operatorSurface}
                    stroke={selected ? COLORS.accent : COLORS.operatorBorder}
                    strokeWidth={selected ? 2 : 1}
                  />
                  <text x={18} y={24} fontWeight={650}>
                    {op}
                    <tspan
                      dx={12}
                      fontWeight={400}
                      fontSize={12}
                      fill={COLORS.muted}
                    >
                      {short(detail, Math.floor((w - 222) / 7))}
                    </tspan>
                  </text>
                  <InspectMark x={w - 25} y={19} size={18} />
                  {lanes.map((l, p) => (
                    <g
                      key={p}
                      transform={`translate(${center(stage, p)} 35)`}
                      textAnchor="middle"
                      data-partition={p}
                      data-returned={l.returned}
                      data-held={l.held}
                    >
                      <rect
                        x={-pitch / 2 + 10}
                        width={pitch - 20}
                        height={l.held === undefined ? 53 : 92}
                        rx={7}
                        fill={COLORS.activitySurface}
                      />
                      <WorkDot
                        interval={l.work}
                        reduced={controls.reduced}
                        {...{ time, p, pitch }}
                      />
                      <text
                        y={20}
                        fill={dataInk(PARTITION_COLORS[p])}
                        fontWeight={600}
                      >
                        P{p} · {l.action}
                      </text>
                      <text y={40} fontSize={12}>
                        {rows(l.returned)} returned
                        {l.ready > 0 && ` · ${l.ready} ready`}
                        {l.ended ? " · Done" : ""}
                      </text>
                      {l.held !== undefined && (
                        <OutputBuffer
                          x={0}
                          y={52}
                          height={30}
                          width={pitch - 32}
                          held={l.buffered}
                          target={batchSize}
                        >
                          <title>Rows held in the output buffer</title>
                        </OutputBuffer>
                      )}
                    </g>
                  ))}
                  {op === "HashJoinExec" && (
                    <JoinRoutes {...{ stage, boxes, center }} />
                  )}
                  {op === "RepartitionExec" && (
                    <g transform={`translate(0 ${h - 5})`}>
                      <HashRoutes
                        id={id}
                        events={stage.updates
                          .filter((u) => u.routes)
                          .map(({ partition, start, at, routes }) => ({
                            partition,
                            start,
                            at,
                            until: at + transfer,
                            routes,
                          }))}
                        time={time}
                        reduced={controls.reduced}
                        inputX={(p) => center(stage.children[0], p)}
                        outputX={(p) => center(stage, p)}
                      />
                    </g>
                  )}
                </g>
              </g>
            );
          })}
        </>
      )}
    </PlanViewport>
  );
};
