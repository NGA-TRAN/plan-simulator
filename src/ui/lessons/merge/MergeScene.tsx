import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import type { SortRow } from "../../../core/sort.ts";
import type {
  MergeRun,
  MergeState,
} from "../../../core/sortPreservingMergeRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { MergeDiagram } from "./MergeDiagram.tsx";
import { mergeActivity } from "./mergeActivity.ts";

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
  const { builder, decision, stopped, pending, emitted } = mergeActivity(
    run,
    state,
    time,
  );
  return (
    <>
      <p>{decision}</p>
      {state.building.length > 0 && (
        <>
          <h2>{builder} · not returned</h2>
          <Rows rows={state.building} partitions={run.config.partitions} />
        </>
      )}
      {run.limit && (
        <>
          {pending > 0 && (
            <>
              <h2>GlobalLimit ready · not returned</h2>
              <Rows
                rows={emitted.flatMap((b) => b.rows).slice(-pending)}
                partitions={run.config.partitions}
              />
            </>
          )}
          <OutputRows run={run} time={time} result />
          <h3>Skipped by GlobalLimitExec · {state.skipped}</h3>
          <Rows
            rows={emitted.flatMap((b) => b.rows).slice(0, state.skipped)}
            partitions={run.config.partitions}
          />
        </>
      )}
      <OutputRows run={run} time={time} />
      <h2>Sorted inputs received</h2>
      {state.lanes.map((lane, p) => (
        <section key={p}>
          <h3>
            P{p} ·{" "}
            {lane.ended
              ? "End observed"
              : stopped
                ? "Stopped · end unknown"
                : "End not observed"}
          </h3>
          {stopped && lane.rows.length > 0 && (
            <>
              <p>Left in the cursor · not selected</p>
              <Rows rows={lane.rows} partitions={run.config.partitions} />
            </>
          )}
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
    </>
  );
};

export const MergeScene = ({
  run,
  time,
  state,
  inspect,
}: View & { state: MergeState; inspect: (content: ReactNode) => void }) => {
  const { partitions, fetch, direction } = run.config;
  const activity = mergeActivity(run, state, time);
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
        {activity.decision}
      </p>
      <MergeDiagram
        run={run}
        state={state}
        activity={activity}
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
            <span>{activity.ready ? "rows ready" : "rows in progress"}</span>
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
          ? "Crossed-out keys are skipped by GlobalLimit."
          : `Inputs from ${fetch ? "SortExec (TopK)" : "SortExec"}.`}{" "}
        From = input partition and source batch.
      </p>
    </article>
  );
};
