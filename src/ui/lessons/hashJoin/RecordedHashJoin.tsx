import { useId } from "react";
import type { ReactNode } from "react";
import type { RecordedRow } from "../../../core/datafusionRecording.ts";
import type { JoinKey } from "../../../core/planJoin.ts";
import { planJoinAt } from "../../../core/planJoin.ts";
import type { PlanNode, PlanRun } from "../../../core/recordingRun.ts";
import { COLORS, dataInk } from "../../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { BuildTable, ProbeLane } from "./HashJoinActivity.tsx";
import { JoinDiagram, OutputBatch, OutputLane } from "./HashJoinFlow.tsx";
import { FilterLinks, InputArrow } from "./HashJoinInputs.tsx";
import { BUILD, PROBE, joinLayout, planJoinGrid } from "./hashJoinLayout.ts";
import type { JoinLayout } from "./hashJoinLayout.ts";

type Snapshot = ReturnType<typeof planJoinAt>;
type Probe = Snapshot["probes"][number];
type Inspect = (content: ReactNode) => void;
type Props = {
  run: PlanRun;
  node: PlanNode;
  time: number;
  inspect?: Inspect;
  compact?: boolean;
};

export const keyText = (key: JoinKey) =>
  key
    .map((v) =>
      v === null
        ? "NULL"
        : v === "NULL" || !v || v.includes(",")
          ? JSON.stringify(v)
          : v,
    )
    .join(", ");
const shorten = (value: string, max: number) =>
  value.length > max ? value.slice(0, max - 1) + "…" : value;
const rowsText = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;
const Rows = ({ rows }: { rows: RecordedRow[] }) => (
  <DataTable columns={Object.keys(rows[0] ?? {})} rows={rows} />
);

// Animate equality candidates within a batch, without attributing an emitted
// batch to an individual key. A later poll supersedes the previous highlight.
function lookupAt(probe: Probe, time: number) {
  const batch = probe.latest;
  const size = batch?.rows.length ?? 0;
  if (!batch || !size || !probe.lookups.length) return;
  const step = MOTION.hashJoin.probe / size;
  const index = Math.min(size - 1, Math.floor((time - batch.at) / step));
  const lookup = probe.lookups[probe.rows.length - size + index];
  return {
    lookup,
    progress: progressWithin(time, batch.at + index * step, step),
  };
}

