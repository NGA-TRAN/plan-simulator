import { useId, type ReactNode } from "react";
import type {
  hashJoinFrame,
  PreparedHashJoin,
} from "../../../core/hashJoinPlan.ts";
import type { PlanBatch } from "../../../core/planStream.ts";
import { transferPositions } from "../../../presentation/batchFlow.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataBatch } from "../../common/DataBatch.tsx";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { bufferCaption } from "../../common/OutputBuffer.tsx";
import { StationRows, useReducedMotion } from "../../common/StationFlow.tsx";
import { BuildTable, ProbeLane } from "./HashJoinActivity.tsx";
import { JoinDiagram, OutputBatch, OutputLane } from "./HashJoinFlow.tsx";
import { JoinInputs } from "./HashJoinInputs.tsx";
import { JoinScene } from "./HashJoinScene.tsx";
import { BUILD, joinLayout, PROBE } from "./hashJoinLayout.ts";

type Props = {
  join: PreparedHashJoin & { run: NonNullable<PreparedHashJoin["run"]> };
  state: NonNullable<ReturnType<typeof hashJoinFrame>["snapshot"]>;
  working: NonNullable<ReturnType<typeof hashJoinFrame>["working"]>;
  time: number;
  target: number;
  /** Connected plans own the transfer intervals. Never queue future inputs. */
  transfer?: number;
  inspect: (content: ReactNode) => void;
};

const rowsOf = (batches: readonly PlanBatch[]) =>
  batches.flatMap((b) => b.rows);

// The curated join has one station per probe key. Its last input row
// corresponds to the last buffered match once the lookup commits.
const example = (batch: PlanBatch) => batch.rows.at(-1)!;

function bufferPreview(
  { join, state, transfer }: Props,
  p: number,
  current?: PlanBatch,
) {
  const rows = state.buffered[p];
  if (transfer && rows.length) {
    if (current) return "Earlier matches";
    const { name, trips } = rows.at(-1)!.cells;
    return `${name} · ${trips} trips`;
  }
  if (rows.length)
    return join.plan.projection
      ? rows.map(({ cells }) => `${cells.hour} ${cells.name}`).join(" · ")
      : join.columns.join(", ");
  if (state.ended[p]) return "Drained";
  const latest = state.lookups[p].at(-1);
  if (!latest) return "Waiting for matches";
  if (latest.matches.every((m) => !m.buildIds.length))
    return `${latest.batchId} · no match`;
  return "Batch returned";
}

