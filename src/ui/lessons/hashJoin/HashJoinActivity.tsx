import type { ReactNode } from "react";
import type { JoinState } from "../../../core/hashJoin.ts";
import type { HashJoinRun } from "../../../core/hashJoinRecording.ts";
import { COLORS, dataInk } from "../../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { HashJoinTraySide } from "../../common/HashJoinTrayView.tsx";
import type { JoinChip } from "../../common/HashJoinTrayView.tsx";
import { inspectAction } from "../../common/inspectAction.ts";
import { InspectMark } from "../../common/Inspection.tsx";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { bufferCaption, OutputBuffer } from "../../common/OutputBuffer.tsx";
import {
  joinOutputColumns,
  joinOutputRecords,
  probeResult,
} from "./hashJoinDisplay.ts";
import { BUILD, PROBE } from "./hashJoinLayout.ts";
import type { JoinColumn, JoinLayout } from "./hashJoinLayout.ts";
import { joinSourceIds } from "./joinSourceIds.ts";

type ActivityProps = {
  id: string;
  column: JoinColumn;
  layout: JoinLayout;
  compact: boolean;
  run: HashJoinRun;
  state: JoinState;
  time: number;
  inspect: (content: ReactNode) => void;
};

type LaneProps = {
  id: string;
  column: JoinColumn;
  y: number;
  height: number;
  compact: boolean;
  stacked?: boolean;
  open?: () => void;
  status: string;
  chips: JoinChip[];
};

type BuildProps = LaneProps & {
  shared: boolean;
  ready: boolean;
  count: number;
  capacity: number;
  rows: {
    id: string;
    key: string | null;
    value: string | number;
    matched?: boolean;
  }[];
  index: { key: string | null; ids: string[] }[];
  hashing?: string[];
  indexing?: boolean;
  active: Set<string>;
  summary: string;
  title?: string;
};

export const LessonBuildTable = ({
  id,
  column,
  layout,
  compact,
  run,
  state,
  time,
  inspect,
}: ActivityProps) => {
  const { p } = column;
  const shared = run.config.mode === "collect-left";
  const rows = state.tables[p];
  const index = state.indexes[p];
  const ready = state.buildReady[p];
  const hashing = run.events.find(
    (e) =>
      e.kind === "hash-build" &&
      e.partition === p &&
      e.at <= time &&
      time - e.at < MOTION.hashJoin.index,
  );
  const active = new Set(
    state.lookups
      .filter(
        (lookup, partition) =>
          lookup &&
          (shared || partition === p) &&
          time - lookup.at <
            Math.min(MOTION.hashJoin.probe, run.config.probeDelay),
      )
      .flatMap((lookup) => lookup?.buildIds ?? []),
  );
  const visited = ["left", "full", "left-semi", "left-anti"].includes(
    run.config.type,
  );
  const status = ready
    ? "Index ready"
    : state.phase[p] === "indexing"
      ? "Indexing keys"
      : "Collecting rows";
  const open = () =>
    inspect(
      <>
        <h2>{shared ? "Shared build table" : `Build table P${p}`}</h2>
        <p>
          Retained rows and their index. Equal keys point to distinct rows, not
          physical hash buckets.
        </p>
        <DataTable columns={["id", "key", "value"]} rows={rows} />
        <h3>Logical hash index</h3>
        <DataTable
          columns={["key", "row references"]}
          rows={index.map((b) => ({
            key: b.key,
            "row references": b.ids.join(", "),
          }))}
        />
        {visited && (
          <p>
            Matched build rows:{" "}
            {rows
              .filter((r) => state.matchedLeft.includes(r.id))
              .map((r) => r.id)
              .join(", ") || "None"}
            . These marks determine final build-side output.
          </p>
        )}
      </>,
    );
  return (
    <BuildTable
      id={id}
      column={column}
      y={layout.cardY}
      height={layout.buildHeight[p]}
      compact={compact}
      shared={shared}
      ready={ready}
      open={open}
      status={status}
      capacity={run.left[p].length}
      count={rows.length}
      rows={rows.map((r) => ({
        ...r,
        matched: visited && state.matchedLeft.includes(r.id),
      }))}
      active={active}
      hashing={hashing?.ids}
      index={index}
      chips={rows.map((r) => ({ text: `${r.key ?? "∅"}:${r.id}` }))}
      summary={
        ready
          ? `Keys: ${index.map((b) => b.key ?? "NULL").join(", ") || "none"}`
          : status
      }
    />
  );
};