/** The card and focused scene use the same snapshot and lane order. */
export const RecordedHashJoin = ({
  run,
  node,
  time,
  inspect,
  compact = false,
}: Props) => {
  const id = useId().replace(/:/g, "");
  const snapshot = planJoinAt(run, node, time);
  const { builds, probes, shared, canCompare, wouldSkip } = snapshot;
  const meta = node.hashJoin;
  const keys = canCompare ? meta?.keys : null;
  const names = (side: "build" | "probe") =>
    keys?.map((k) => k[side]).join(", ") ?? "keys unavailable";
  const example =
    canCompare && meta?.joinType === "Inner" && meta.hasResidual === false;
  const layout = joinLayout(
    builds.map(() => 4),
    probes.length,
    compact,
    example ? 2 : undefined,
  );
  const grid = compact ? planJoinGrid(builds.length, probes.length) : layout;
  const lookups = probes.map((p) => lookupAt(p, time));
  const active = new Set(
    lookups.flatMap((item) =>
      item && item.progress < 1 ? item.lookup.buildRows : [],
    ),
  );
  const lanes = (
    <>
      {builds.map((build, p) => {
        const column = grid.builds[p];
        const fields = keys?.map((k) => k.build) ?? [];
        const groups = Array.from(build.groups.values());
        const refs = new Map(build.rows.map((row, i) => [row, `B${i + 1}`]));
        const entries = build.rows.map((row, i) => {
          const payload = Object.keys(row).find((k) => !fields.includes(k));
          return {
            id: `B${i + 1}`,
            key: keys ? shorten(keyText(fields.map((f) => row[f])), 5) : "—",
            value: payload
              ? shorten(
                  `${payload}: ${row[payload] ?? "NULL"}`,
                  column.width < 160 ? 8 : 12,
                )
              : "",
          };
        });
        // Sample large tables without dropping a non-adjacent duplicate from
        // the highlight. Retain the original row numbers and input order.
        const sample = entries
          .map((_, i) => i)
          .sort(
            (a, b) =>
              Number(active.has(build.rows[b])) -
              Number(active.has(build.rows[a])),
          )
          .slice(0, 4)
          .sort((a, b) => a - b)
          .map((i) => entries[i]);
        const status = build.ended ? "Input ended" : "Collecting";
        const title = shared ? "Shared build" : `Build P${p}`;
        const open =
          inspect &&
          (() =>
            inspect(
              <>
                <h2>
                  {title} · {names("build")}
                </h2>
                <p>
                  B numbers identify rows in recorded input order. Key groups
                  explain equality, not physical hash buckets.
                </p>
                <Rows rows={build.rows} />
                {groups.length > 0 && (
                  <DataTable
                    columns={["Key", "Build rows"]}
                    rows={groups.map((g) => ({
                      Key: keyText(g.key),
                      "Build rows": g.rows.map((r) => refs.get(r)).join(", "),
                    }))}
                  />
                )}
              </>,
            ));
        return (
          <g key={p} data-plan-build={p}>
            <BuildTable
              id={id}
              column={column}
              compact={compact}
              stacked={compact}
              y={compact ? 2 : layout.cardY}
              height={compact ? 84 : layout.buildHeight[p]}
              shared={shared}
              open={open}
              ready={build.ended}
              count={build.rows.length}
              capacity={4}
              title={title}
              status={build.rows.length > 4 ? `${status} · sample` : status}
              rows={sample}
              index={
                build.ended
                  ? groups.slice(0, 4).map((g) => ({
                      key: shorten(keyText(g.key), 5),
                      ids: g.rows
                        .slice(0, 3)
                        .map((r) => refs.get(r)!)
                        .concat(g.rows.length > 3 ? ["…"] : []),
                    }))
                  : []
              }
              active={
                new Set(
                  build.rows
                    .filter((r) => active.has(r))
                    .map((r) => refs.get(r)!),
                )
              }
              chips={groups.map((g) => ({
                text: `${keyText(g.key)} ×${g.rows.length}`,
                active: g.rows.some((r) => active.has(r)),
              }))}
              summary={shorten(
                build.ended && !build.rows.length
                  ? "Empty · EOF"
                  : `${names("build")} · ${build.ended ? "EOF" : "collecting"}`,
                21,
              )}
            />
          </g>
        );
      })}
      {probes.map((probe, p) => {
        const column = grid.probes[p];
        const current = lookups[p];
        const lookup = current?.lookup;
        const status = probe.queued
          ? `Queued · ${rowsText(probe.queued.rows)}`
          : probe.ended
            ? probe.rows.length
              ? "Probe EOF"
              : "Empty · EOF"
            : probe.outputEnded
              ? "Output ended"
              : probe.rows.length
                ? "Streaming probe"
                : probe.build?.ended
                  ? "Awaiting probe"
                  : "Waiting for build";
        const match = lookup
          ? `${keyText(lookup.key)} → ${lookup.buildRows.length ? lookup.buildRows.map((r) => `B${probe.build.rows.indexOf(r) + 1}`).join(", ") : "no match"}`
          : canCompare
            ? "No lookup yet"
            : "Keys unavailable";
        const output = probe.latestOutput;
        const open =
          inspect &&
          (() =>
            inspect(
              <>
                <h2>
                  Probe P{p} · {names("probe")}
                </h2>
                <Rows rows={probe.rows} />
                <h3>Build candidates · {match}</h3>
                <p>
                  Equal keys are inferred. Only recorded output batches count as
                  returned rows.
                </p>
                <Rows rows={lookup?.buildRows ?? []} />
                <h3>Output P{p}</h3>
                <Rows rows={probe.output} />
              </>,
            ));
        return (
          <g key={p} data-plan-probe={p}>
            <ProbeLane
              id={id}
              column={column}
              compact={compact}
              stacked={compact}
              y={compact ? 2 : layout.cardY}
              height={compact ? 84 : layout.cardHeight}
              open={open}
              status={status}
              detail={match}
              count={probe.rows.length}
              out={probe.output.length}
              chips={probe.lookups.map((l) => ({
                text: `${keyText(l.key)} ${l.buildRows.length ? "✓" : "miss"}`,
                active: l === lookup && current!.progress < 1,
                miss: !l.buildRows.length,
              }))}
              summary={shorten(lookup ? match : status, 21)}
              label={`${shared ? "Shared" : `P${p}`} · key candidates`}
              match={shorten(match, column.width < 160 ? 17 : 21)}
              input={shorten(
                lookup
                  ? `${names("probe")}: ${keyText(lookup.key)}`
                  : probe.rows.length
                    ? "Recorded rows"
                    : probe.outputEnded
                      ? "No batch"
                      : "No rows yet",
                17,
              )}
              progress={current?.progress ?? 1}
              showOutput={!!output && output.at >= (probe.latest?.at ?? 0)}
              result={{
                caption: "Recorded output",
                value: rowsText(probe.output.length),
              }}
            />
          </g>
        );
      })}
    </>
  );
  if (compact)
    return (
      <svg
        width={grid.width}
        height={88}
        className="hashjoin-flow"
        data-testid="hash-join-tray"
      >
        {lanes}
      </svg>
    );

  const subtitle = shorten(
    `${meta?.mode ?? "Unknown mode"} · ${meta?.joinType ?? "Join"} · ${canCompare ? `${names("build")} ${meta?.nullsEqual ? "IS NOT DISTINCT FROM" : "="} ${names("probe")}` : "Keys unavailable"}`,
    Math.floor(layout.width / 8) - 5,
  );
  return (
    <div data-testid="recorded-join">
      <JoinDiagram
        layout={layout}
        id={id}
        shared={shared}
        subtitle={subtitle}
        note={
          example
            ? wouldSkip === undefined
              ? "What if: exact key filter · awaiting all builds"
              : `What if: exact key filter · ${wouldSkip} rows could be skipped`
            : undefined
        }
        output={probes.map((p, i) => {
          const column = layout.probes[i];
          const batch = p.latestOutput;
          const progress = batch
            ? progressWithin(time, batch.at, MOTION.hashJoin.output)
            : 1;
          const open = (rows: RecordedRow[]) =>
            inspect?.(
              <>
                <h2>Output P{i}</h2>
                <Rows rows={rows} />
              </>,
            );
          return (
            <g key={i}>
              <OutputLane
                column={column}
                id={id}
                top={layout.top}
                count={p.output.length}
                open={() => open(p.output)}
                status={
                  p.outputEnded
                    ? "Output EOF"
                    : batch
                      ? `Last batch · ${rowsText(batch.rows.length)}`
                      : "Waiting"
                }
              />
              {batch && progress < 1 && (
                <OutputBatch
                  column={column}
                  top={layout.top}
                  progress={progress}
                  count={batch.rows.length}
                  color={PROBE}
                  label={rowsText(batch.rows.length)}
                  open={() => open(batch.rows)}
                />
              )}
            </g>
          );
        })}
      >
        {lanes}
        <RecordedInputs
          id={id}
          snapshot={snapshot}
          layout={layout}
          inspect={inspect}
          time={time}
        />
      </JoinDiagram>
      <p className="model-note">
        Recorded batches · B numbers follow build input order. Key groups and
        lookup highlights are inferred.
        {example &&
          " Crossed-out keys illustrate possible filtering, not measured drops."}
      </p>
    </div>
  );
};

