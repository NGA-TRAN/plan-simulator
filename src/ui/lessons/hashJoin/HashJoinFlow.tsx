import { useId } from "react";
import type { ReactNode } from "react";
import type { JoinState } from "../../../core/hashJoin.ts";
import type { HashJoinRun } from "../../../core/hashJoinRecording.ts";
import { COLORS, dataInk } from "../../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { inspectAction } from "../../common/inspectAction.ts";
import { InspectMark } from "../../common/Inspection.tsx";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { LessonBuildTable, LessonProbeLane } from "./HashJoinActivity.tsx";
import { HashJoinInputs } from "./HashJoinInputs.tsx";
import {
  joinOutputColumns,
  joinOutputRecords,
  joinPredicate,
} from "./hashJoinDisplay.ts";
import { BUILD, PROBE, joinLayout } from "./hashJoinLayout.ts";
import type { JoinColumn, JoinLayout } from "./hashJoinLayout.ts";

type FlowProps = {
  run: HashJoinRun;
  state: JoinState;
  time: number;
  compact: boolean;
  inspect: (content: ReactNode) => void;
};

const filterStatus = ({ state, run }: FlowProps) => {
  const filter = state.dynamicFilter;
  switch (filter.status) {
    case "off":
      return "Filter disabled · every probe row reaches the join";
    case "unsupported":
      return `Inactive · ${run.config.type} must keep unmatched probe rows`;
    case "unconsumed":
      return "Inactive · no probe-source consumer";
    case "collecting":
      return `Probe reads paused · ${state.buildReady.filter(Boolean).length}/${state.buildReady.length} builds ready · need all reports`;
    case "ready": {
      const method =
        run.config.dynamicFilter === "in-list" ? "IN list" : "Hash membership";
      return `${method} · published {${filter.keys.map((key) => key ?? "NULL").join(", ")}} · check keys before probing`;
    }
  }
};

// Final build chunks and the EOF flush can return at the same teaching time.
// Reserve their space for the entire run so the lanes never jump.
function outputStack(run: HashJoinRun) {
  const heights = new Map<string, number>();
  return run.events
    .filter((e) => e.kind === "output" || e.kind === "build-remainder")
    .reverse()
    .map((event) => {
      const key = `${event.partition}:${event.at}`;
      const offset = heights.get(key) ?? 0;
      heights.set(key, offset + 25);
      return { event, offset };
    })
    .reverse();
}

/** The heading opens the whole partition; a moving batch opens just that return. */
const JoinOutput = ({
  run,
  state,
  time,
  inspect,
  layout,
  id,
  stack,
}: FlowProps & {
  layout: JoinLayout;
  id: string;
  stack: ReturnType<typeof outputStack>;
}) => {
  const { probes, top } = layout;
  const events = stack.filter(({ event }) => event.at <= time);
  const open = (p: number, rows: JoinState["outputs"][number]) =>
    inspect(
      <>
        <h2>Output P{p}</h2>
        <p>
          {rows.length
            ? `Source IDs: ${rows.map((r) => r.id).join(", ")}`
            : "No rows returned yet."}
        </p>
        <DataTable
          columns={joinOutputColumns(run.config.type)}
          rows={joinOutputRecords(rows, run.config.type)}
        />
      </>,
    );
  return (
    <>
      {probes.map((column) => {
        const count = events.filter(
          ({ event }) => event.partition === column.p,
        ).length;
        return (
          <OutputLane
            key={column.p}
            column={column}
            id={id}
            top={top}
            open={() => open(column.p, state.outputs[column.p])}
            count={state.outputs[column.p].length}
            status={`${count} ${count === 1 ? "batch" : "batches"} returned`}
          />
        );
      })}
      {events.map(({ event, offset }) => {
        const progress = progressWithin(
          time,
          event.at,
          Math.min(MOTION.hashJoin.output, run.config.probeDelay / 2),
        );
        if (progress === 1) return null;
        const lane = probes[event.partition];
        const batch = event.state.outputs[event.partition].filter((row) =>
          event.ids.includes(row.id),
        );
        return (
          <OutputBatch
            key={event.sequence}
            column={lane}
            top={top - offset}
            progress={progress}
            count={batch.length}
            color={batch.every((row) => !row.right) ? BUILD : PROBE}
            open={() => open(event.partition, batch)}
            label={
              event.ids.length > 2
                ? `${event.ids.length} rows`
                : event.ids.join(" · ")
            }
          />
        );
      })}
    </>
  );
};

