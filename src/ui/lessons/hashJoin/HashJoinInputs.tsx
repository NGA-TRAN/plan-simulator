import type { ReactNode } from "react";
import type { JoinRow, JoinState } from "../../../core/hashJoin.ts";
import type { HashJoinRun } from "../../../core/hashJoinRecording.ts";
import { COLORS, dataInk } from "../../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { BUILD, PROBE } from "./hashJoinLayout.ts";
import type { JoinLayout } from "./hashJoinLayout.ts";

type InputProps = {
  layout: JoinLayout;
  run: HashJoinRun;
  state: JoinState;
  id: string;
  time: number;
  inspect: (content: ReactNode) => void;
};

type InputTile = {
  id: string;
  rows: {
    id: string;
    key: string | number | null;
    value: string | number | null;
  }[];
  open: () => void;
};

const rowStep = 17;
const tileHeight = (batch: InputTile) => 25 + (batch.rows.length - 1) * rowStep;

const InputBatch = ({
  batch,
  side,
  p,
  x,
  y,
  width,
  opacity,
}: {
  batch: InputTile;
  side: "build" | "probe";
  p: number;
  x: number;
  y: number;
  width: number;
  opacity?: number;
}) => (
  <DataBatch
    data-join-row={batch.id}
    x={x}
    y={y}
    width={width}
    height={tileHeight(batch)}
    marker={false}
    color={side === "build" ? BUILD : PROBE}
    opacity={opacity}
    label={`Inspect ${side} P${p} ${batch.id}`}
    className="flow-token"
    onInspect={batch.open}
  >
    {batch.rows.map((row, i) => (
      <g key={row.id} transform={`translate(0 ${rowStep * i})`}>
        <text x="9" y="17" fill={COLORS.muted} fontSize="11">
          {row.id}
        </text>
        <text x={width * 0.46} y="17" textAnchor="middle">
          {row.key ?? "NULL"}
        </text>
        <text x={width - 9} y="17" textAnchor="end">
          {row.value}
        </text>
      </g>
    ))}
  </DataBatch>
);

function singleRow(
  row: JoinRow,
  side: "build" | "probe",
  p: number,
  inspect: InputProps["inspect"],
): InputTile {
  return {
    id: row.id,
    rows: [row],
    open: () =>
      inspect(
        <>
          <h2>
            {side === "build" ? "Build" : "Probe"} P{p} · {row.id}
          </h2>
          <DataTable columns={["id", "key", "value"]} rows={[row]} />
        </>,
      ),
  };
}

/** Draw behind the input streams so a link never runs over a moving batch. */
export const FilterLinks = ({
  layout,
  shared,
  id,
}: Pick<InputProps, "layout" | "id"> & { shared: boolean }) => {
  const { bottom, queueY, cardY, buildHeight } = layout;
  return layout.probes.map(({ p, x, gateWidth }) => {
    const table = shared ? 0 : p;
    const from = layout.builds[table];
    const left = x - gateWidth / 2;
    return (
      <path
        key={p}
        data-filter-from={table}
        data-filter-to={p}
        d={`M${from.x + from.width / 2 - 9} ${cardY + buildHeight[table]} V${bottom + 10 + p * 8} H${left - 10} V${queueY + 20} H${left - 1}`}
        fill="none"
        stroke={BUILD}
        strokeDasharray="4 3"
        strokeWidth="1.5"
        markerEnd={`url(#${id}-build)`}
      >
        <title>
          {shared ? "Shared index" : `Build P${table}`} → filter probe P{p}
        </title>
      </path>
    );
  });
};

/** Keep each source slot fixed. Only rejected rows stay after the check.
 * The single predicate is published globally; each prepared lane shows only
 * its relevant keys. Decisions and the outbound batch come from the trace. */