const RecordedInputs = ({
  snapshot,
  layout,
  id,
  inspect,
  time,
}: {
  snapshot: Snapshot;
  layout: JoinLayout;
  id: string;
  inspect?: Inspect;
  time: number;
}) => {
  const { builds, probes, wouldSkip, shared } = snapshot;
  const { queueY, sourceY, cardY, buildHeight, cardHeight, height } = layout;
  return (
    <>
      {wouldSkip !== undefined && (
        <FilterLinks layout={layout} id={id} shared={shared} />
      )}
      {(["build", "probe"] as const).map((side) => {
        const build = side === "build";
        const columns = build ? layout.builds : layout.probes;
        const color = build ? BUILD : PROBE;
        return (
          <g key={side} data-join-input={side}>
            {columns.map(({ p, x, width }) => {
              const stream = build ? builds[p] : probes[p];
              const probe = probes[p];
              const batch = stream.latest;
              const entryY = cardY + (build ? buildHeight[p] : cardHeight);
              const progress = batch
                ? progressWithin(time, batch.at, MOTION.hashJoin.input)
                : 1;
              const gate = !build && wouldSkip !== undefined;
              const gateWidth = layout.probes[p]?.gateWidth ?? 0;
              const keyList = gate
                ? Array.from(probe.build.groups.values(), (g) =>
                    keyText(g.key),
                  ).join(", ")
                : "";
              return (
                <g key={p}>
                  <InputArrow
                    side={side}
                    p={p}
                    x={x}
                    id={id}
                    queueY={queueY}
                    entryY={entryY}
                  />
                  {batch && progress < 1 && (
                    <circle
                      cx={x}
                      cy={queueY - 6 - progress * (queueY - entryY - 12)}
                      r="3"
                      fill={color}
                    />
                  )}
                  {gate && (
                    <g data-probe-filter={p} textAnchor="middle" fontSize={11}>
                      <rect
                        x={x - gateWidth / 2}
                        y={queueY}
                        width={gateWidth}
                        height={40}
                        rx={6}
                        stroke={BUILD}
                        fill={COLORS.accentSurface}
                      />
                      <text x={x} y={queueY + 15} fill={dataInk(BUILD)}>
                        {shorten(`Keep {${keyList}}`, 20)}
                      </text>
                      <text x={x} y={queueY + 31}>
                        {probe.lookups.slice(-4).map((l, i) => (
                          <tspan
                            key={i}
                            textDecoration={
                              !l.buildRows.length ? "line-through" : undefined
                            }
                            fill={
                              l.buildRows.length ? COLORS.ink : COLORS.warning
                            }
                          >
                            {` ${shorten(keyText(l.key), 4)} `}
                          </tspan>
                        ))}
                      </text>
                    </g>
                  )}
                  {!build && probe.queued ? (
                    <text
                      x={x}
                      y={sourceY + 18}
                      textAnchor="middle"
                      fontSize={11}
                      fill={COLORS.warning}
                    >
                      P{p} · {rowsText(probe.queued.rows)} queued
                    </text>
                  ) : batch ? (
                    <DataBatch
                      x={x}
                      y={sourceY}
                      width={Math.min(148, width - 10)}
                      height={28}
                      marker={false}
                      label={`Inspect latest ${side} P${p} batch`}
                      className="flow-token"
                      color={color}
                      onInspect={() =>
                        inspect?.(
                          <>
                            <h2>{batch.id}</h2>
                            <Rows rows={batch.rows} />
                          </>,
                        )
                      }
                    >
                      <text x={9} y={18} fontSize={11}>
                        P{p} · last: {rowsText(batch.rows.length)}
                      </text>
                    </DataBatch>
                  ) : (
                    <text
                      x={x}
                      y={sourceY + 18}
                      textAnchor="middle"
                      fontSize={11}
                    >
                      P{p} · no batch
                    </text>
                  )}
                  <text
                    x={x}
                    y={sourceY + 48}
                    fontSize={11}
                    textAnchor="middle"
                    fill={COLORS.muted}
                  >
                    {rowsText(stream.rows.length)} in
                    {stream.ended ? " · EOF" : ""}
                  </text>
                </g>
              );
            })}
            <text
              x={(columns[0].x + columns.at(-1)!.x) / 2}
              y={height - 24}
              textAnchor="middle"
              className="join-section-label"
              fill={dataInk(color)}
            >
              {build ? "LEFT INPUT · BUILD" : "RIGHT INPUT · PROBE"}
            </text>
          </g>
        );
      })}
    </>
  );
};