type OutputProps = {
  column: JoinColumn;
  top: number;
  count: number;
  open: () => void;
};
export const OutputLane = ({
  column: { p, x, width },
  id,
  top,
  count,
  open,
  status,
}: OutputProps & { id: string; status: string }) => (
  <g data-output-lane={p} textAnchor="middle">
    <g
      {...inspectAction(open)}
      aria-label={`Inspect all rows from output P${p}`}
    >
      <title>Inspect all rows from output P{p}</title>
      <rect
        x={x - width / 2}
        y={2}
        width={width}
        height={33}
        rx={4}
        fill="transparent"
      />
      <text x={x - 7} y={15} fontWeight="650" fontSize={width < 150 ? 11 : 13}>
        Output P{p} · {count} {count === 1 ? "row" : "rows"}
      </text>
      <text x={x} y={31} fontSize="11" fill={COLORS.muted}>
        {status}
      </text>
      <InspectMark x={x + width / 2 - 8} y={11} size={12} />
    </g>
    <line
      data-output-arrow={p}
      x1={x}
      x2={x}
      y1={top}
      y2={39}
      stroke={COLORS.edge}
      strokeWidth="1.5"
      markerEnd={`url(#${id}-output)`}
    />
  </g>
);

export const OutputBatch = ({
  column: lane,
  top,
  count,
  progress,
  color,
  open,
  label,
}: OutputProps & { progress: number; color: string; label: string }) => {
  const batchWidth = Math.min(130, lane.width - 8);
  return (
    <g data-join-emitting data-partition={lane.p} data-rows={count}>
      <DataBatch
        x={lane.x}
        y={top - 22 - progress * 25}
        height={22}
        width={batchWidth}
        color={color}
        className="flow-token"
        label={`Inspect output P${lane.p} batch`}
        onInspect={open}
      >
        <text x={batchWidth / 2} y="15" fontSize="11" textAnchor="middle">
          {label}
        </text>
      </DataBatch>
    </g>
  );
};

export const HashJoinFlow = (props: FlowProps) => {
  const { run, compact } = props;
  const id = useId().replace(/:/g, "");
  const shared = run.config.mode === "collect-left";
  const dynamic = run.config.dynamicFilter !== undefined;
  const stack = outputStack(run);
  const layout = joinLayout(
    run.left.map((rows) => rows.length),
    run.right.length,
    compact,
    dynamic ? Math.max(...run.right.map((rows) => rows.length)) : undefined,
    Math.max(0, ...stack.map((b) => b.offset)),
  );
  const common = { ...props, layout, id };
  return (
    <JoinDiagram
      layout={layout}
      id={id}
      shared={shared}
      subtitle={`${shared ? "CollectLeft" : "Partitioned"} · ${run.config.type} · ${joinPredicate(run.config.nullsEqual)}${run.config.nullsEqual ? "" : " · NULLs do not match"}`}
      note={dynamic ? filterStatus(props) : undefined}
      output={<JoinOutput {...common} stack={stack} />}
    >
      {layout.builds.map((column) => (
        <LessonBuildTable key={column.p} {...common} column={column} />
      ))}
      {layout.probes.map((column) => (
        <LessonProbeLane key={column.p} {...common} column={column} />
      ))}
      <HashJoinInputs {...common} />
    </JoinDiagram>
  );
};

export const JoinDiagram = ({
  layout,
  id,
  shared,
  subtitle,
  note,
  output,
  children,
}: {
  layout: JoinLayout;
  id: string;
  shared: boolean;
  subtitle: string;
  note?: string;
  output: ReactNode;
  children: ReactNode;
}) => {
  const { builds, probes, width, height, top, cardY, bottom } = layout;
  const center = width / 2;
  return (
    <div className="hashjoin-flow-scroll" data-testid="join-flow-scroll">
      <svg
        className="hashjoin-flow"
        viewBox={`0 0 ${width} ${height}`}
        style={{ minWidth: width * 0.9, maxWidth: width * 1.08 }}
        role="group"
        aria-label="Hash join build table and streaming probe simulation"
      >
        <defs>
          {Object.entries({
            build: BUILD,
            probe: PROBE,
            output: COLORS.edge,
          }).map(([name, color]) => (
            <marker
              key={name}
              id={`${id}-${name}`}
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3.5"
              orient="auto"
            >
              <path d="M0 0 L7 3.5 L0 7Z" fill={color} />
            </marker>
          ))}
        </defs>
        {output}
        <rect
          x="10"
          y={top}
          width={width - 20}
          height={bottom - top}
          rx="12"
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
          strokeWidth="1.5"
        />
        <g textAnchor="middle">
          <text x={center} y={top + 24} className="join-operator-name">
            HashJoinExec
          </text>
          <text x={center} y={top + 42} fill={COLORS.muted} fontSize="12">
            {subtitle}
          </text>
          {note && (
            <text
              x={center}
              y={top + 60}
              fill={dataInk(BUILD)}
              fontSize="11"
              data-testid="join-filter-status"
            >
              {note}
            </text>
          )}
        </g>
        {probes.map(({ p, x }) => {
          const from = builds[shared ? 0 : p];
          const rail = cardY - 9 - p * 4;
          return (
            <path
              key={p}
              d={`M${from.x} ${cardY} V${rail} H${x} V${cardY - 1}`}
              stroke={BUILD}
              strokeDasharray="3 3"
              fill="none"
              markerEnd={`url(#${id}-build)`}
            >
              <title>
                {shared ? "Shared index" : `Build P${p}`} → probe P{p}
              </title>
            </path>
          );
        })}
        {children}
      </svg>
    </div>
  );
};
