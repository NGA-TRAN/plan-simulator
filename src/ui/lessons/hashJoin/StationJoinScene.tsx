import { useId, type ReactNode } from "react";
import type { hashJoinFrame } from "../../../core/hashJoinPlan.ts";
import type { PlanBatch } from "../../../core/planStream.ts";
import type { stationJoin } from "../../../core/stationExamples.ts";
import { MOTION, progressWithin } from "../../../presentation/motion.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { StationRows, useReducedMotion } from "../../common/StationFlow.tsx";
import { BuildTable, ProbeLane } from "./HashJoinActivity.tsx";
import { JoinDiagram, OutputBatch, OutputLane } from "./HashJoinFlow.tsx";
import { JoinInputs } from "./HashJoinInputs.tsx";
import { JoinScene } from "./HashJoinScene.tsx";
import { joinLayout, PROBE } from "./hashJoinLayout.ts";

type Props = {
  join: ReturnType<typeof stationJoin>;
  state: NonNullable<ReturnType<typeof hashJoinFrame>["snapshot"]>;
  time: number;
  target: number;
  inspect: (content: ReactNode) => void;
};

const rowsOf = (batches: readonly PlanBatch[]) =>
  batches.flatMap((b) => b.rows);

function bufferPreview({ join, state }: Props, p: number) {
  const rows = state.buffered[p];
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

/** Adapt the batch model to the same build/probe layout as the row examples.
 * Only the latest lookup is highlighted; returns use the join's own clock. */
export const StationJoinScene = (props: Props) => {
  const { join, state, time, target, inspect } = props;
  const id = useId().replace(/:/g, "");
  const reduced = useReducedMotion();
  const { plan, run, columns } = join;
  const capacities = run.build.batches.map((batches) => rowsOf(batches).length);
  const lanes = run.parts.map((_, p) => {
    const build = rowsOf(state.build[p]);
    const probe = rowsOf(state.probe[p]);
    const latest = state.probe[p].at(-1);
    const matches = state.lookups[p].at(-1)?.matches ?? [];
    const buildIds = matches.flatMap((m) => m.buildIds);
    const match = latest
      ? latest.rows
          .map(
            (row, i) =>
              `${row.cells.ref} → ${matches[i].buildIds.join(", ") || "no match"}`,
          )
          .join(" · ")
      : "No lookup yet";
    const progress = latest
      ? progressWithin(time, latest.at, MOTION.hashJoin.probe)
      : 1;
    const ready = state.buildReady[p];
    const indexing = !ready && time >= run.build.endAt[p];
    const buildStatus = ready
      ? "Index ready"
      : indexing
        ? "Indexing keys"
        : "Collecting rows";
    // The synthetic stations have unique IDs. Never expose the index before readiness.
    const index = ready
      ? build.map((row) => ({ key: String(row.cells.station), ids: [row.id] }))
      : [];
    const status = state.ended[p]
      ? "probe EOF"
      : state.probeReady[p]
        ? "streaming probe"
        : "waiting for build";
    const buffered = state.buffered[p];
    const batches = state.outputs[p];
    const output = rowsOf(batches);
    const batch = batches.at(-1);
    const flight = batch
      ? progressWithin(time, batch.at, MOTION.hashJoin.output)
      : 1;
    return {
      p,
      build,
      probe,
      latest,
      buildIds,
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
            subtitle={`Partitioned · inner · station = ref · ${plan.projection ? "projection [3, 1]" : "all columns"}`}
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
                ready,
                indexing,
                buildStatus,
                buildIds,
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
                    key: String(cells.station),
                    value: String(cells.name),
                  }))}
                  index={index}
                  active={new Set(progress < 1 ? buildIds : [])}
                  chips={build.map((row) => ({
                    text: `${row.cells.station}:${row.id}`,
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
                          columns={["station", "row references"]}
                          rows={index.map(({ key, ids }) => ({
                            station: key,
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
                latest,
                status,
                build,
                buildIds,
                match,
                progress,
                buffered,
                output,
              }) => {
                const buffer = `Buffered · ${buffered.length} / ${target}`;
                return (
                  <ProbeLane
                    key={p}
                    id={id}
                    column={layout.probes[p]}
                    y={layout.cardY}
                    height={layout.cardHeight}
                    compact={compact}
                    status={status}
                    detail={match}
                    count={probe.length}
                    input={
                      latest
                        ? `${latest.id} · ref: ${latest.rows.map((r) => r.cells.ref).join(", ")}`
                        : "Still upstream"
                    }
                    label={`P${p} index · hash(ref)`}
                    match={match}
                    progress={reduced ? 1 : progress}
                    showOutput={buildIds.length > 0}
                    result={{
                      caption: buffer,
                      value: bufferPreview(props, p),
                      buffered: !!buffered.length,
                    }}
                    chips={
                      latest?.rows.map((r) => ({
                        text: `ref ${r.cells.ref}`,
                      })) ?? []
                    }
                    summary={state.probeReady[p] ? buffer : status}
                    open={() =>
                      inspect(
                        <>
                          <h2>
                            Probe P{p} · {status}
                          </h2>
                          <StationRows
                            title={buffer}
                            columns={columns}
                            rows={buffered}
                          />
                          <StationRows
                            title="Latest probe batch"
                            columns={plan.probe.columns}
                            rows={latest?.rows ?? []}
                          />
                          <StationRows
                            title={`Matching build rows · ${match}`}
                            columns={plan.build.columns}
                            rows={build.filter((r) => buildIds.includes(r.id))}
                          />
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