export const BuildTable = ({
  id,
  column,
  y,
  height,
  compact,
  stacked,
  shared,
  ready,
  open,
  status,
  capacity,
  count,
  rows,
  active,
  hashing,
  indexing,
  index,
  chips,
  summary,
  title,
}: BuildProps) => {
  const { p, x, width } = column;
  const left = x - width / 2;
  const heading = title ?? (shared ? "Shared build" : `Build P${p}`);
  const indexY = y + 58 + capacity * 16;
  return (
    <g
      id={`${id}-build-${p}`}
      data-join-table={p}
      {...(open && inspectAction(open))}
      aria-label={
        open
          ? `Inspect ${shared ? "shared build table" : `build table P${p}`}`
          : undefined
      }
    >
      {open && <title>Inspect {heading} · build rows and index</title>}
      <rect
        x={left}
        y={y}
        width={width}
        height={height}
        rx="7"
        data-surface="activity"
        fill={COLORS.activitySurface}
        stroke={BUILD}
      />
      {open && <InspectMark x={left + width - 12} y={y + 13} />}
      {compact ? (
        <HashJoinTraySide
          side="build"
          x={left + 8}
          y={y + 2}
          width={width - 16}
          label={`${heading}: ${count}${ready ? " ✓" : ""}`}
          ready={ready}
          chips={chips}
          stacked={stacked}
        />
      ) : (
        <>
          <text x={left + 10} y={y + 18} fill={dataInk(BUILD)} fontWeight="650">
            {heading}
          </text>
          <text x={left + 10} y={y + 35} fontSize="11" fill={COLORS.muted}>
            {status} · {count} {count === 1 ? "row" : "rows"}
          </text>
          {!rows.length && (
            <text x={left + 10} y={y + 53} fill={COLORS.muted} fontSize="11">
              No rows yet
            </text>
          )}
          {rows.map((r, i) => {
            const baseline = y + 53 + i * 16;
            const adding = hashing?.includes(r.id);
            return (
              <g
                key={r.id}
                data-join-hashing={adding ? r.id : undefined}
                data-matched-build={active.has(r.id) ? r.id : undefined}
                fontSize="12"
                fontWeight={active.has(r.id) ? 700 : undefined}
              >
                {(adding || active.has(r.id)) && (
                  <rect
                    x={left + 5}
                    y={baseline - 12}
                    width={width - 10}
                    height="16"
                    rx="3"
                    fill={COLORS.accentSurface}
                  />
                )}
                <text x={left + 10} y={baseline} fill={COLORS.muted}>
                  {r.id}
                </text>
                <text x={left + (r.id.length > 3 ? 53 : 39)} y={baseline}>
                  {r.key ?? "NULL"}
                </text>
                <text x={left + 84} y={baseline}>
                  {r.value}
                </text>
                {r.matched && (
                  <text
                    x={left + width - 21}
                    y={baseline}
                    fill={COLORS.success}
                  >
                    ✓
                  </text>
                )}
              </g>
            );
          })}
          <line
            x1={left + 9}
            x2={left + width - 9}
            y1={indexY - 12}
            y2={indexY - 12}
            stroke={COLORS.border}
          />
          <text x={left + 10} y={indexY + 3} fontSize="11" fill={COLORS.muted}>
            Hash index · key → rows
          </text>
          {!index.length && (
            <text
              x={left + 10}
              y={indexY + 20}
              fontSize="11"
              fill={COLORS.muted}
            >
              {ready
                ? "No matching keys"
                : indexing
                  ? "Building index…"
                  : "After left EOF"}
            </text>
          )}
          {index.map((bucket, i) => (
            <text
              key={i}
              x={left + 10}
              y={indexY + 21 + i * 16}
              fontSize="12"
              fill={dataInk(BUILD)}
              fontWeight={
                bucket.ids.some(
                  (row) => active.has(row) || hashing?.includes(row),
                )
                  ? 700
                  : 500
              }
            >
              {bucket.key ?? "NULL"} → {bucket.ids.join(", ")}
            </text>
          ))}
        </>
      )}
      {compact && (
        <text
          x={left + 8}
          y={y + (stacked ? 76 : 65)}
          fontSize="11"
          fill={dataInk(BUILD)}
        >
          {summary}
        </text>
      )}
    </g>
  );
};