const ProbeSource = ({
  layout,
  run,
  state,
  inspect,
  p,
  progress,
  sending,
}: InputProps & {
  p: number;
  progress: number;
  sending: boolean;
}) => {
  const { x, gateWidth } = layout.probes[p];
  const filter = state.dynamicFilter;
  const ready = filter.status === "ready";
  const shared = run.config.mode === "collect-left";
  const { queueY, queueEnd, cardY, sourceY } = layout;
  const table = shared ? 0 : p;
  const keys = state.indexes[table].map((b) => b.key ?? "NULL");
  const rows = run.right[p];
  const checked = filter.examined[p].length;
  const last = rows[checked - 1];
  const next = rows[checked];
  const removed = new Set(filter.removed[p].map((r) => r.id));
  const dropped = last && removed.has(last.id);
  const left = x - gateWidth / 2;
  const waiting = filter.status === "collecting";
  const decision = () => {
    if (waiting) return "Waiting for all builds";
    if (sending) return `Sending ${next.id}: ${next.key ?? "NULL"}`;
    if (next && (progress || !last))
      return `${ready ? "Check" : "Read"} ${next.id}: ${next.key ?? "NULL"}`;
    if (last)
      return `${dropped ? "Drop" : "Sent"} ${last.id}: ${last.key ?? "NULL"}`;
    return "No input";
  };
  return (
    <g data-source-partition={p}>
      <g
        data-probe-filter={ready || waiting ? p : undefined}
        textAnchor="middle"
        fontSize="11"
      >
        {(ready || waiting) && (
          <rect
            x={left}
            y={queueY}
            width={gateWidth}
            height={40}
            rx={6}
            fill={ready ? COLORS.accentSurface : COLORS.lane}
            stroke={ready ? BUILD : COLORS.border}
          />
        )}
        <text x={x} y={queueY + 15} fontWeight={650} fill={dataInk(BUILD)}>
          {ready
            ? `${shared ? "Shared" : `P${p} · keep`} {${keys.join(", ")}}`
            : `P${p} · ${waiting ? "Filter" : "No filter"}`}
        </text>
        <text
          x={x}
          y={queueY + 31}
          fill={
            progress || !last
              ? COLORS.ink
              : dropped
                ? COLORS.warning
                : COLORS.success
          }
        >
          {decision()}
        </text>
      </g>
      {rows.map((row, i) => {
        const drop = removed.has(row.id);
        if (!drop && (i < checked || (i === checked && sending))) return null;
        const current = !waiting && i === checked;
        const y = sourceY + i * 30;
        return (
          <DataBatch
            key={row.id}
            data-source-row={row.id}
            data-join-pruned-row={drop ? row.id : undefined}
            x={x}
            y={y}
            width={gateWidth}
            height={25}
            marker={false}
            color={PROBE}
            emphasis={current ? BUILD : undefined}
            className="flow-token"
            label={`Inspect source P${p} ${row.id}`}
            onInspect={() =>
              inspect(
                <>
                  <h2>
                    Probe source P{p} · {row.id}
                  </h2>
                  <p>
                    {drop
                      ? "Dropped before probing."
                      : current && progress
                        ? decision()
                        : "Not yet read."}
                  </p>
                  <DataTable columns={["id", "key", "value"]} rows={[row]} />
                </>,
              )
            }
          >
            <text x={8} y={17} fontSize={11} fill={COLORS.muted}>
              {row.id}
            </text>
            <text
              x={gateWidth * 0.34}
              y={17}
              fontSize={11}
              textAnchor="middle"
              fontWeight={650}
            >
              {row.key ?? "NULL"}
            </text>
            <text x={gateWidth - 36} y={17} textAnchor="end" fontSize={11}>
              {row.value}
            </text>
            {drop && (
              <>
                <line
                  x1={6}
                  x2={gateWidth - 33}
                  y1={13}
                  y2={13}
                  stroke={COLORS.warning}
                  strokeWidth="1.5"
                />
                <text
                  x={gateWidth - 5}
                  y={17}
                  fontSize={11}
                  textAnchor="end"
                  fill={COLORS.warning}
                >
                  Drop
                </text>
              </>
            )}
          </DataBatch>
        );
      })}
      <text x={x} y={queueEnd + 17} fontSize="11" textAnchor="middle">
        {state.probed[p].length}/{rows.length} sent · {removed.size} dropped
      </text>
      {sending && (
        <InputBatch
          batch={singleRow(next, "probe", p, inspect)}
          side="probe"
          p={p}
          x={x}
          width={gateWidth}
          y={
            queueY - 30 - progress * (queueY - 30 - (cardY + layout.cardHeight))
          }
        />
      )}
    </g>
  );
};

export const InputArrow = ({
  side,
  p,
  id,
  x,
  queueY,
  entryY,
}: {
  side: "build" | "probe";
  p: number;
  id: string;
  x: number;
  queueY: number;
  entryY: number;
}) => (
  <line
    data-input-arrow={p}
    aria-controls={`${id}-${side}-${p}`}
    x1={x}
    x2={x}
    y1={queueY - 5}
    y2={entryY + 2}
    stroke={side === "build" ? BUILD : PROBE}
    strokeWidth="1.8"
    markerEnd={`url(#${id}-${side})`}
  />
);