/** Adapt the batch model to the same build/probe layout as the row examples. */
export const StationJoinScene = (props: Props) => {
  const { join, state, working, time, target, inspect, transfer } = props;
  const id = useId().replace(/:/g, "");
  const reduced = useReducedMotion();
  const { plan, run, columns } = join;
  const capacities = run.build.batches.map((batches) => rowsOf(batches).length);
  const lanes = run.parts.map((_, p) => {
    const build = rowsOf(state.build[p]);
    const probe = rowsOf(state.probe[p]);
    const current = working.probe.find(
      ({ partition }) => partition === p,
    )?.batch;
    const latest = state.probe[p].at(-1);
    const input = current ?? latest;
    const sample = transfer && input ? example(input) : undefined;
    const matches = state.lookups[p].at(-1)?.matches ?? [];
    const buildIds = matches.flatMap((m) => m.buildIds);
    const key = plan.probe.key;
    let lookupIds = buildIds;
    let match = "No lookup yet";
    if (sample) {
      lookupIds = current
        ? []
        : matches.find((m) => m.probeId === sample.id)!.buildIds;
      match = current
        ? `Looking up ${sample.cells[key]}`
        : `${sample.cells[key]} → ${lookupIds.join(", ") || "no match"}`;
    } else if (latest) {
      match = latest.rows
        .map(
          (row, i) =>
            `${row.cells[key]} → ${matches[i].buildIds.join(", ") || "no match"}`,
        )
        .join(" · ");
    }
    // ProbeLane draws input → lookup in the first half, then lookup → buffer.
    let progress = 1;
    if (current?.start !== undefined)
      progress =
        progressWithin(time, current.start, current.at - current.start) / 2;
    else if (latest && !state.ended[p])
      progress = transfer
        ? 0.5 + progressWithin(time, latest.at, MOTION.hashJoin.output) / 2
        : progressWithin(time, latest.at, MOTION.hashJoin.probe);
    const ready = state.buildReady[p];
    const indexing = !ready && time >= run.build.endAt[p];
    const buildStatus = ready
      ? "Index ready"
      : indexing
        ? "Indexing keys"
        : "Collecting rows";
    // The synthetic stations have unique IDs. Never expose the index before readiness.
    const index = ready
      ? build.map((row) => ({
          key: String(row.cells[plan.build.key]),
          ids: [row.id],
        }))
      : [];
    let status = state.probeReady[p] ? "streaming probe" : "waiting for build";
    if (state.ended[p])
      status = transfer ? "probe EOF · latest batch" : "probe EOF";
    else if (transfer && input) {
      const count = input.rows.length;
      status = `${current ? "Probing" : "Latest batch ·"} ${count} ${count === 1 ? "row" : "rows"}`;
    }
    // The compact table may only fit one key before the overflow count.
    const matched = transfer && build.find((r) => r.id === lookupIds[0]);
    const chipRows = matched
      ? [matched, ...build.filter((r) => r !== matched)]
      : build;
    const buffered = state.buffered[p];
    const batches = state.outputs[p];
    const output = rowsOf(batches);
    const batch = batches.at(-1);
    const flight = batch
      ? progressWithin(time, batch.at, transfer ?? MOTION.hashJoin.output)
      : 1;
    return {
      p,
      build,
      chipRows,
      probe,
      current,
      latest,
      sample,
      buildIds,
      lookupIds,
      match,
      progress,
      ready,
      indexing,
      buildStatus,
      index,
      status,
      buffered,
      batches,
      output,
      batch,
      flight,
    };
  });
  const returned = lanes.flatMap((l) => l.output).length;
  const results = (
    <>
      <h2>Joined rows</h2>
      <p>{returned} rows returned so far. Buffered matches are not included.</p>
      {lanes.map(({ p, output }) => (
        <section key={p}>
          <h3>Output P{p}</h3>
          <DataTable columns={columns} rows={output.map((row) => row.cells)} />
        </section>
      ))}
    </>
  );
  return (
    <JoinScene
      title="One table per pair of input partitions"
      inlineResults={transfer === undefined}
      inspect={inspect}
      results={results}
      retained={lanes.flatMap((l) => l.build).length}
      probed={lanes.flatMap((l) => l.probe).length}
      returned={returned}
    >
      {(compact) => {
        const layout = joinLayout(capacities, lanes.length, compact);
        return (
          <JoinDiagram
            layout={layout}
            id={id}
            shared={false}
            subtitle={`Partitioned · inner · ${plan.build.key} = ${plan.probe.key} · ${plan.projection ? `projection [${plan.projection.join(", ")}]` : "all columns"}`}
            output={lanes.map(({ p, output, batches, batch, flight }) => (
              <g key={p}>
                <OutputLane
                  column={layout.probes[p]}
                  id={id}
                  top={layout.top}
                  count={output.length}
                  status={`${batches.length} ${batches.length === 1 ? "batch" : "batches"} returned`}
                  open={() =>
                    inspect(
                      <StationRows
                        title={`Output P${p}`}
                        columns={columns}
                        rows={output}
                      />,
                    )
                  }
                />
                {batch && flight < 1 && (
                  <OutputBatch
                    column={layout.probes[p]}
                    top={layout.top}
                    color={PROBE}
                    count={batch.rows.length}
                    progress={reduced ? 0 : flight}
                    label={`${batch.rows.length} ${batch.rows.length === 1 ? "row" : "rows"}`}
                    open={() =>
                      inspect(
                        <StationRows
                          title={`Output P${p} · ${batch.id}`}
                          columns={columns}
                          rows={batch.rows}
                        />,
                      )
                    }
                  />
                )}
              </g>
            ))}
          >
            {lanes.map(
              ({
                p,
                build,
                chipRows,
                ready,
                indexing,
                buildStatus,
                lookupIds,
                index,
                progress,
              }) => (
                <BuildTable
                  key={p}
                  id={id}
                  column={layout.builds[p]}
                  y={layout.cardY}
                  height={layout.buildHeight[p]}
                  compact={compact}
                  shared={false}
                  ready={ready}
                  indexing={indexing}
                  status={buildStatus}
                  capacity={capacities[p]}
                  count={build.length}
                  rows={build.map(({ id, cells }) => ({
                    id,
                    key: String(cells[plan.build.key]),
                    value: String(cells.name),
                  }))}
                  index={index}
                  active={new Set(progress < 1 ? lookupIds : [])}
                  chips={chipRows.map((row) => ({
                    text: `${row.cells[plan.build.key]}:${row.id}`,
                  }))}
                  summary={buildStatus}
                  open={() =>
                    inspect(
                      <>
                        <StationRows
                          title={`Build table P${p}`}
                          columns={plan.build.columns}
                          rows={build}
                        />
                        <h3>Logical hash index · {buildStatus}</h3>
                        <DataTable
                          columns={[plan.build.key, "row references"]}
                          rows={index.map(({ key, ids }) => ({
                            [plan.build.key]: key,
                            "row references": ids.join(", "),
                          }))}
                        />
                      </>,
                    )
                  }
                />
              ),
            )}
            {lanes.map(
              ({
                p,
                probe,
                current,
                latest,
                sample,
                status,
                build,
                buildIds,
                lookupIds,
                match,
                progress,
                buffered,
                output,
              }) => {
                const buffer = bufferCaption(buffered.length, target);
                return (
                  <ProbeLane
                    key={p}
                    id={id}
                    column={layout.probes[p]}
                    y={layout.cardY}
                    height={layout.cardHeight}
                    compact={compact}
                    status={status}
                    detail={
                      sample ? `${status} · ${sample.id} · ${match}` : match
                    }
                    count={
                      probe.length +
                      (compact && current ? current.rows.length : 0)
                    }
                    input={
                      sample
                        ? `${sample.cells[plan.probe.key]} · ${sample.cells.trips} trips`
                        : latest
                          ? `${latest.id} · ref: ${latest.rows.map((r) => r.cells.ref).join(", ")}`
                          : "Still upstream"
                    }
                    label={`P${p} index · hash(${plan.probe.key})`}
                    match={match}
                    progress={reduced ? 1 : progress}
                    showOutput={lookupIds.length > 0}
                    result={{
                      held: buffered.length,
                      target,
                      value: bufferPreview(props, p, current),
                    }}
                    chips={
                      sample
                        ? [
                            { text: `id ${sample.cells[plan.probe.key]}` },
                            { text: current ? "Probing" : "Latest" },
                          ]
                        : (latest?.rows.map((r) => ({
                            text: `${plan.probe.key} ${r.cells[plan.probe.key]}`,
                          })) ?? [])
                    }
                    summary={state.probeReady[p] ? buffer : status}
                    open={() =>
                      inspect(
                        <>
                          <h2>
                            Probe P{p} · {status}
                          </h2>
                          {current && (
                            <StationRows
                              title={`Current probe batch · ${current.id}`}
                              columns={plan.probe.columns}
                              rows={current.rows}
                            />
                          )}
                          <StationRows
                            title={buffer}
                            columns={columns}
                            rows={buffered}
                          />
                          {(latest || !transfer) && (
                            <>
                              <StationRows
                                title={
                                  transfer
                                    ? `Latest completed probe batch · ${latest!.id}`
                                    : "Latest probe batch"
                                }
                                columns={plan.probe.columns}
                                rows={latest?.rows ?? []}
                              />
                              <StationRows
                                title={`Matching build rows · ${transfer ? latest!.id : match}`}
                                columns={plan.build.columns}
                                rows={build.filter((r) =>
                                  buildIds.includes(r.id),
                                )}
                              />
                            </>
                          )}
                          <StationRows
                            title="Returned rows"
                            columns={columns}
                            rows={output}
                          />
                        </>,
                      )
                    }
                  />
                );
              },
            )}
            <JoinInputs
              layout={layout}
              id={id}
              stream={(side, p) => {
                const stream = run[side];
                const pending = stream.batches[p].slice(state[side][p].length);
                const next = pending[0];
                const [key, value] = plan[side].columns;
                if (transfer) {
                  // `start` is the start of probe work; `at` commits its lookup.
                  // Only batches actually on the connection belong below the box.
                  const incoming = pending.map((batch) => ({
                    batch,
                    at: (batch.start ?? batch.at) - transfer,
                  }));
                  const column = (
                    side === "build" ? layout.builds : layout.probes
                  )[p];
                  const { x } = column;
                  const width = Math.min(128, column.width);
                  const entry =
                    layout.cardY +
                    (side === "build"
                      ? layout.buildHeight[p]
                      : layout.cardHeight);
                  const bottom = layout.queueEnd;
                  const clip = `${id}-${side}-${p}-transfer`;
                  const moving = transferPositions(
                    incoming,
                    time,
                    transfer,
                    bottom,
                    bottom - entry,
                    () => 40,
                    reduced,
                  );
                  return {
                    fields: `${key} · ${value}`,
                    ended: time >= stream.endAt[p],
                    progress: 0,
                    pending: [],
                    source: (
                      <g>
                        <clipPath id={clip}>
                          <rect
                            x={x - width / 2 - 2}
                            y={entry}
                            width={width + 4}
                            height={bottom - entry}
                          />
                        </clipPath>
                        <g clipPath={`url(#${clip})`}>
                          {moving.map(({ batch: { batch }, y }) => {
                            const row =
                              side === "probe" ? example(batch) : batch.rows[0];
                            return (
                              <DataBatch
                                key={batch.id}
                                data-join-row={batch.id}
                                x={x}
                                y={y}
                                width={width}
                                height={40}
                                className="flow-token"
                                color={side === "build" ? BUILD : PROBE}
                                label={`Inspect ${side} P${p} ${batch.id}`}
                                onInspect={() =>
                                  inspect(
                                    <StationRows
                                      title={`${side} P${p} · ${batch.id}`}
                                      columns={plan[side].columns}
                                      rows={batch.rows}
                                    />,
                                  )
                                }
                              >
                                <text x={width / 2} y={16} textAnchor="middle">
                                  {batch.rows.length}{" "}
                                  {batch.rows.length === 1 ? "row" : "rows"}
                                </text>
                                <text
                                  x={width / 2}
                                  y={32}
                                  textAnchor="middle"
                                  fontSize="11"
                                >
                                  {row.id} · {row.cells[key]} ·{" "}
                                  {row.cells[value]}
                                </text>
                              </DataBatch>
                            );
                          })}
                        </g>
                        <text
                          x={x}
                          y={bottom + 17}
                          textAnchor="middle"
                          fontSize={11}
                        >
                          P{p} ·{" "}
                          {time >= stream.endAt[p]
                            ? "End of stream"
                            : `${moving.length} in transit`}
                        </text>
                      </g>
                    ),
                  };
                }
                return {
                  fields: `${key} · ${value}`,
                  ended: time >= stream.endAt[p],
                  progress:
                    next && !reduced
                      ? progressWithin(
                          time,
                          next.at - MOTION.hashJoin.input,
                          MOTION.hashJoin.input,
                        )
                      : 0,
                  pending: pending.map((batch) => ({
                    id: batch.id,
                    rows: batch.rows.map(({ id, cells }) => ({
                      id,
                      key: cells[key],
                      value: cells[value],
                    })),
                    open: () =>
                      inspect(
                        <StationRows
                          title={`${side} P${p} · ${batch.id}`}
                          columns={plan[side].columns}
                          rows={batch.rows}
                        />,
                      ),
                  })),
                };
              }}
            />
          </JoinDiagram>
        );
      }}
    </JoinScene>
  );
};
