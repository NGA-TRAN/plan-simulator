import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import type { SortRow } from "../../../core/sort.ts";
import type {
  MergeRun,
  MergeState,
} from "../../../core/sortPreservingMergeRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { MergeDiagram } from "./MergeDiagram.tsx";

const Rows = ({
  rows,
  partitions,
}: {
  rows: SortRow[];
  partitions: number;
}) => (
  <DataTable
    columns={["k", "v", "partition", "source batch"]}
    rows={rows.map(({ k, v, inputBatch }) => ({
      k,
      v,
      partition: `P${inputBatch % partitions}`,
      "source batch": `B${inputBatch + 1}`,
    }))}
  />
);

type View = { run: MergeRun; time: number };

const OutputRows = ({
  run,
  time,
  result = false,
}: View & { result?: boolean }) => {
  const batches = (result ? run.limitOutputs : run.outputs).filter(
    (b) => b.at <= time,
  );
  const state = lessonSnapshot(run, time);
  const ended = result ? state.status === "complete" : state.mergeEnded;
  return (
    <>
      <h2>
        {result ? "Result rows · GlobalLimitExec" : "Merged rows · output P0"}
      </h2>
      {run.limit && <p>{ended ? "End observed" : "End not observed"}</p>}
      {!batches.length && (
        <p>{ended ? "No rows returned." : "No batch returned yet."}</p>
      )}
      {batches.map((b, i) => (
        <section key={i}>
          <h3>
            {result ? "L" : "M"}
            {i + 1} · {b.rows.length} {b.rows.length === 1 ? "row" : "rows"}
          </h3>
          <Rows rows={b.rows} partitions={run.config.partitions} />
        </section>
      ))}
    </>
  );
};

export const MergeInspector = ({ run, time }: View) => {
  const state = lessonSnapshot(run, time);
  return (
    <>
      {run.limit && (
        <>
          <OutputRows run={run} time={time} result />
          <h3>Skipped by GlobalLimitExec · {state.skipped}</h3>
          <Rows
            rows={run.outputs.flatMap((b) => b.rows).slice(0, state.skipped)}
            partitions={run.config.partitions}
          />
          <OutputRows run={run} time={time} />
        </>
      )}
      <h2>Sorted inputs received</h2>
      {state.lanes.map((lane, p) => (
        <section key={p}>
          <h3>
            P{p} ·{" "}
            {lane.ended
              ? "End observed"
              : state.status === "complete"
                ? "Stopped · end unknown"
                : "End not observed"}
          </h3>
          {run.inputs[p]
            .filter((b) => b.at <= time)
            .map((b, i) => (
              <div key={i}>
                <p>Input batch {i + 1}</p>
                <Rows rows={b.rows} partitions={run.config.partitions} />
              </div>
            ))}
          {run.limit && (
            <>
              <h3>
                P{p} · Sort input ·{" "}
                {state.sourceEnded[p] ? "End observed" : "End not observed"}
              </h3>
              {run.sources[p]
                .filter((b) => b.at <= time)
                .map((b) => (
                  <Rows
                    key={b.at}
                    rows={b.rows}
                    partitions={run.config.partitions}
                  />
                ))}
            </>
          )}
        </section>
      ))}
      <h2>Building · not returned</h2>
      <Rows rows={state.building} partitions={run.config.partitions} />
      {!run.limit && <OutputRows run={run} time={time} />}
    </>
  );
};