export const HashJoinInputs = (props: InputProps) => {
  const { layout, run, state, id, time, inspect } = props;
  return (
    <>
      {state.dynamicFilter.status === "ready" && (
        <FilterLinks
          layout={layout}
          id={id}
          shared={run.config.mode === "collect-left"}
        />
      )}
      <JoinInputs
        layout={layout}
        id={id}
        stream={(side, p) => {
          const build = side === "build";
          const rows = (build ? run.left : run.right)[p];
          const consumed = build
            ? state.tables[p].length
            : state.dynamicFilter.examined[p].length;
          const next =
            rows[consumed] &&
            run.events.find(
              (e) =>
                e.partition === p &&
                e.ids[0] === rows[consumed].id &&
                (build
                  ? e.kind === "build"
                  : e.kind === "probe" || e.kind === "filter-drop"),
            );
          const approach = build
            ? MOTION.hashJoin.input
            : Math.min(MOTION.hashJoin.input, run.config.probeDelay / 2);
          const progress = next
            ? progressWithin(time, next.at - approach, approach)
            : 0;
          return {
            progress,
            ended: build
              ? state.phase[p] !== "collecting"
              : state.probeEnded[p],
            pending: rows
              .slice(consumed)
              .map((row) => singleRow(row, side, p, inspect)),
            source:
              !build && run.config.dynamicFilter !== undefined ? (
                <ProbeSource
                  {...props}
                  p={p}
                  progress={progress}
                  sending={progress > 0 && !!next && next.kind === "probe"}
                />
              ) : undefined,
          };
        }}
      />
    </>
  );
};

/** Keep each input queue and its arrow on the same axis as its work area. */
export const JoinInputs = ({
  layout,
  id,
  stream,
}: Pick<InputProps, "layout" | "id"> & {
  stream: (
    side: "build" | "probe",
    p: number,
  ) => {
    pending: InputTile[];
    ended: boolean;
    progress: number;
    source?: ReactNode;
    fields?: string;
  };
}) => {
  const { queueY, queueEnd, height } = layout;
  return (
    <>
      {(["build", "probe"] as const).map((side) => {
        const build = side === "build";
        const color = build ? BUILD : PROBE;
        const columns = build ? layout.builds : layout.probes;
        const middle = (columns[0].x + columns.at(-1)!.x) / 2;
        const streams = columns.map(({ p }) => stream(side, p));
        return (
          <g key={side} data-join-input={side}>
            {columns.map((column) => {
              const { p, x, width } = column;
              const { pending, ended, progress, source } = streams[p];
              const remaining = pending.length;
              const pitch = (batch: InputTile) => tileHeight(batch) + 5;
              let offset = queueY;
              const clip = `${id}-${side}-${p}-queue`;
              const entryY =
                layout.cardY +
                (build ? layout.buildHeight[p] : layout.cardHeight);
              const batchWidth = Math.min(152, width - 14);
              return (
                <g key={p}>
                  <InputArrow
                    side={side}
                    p={p}
                    id={id}
                    x={x}
                    queueY={queueY}
                    entryY={entryY}
                  />
                  {source ?? (
                    <>
                      <clipPath id={clip}>
                        <rect
                          x={x - width / 2}
                          y={entryY}
                          width={width}
                          height={queueEnd - entryY}
                        />
                      </clipPath>
                      <g clipPath={`url(#${clip})`}>
                        {pending.map((batch, i) => {
                          const shift =
                            i === 0 ? queueY - entryY : pitch(pending[0]);
                          const start = offset;
                          offset += pitch(batch);
                          const y = start - progress * shift;
                          const entering = start + tileHeight(batch) > queueEnd;
                          if (
                            entering &&
                            (!progress ||
                              start - shift + tileHeight(batch) > queueEnd)
                          )
                            return null;
                          return (
                            <InputBatch
                              key={batch.id}
                              batch={batch}
                              side={side}
                              p={p}
                              x={x}
                              y={y}
                              width={batchWidth}
                              opacity={entering ? progress : 1}
                            />
                          );
                        })}
                      </g>
                      {!remaining && (
                        <text
                          x={x}
                          y={queueY + 17}
                          textAnchor="middle"
                          fontSize="11"
                          fill={COLORS.muted}
                        >
                          {build
                            ? ended
                              ? "Left EOF"
                              : "Waiting for left EOF"
                            : ended
                              ? "Probe EOF"
                              : "Waiting for probe EOF"}
                        </text>
                      )}
                      <text
                        x={x}
                        y={queueEnd + 17}
                        textAnchor="middle"
                        fill={dataInk(color)}
                        fontSize="11"
                      >
                        P{p} ·{" "}
                        {progress > 0
                          ? `Pull ${pending[0].id}`
                          : `${remaining} queued`}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
            <text
              x={middle}
              y={height - 26}
              className="join-section-label"
              textAnchor="middle"
              fill={dataInk(color)}
            >
              {build ? "LEFT UPSTREAM · BUILD" : "RIGHT UPSTREAM · PROBE"}
            </text>
            <text
              x={middle}
              y={height - 10}
              fontSize="11"
              textAnchor="middle"
              fill={COLORS.muted}
            >
              Row ID · {streams[0].fields ?? "key · value"}
            </text>
          </g>
        );
      })}
    </>
  );
};