export const LessonProbeLane = ({
  id,
  column,
  layout,
  compact,
  run,
  state,
  time,
  inspect,
}: ActivityProps) => {
  const { p } = column;
  const shared = run.config.mode === "collect-left";
  const table = shared ? 0 : p;
  const label = shared ? "Shared" : `P${table}`;
  const phase = state.phase[p];
  const lookup = state.lookups[p];
  const rows = state.outputs[p];
  const count = state.probed[p].length;
  const status =
    phase === "done"
      ? "probe EOF"
      : phase === "waiting-filter"
        ? "waiting for filter"
        : phase === "probing"
          ? "streaming probe"
          : "waiting for build";
  const progress = lookup
    ? progressWithin(time, lookup.at, run.config.probeDelay / 2)
    : 1;
  const match =
    lookup &&
    `${lookup.row.key ?? "NULL"} → ${lookup.buildIds.join(", ") || "no match"}`;
  const result = probeResult(state, p, run.config);
  const buffered = state.buffered[p];
  const caption = bufferCaption(buffered.length, run.config.outputBatchSize);
  const lastLookup = lookup
    ? `Last lookup · ${lookup.row.id}: ${lookup.row.key ?? "NULL"}, ${lookup.row.value} → hash(key) → ${lookup.buildIds.join(", ") || "no match"}`
    : "No lookup yet";
  const remainder = result.remainder.length
    ? `After probe EOF → build rows ${result.remainder.map((row) => row.left?.id).join(", ")}`
    : undefined;
  const open = () =>
    inspect(
      <>
        <h2>Probe P{p}</h2>
        <p>
          {shared ? "Shared build" : "Build"} P{table} · {count} probed ·{" "}
          {rows.length} returned
        </p>
        <p>{lastLookup}</p>
        <h3>Matching build rows for the last lookup</h3>
        <DataTable
          columns={["id", "key", "value"]}
          rows={state.tables[table].filter((r) =>
            lookup?.buildIds.includes(r.id),
          )}
        />
        <h3>{caption}</h3>
        <p>
          Only returned batches count as output. Source IDs follow table order:
          L|R, with “-” for a side not returned.
        </p>
        {!!buffered.length && <p>{joinSourceIds(buffered, run, time)}</p>}
        <DataTable
          columns={joinOutputColumns(run.config.type)}
          rows={joinOutputRecords(buffered, run.config.type)}
        />
        <h3>Returned rows · Output P{p}</h3>
        {remainder && <p>{remainder}</p>}
        {!!rows.length && <p>{joinSourceIds(rows, run, time)}</p>}
        <DataTable
          columns={joinOutputColumns(run.config.type)}
          rows={joinOutputRecords(rows, run.config.type)}
        />
      </>,
    );
  const input = lookup
    ? `${lookup.row.id} · ${lookup.row.key ?? "NULL"}, ${lookup.row.value}`
    : phase === "waiting-filter"
      ? "Wait for filter"
      : phase === "done"
        ? "Probe EOF"
        : state.buildReady[table]
          ? "Ready to read"
          : "Still upstream";
  return (
    <ProbeLane
      id={id}
      column={column}
      y={layout.cardY}
      height={layout.cardHeight}
      compact={compact}
      open={open}
      detail={
        remainder
          ? `${lastLookup} · ${remainder}`
          : lookup
            ? lastLookup
            : status
      }
      status={status}
      count={count}
      result={{
        held: buffered.length,
        target: run.config.outputBatchSize,
        value: result.value,
      }}
      input={input}
      chips={buffered.map((r) => ({ text: r.id }))}
      summary={caption}
      label={`${label} index · hash(key)`}
      match={
        match ?? (state.buildReady[table] ? "Index ready" : "Await build index")
      }
      progress={progress}
      showOutput={!lookup || !!lookup.outputCount || !!result.remainder.length}
    />
  );
};

type ProbeProps = LaneProps & {
  detail: string;
  count: number;
  result: { held: number; target: number; value: string };
  input: string;
  label: string;
  match: string;
  summary: string;
  progress: number;
  showOutput: boolean;
  out?: number;
};