function decision(run: MergeRun, state: MergeState) {
  const { pick, lanes, building, returned } = state;
  const {
    mergeFetch: fetch,
    limit,
    config: { rowsPerBatch },
  } = run;
  if (limit) {
    if (state.status === "complete")
      return `GlobalLimit skipped ${state.skipped} and returned ${state.delivered}. ${state.mergeEnded ? "The merge ended." : "No merge end was observed."}`;
    if (returned > state.skipped + state.delivered)
      return `Merge returned ${returned} so far. GlobalLimit skips the first ${limit.skip}; the next result batch has not returned yet.`;
    if (state.delivered === limit.fetch)
      return "GlobalLimit reached its fetch. It needs no more rows from the merge.";
    if (state.mergeEnded)
      return "The merge ended. No more rows to skip or return.";
    if (!state.sourceEnded.every(Boolean))
      return "Each local sort needs its own input end before it can return a batch.";
  }
  const winner = building.at(-1);
  const taken =
    pick && winner
      ? `${pick.tie ? "Tie · " : ""}Took ${winner.k ?? "NULL"} (${winner.v}) from P${pick.partition}. `
      : "";
  if (returned === fetch)
    return "Fetch reached. The merge needs no more rows; some inputs may not have ended.";
  if (state.status === "complete")
    return "All inputs ended. The globally ordered stream is complete.";
  if (returned + building.length === fetch)
    return taken + "Fetch reached. Return the remaining rows.";
  if (building.length === rowsPerBatch)
    return taken + "Batch full, ready to return.";
  const waiting = lanes.flatMap((l, p) =>
    !l.ended && !l.rows.length ? [`P${p}`] : [],
  );
  if (waiting.length)
    return taken + `Need a head or end from ${waiting.join(", ")}.`;
  const heads = lanes.flatMap((l) =>
    l.rows.length ? [l.rows[0].k ?? "NULL"] : [],
  );
  if (!heads.length)
    return building.length
      ? "All inputs ended. Return the remaining rows."
      : "All inputs ended.";
  if (heads.length === 1) return taken + "Only one partition still has rows.";
  return taken + `Compare heads: ${heads.join(", ")}.`;
}

export const MergeScene = ({
  run,
  time,
  state,
  inspect,
}: View & { state: MergeState; inspect: (content: ReactNode) => void }) => {
  const { partitions, fetch, direction } = run.config;
  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="merge-lesson"
      data-partitions={partitions}
    >
      <div className="run-title">
        <div>
          <h2>{run.limit ? "Sort → Merge → GlobalLimit" : "Ordered merge"}</h2>
          <span className="run-subtitle">
            {direction === "asc" ? "k ASC NULLS LAST" : "k DESC NULLS FIRST"} ·{" "}
            {run.limit && `Skip ${run.limit.skip} · `}
            {fetch ? `Fetch ${fetch}` : "All rows"}
          </span>
        </div>
        {run.limit && (
          <button
            className="text-button"
            onClick={() => inspect(<OutputRows run={run} time={time} result />)}
          >
            Result rows <span aria-hidden="true">↗</span>
          </button>
        )}
        <button
          className="text-button"
          onClick={() => inspect(<OutputRows run={run} time={time} />)}
        >
          Merged rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <p
        className="merge-decision"
        data-testid="merge-decision"
        aria-live="polite"
      >
        {decision(run, state)}
      </p>
      <MergeDiagram
        run={run}
        state={state}
        time={time}
        inspect={(title, rows) =>
          inspect(
            <>
              <h2>{title}</h2>
              <Rows rows={rows} partitions={partitions} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong>{state.lanes.reduce((n, l) => n + l.received, 0)}</strong>
          <span>{run.limit ? "rows from Sort" : "rows received"}</span>
        </div>
        {!run.limit && (
          <div>
            <strong>{state.building.length}</strong>
            <span>rows in progress</span>
          </div>
        )}
        <div>
          <strong data-testid="merge-row-count">{state.returned}</strong>
          <span>{run.limit ? "rows from Merge" : "rows returned"}</span>
        </div>
        {run.limit && (
          <div>
            <strong data-testid="limit-row-count">{state.delivered}</strong>
            <span>rows from GlobalLimit</span>
          </div>
        )}
      </div>
      <p className="sort-context">
        {run.limit
          ? "Source batches below Sort are previews. Crossed-out keys were skipped by GlobalLimit."
          : `Inputs from ${fetch ? "SortExec (TopK)" : "SortExec"}.`}{" "}
        From shows the input partition and original source batch. The dashed
        batch has not been returned.
      </p>
    </article>
  );
};