export const ProbeLane = ({
  id,
  column,
  y,
  height,
  compact,
  stacked,
  open,
  detail,
  status,
  count,
  result,
  chips,
  summary,
  input,
  label,
  match,
  progress,
  showOutput,
  out,
}: ProbeProps) => {
  const { x, p, width } = column;
  const left = x - width / 2;
  const moving = progress < 1 && (progress < 0.5 || showOutput);
  // The tallest build index determines the shared height. Keep the probe
  // input at the lower edge even when a partition holds many stations.
  const extra = Math.max(0, height - 214) / 2;
  const lookupY = 101 + extra;
  const inputY = 160 + 2 * extra;
  const stage = (
    name: string,
    offset: number,
    caption: string,
    value: string,
  ) => (
    <g textAnchor="middle">
      <rect
        data-probe-stage={name}
        x={left + 8}
        y={y + offset}
        width={width - 16}
        height="40"
        rx="5"
        fill={
          name === "lookup" && progress < 1 ? COLORS.accentSurface : COLORS.lane
        }
        stroke={name === "lookup" ? BUILD : COLORS.border}
      />
      <text
        x={x}
        y={y + offset + 15}
        fill={name === "lookup" ? dataInk(BUILD) : COLORS.muted}
        fontSize="10"
      >
        {caption}
      </text>
      <text x={x} y={y + offset + 31} fontSize="12">
        {value}
      </text>
    </g>
  );
  return (
    <g
      id={`${id}-probe-${p}`}
      data-join-probe={p}
      {...(open && inspectAction(open))}
      aria-label={open ? `Inspect probe P${p}` : undefined}
    >
      <title data-join-lookup>
        {open && `Inspect probe P${p} · `}
        {detail}
      </title>
      <rect
        data-join-probe-frame
        data-surface="activity"
        x={left}
        y={y}
        width={width}
        height={height}
        rx="7"
        fill={COLORS.activitySurface}
        stroke={PROBE}
      />
      {open && <InspectMark x={left + width - 12} y={y + 13} />}
      {compact ? (
        <>
          <HashJoinTraySide
            x={left + 8}
            y={y + 2}
            width={width - 16}
            side="probe"
            label={`Probe P${p}: ${count} in`}
            chips={chips}
            stacked={stacked}
          />
          <text
            x={left + 8}
            y={y + (stacked ? 76 : 65)}
            fontSize="11"
            fill={dataInk(PROBE)}
          >
            {summary}
          </text>
          {out !== undefined && (
            <text
              x={left + width - 8}
              y={y + 17}
              textAnchor="end"
              fontSize={10}
              fontWeight={650}
            >
              <tspan data-plan-output={p}>{out}</tspan> out
            </text>
          )}
        </>
      ) : (
        <>
          <text
            x={x}
            y={y + 18}
            textAnchor="middle"
            fill={dataInk(PROBE)}
            fontWeight="650"
          >
            Probe P{p}
          </text>
          <text
            x={x}
            y={y + 34}
            textAnchor="middle"
            fill={COLORS.muted}
            fontSize="11"
          >
            {status}
          </text>
          <g data-probe-stage="output">
            <OutputBuffer
              x={x}
              y={y + 42}
              width={width - 16}
              held={result.held}
              target={result.target}
            >
              <text x={x} y={y + 73} fontSize="12">
                {result.value}
              </text>
            </OutputBuffer>
          </g>
          {stage("lookup", lookupY, label, match)}
          {stage("input", inputY, `Input · ${count} probed`, input)}
          {(showOutput ? [inputY, lookupY] : [inputY]).map((offset) => (
            <line
              key={offset}
              x1={x}
              x2={x}
              y1={y + offset}
              y2={y + offset - 14 - extra}
              stroke={
                moving && (offset === inputY || showOutput)
                  ? PROBE
                  : COLORS.edge
              }
              markerEnd={`url(#${id}-probe)`}
            />
          ))}
          {moving && (
            <circle
              data-probe-moving
              cx={x}
              cy={
                y +
                (progress < 0.5 ? inputY : lookupY) -
                3 -
                ((progress * 2) % 1) * (12 + extra)
              }
              r="3"
              fill={PROBE}
            />
          )}
        </>
      )}
    </g>
  );
};
