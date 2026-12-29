import type { ReactNode } from "react";
import {
  BRANCH_LABELS,
  type InterleaveBatch,
  type InterleaveRun,
  type InterleaveState,
} from "../../../core/interleaveRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { InterleaveDiagram } from "./InterleaveDiagram.tsx";

type View = { run: InterleaveRun; time: number };

const Rows = ({ batch }: { batch: InterleaveBatch }) => (
  <DataTable
    columns={["k", "total", "from"]}
    rows={batch.rows.map((row) => ({
      ...row,
      from: `${BRANCH_LABELS[batch.branch]} P${batch.sourcePartition} · B${batch.number}`,
    }))}
  />
);

const Returned = ({ run, time }: View) => {
  const any = run.outputs.some((lane) => lane.some((b) => b.at <= time));
  return (
    <>
      <h2>Returned rows by output partition</h2>
      {!any && <p>No batch has been returned yet.</p>}
      {run.outputs.map((lane, p) => {
        const emitted = lane.filter((b) => b.at <= time);
        if (!emitted.length) return null;
        return (
          <section key={p}>
            <h3>
              Output P{p} ({emitted.reduce((n, b) => n + b.rows.length, 0)}{" "}
              rows)
            </h3>
            {emitted.map((batch, i) => (
              <div key={batch.at}>
                <p>
                  Batch {i + 1} from {BRANCH_LABELS[batch.branch]} P
                  {batch.sourcePartition}
                </p>
                <Rows batch={batch} />
              </div>
            ))}
          </section>
        );
      })}
    </>
  );
};

export const InterleaveInspector = ({ run, time }: View) => {
  const state = lessonSnapshot(run, time);
  return (
    <>
      <h2>Inputs received</h2>
      {state.lanes.map((lane, p) => {
        const seen = run.inputs[p].filter((b) => b.at <= time);
        return (
          <section key={p}>
            <h3>
              Output P{p} · {lane.ended ? "Output ended" : "Output active"}
            </h3>
            {seen.length === 0 ? (
              <p>No input batches read yet.</p>
            ) : (
              seen.map((batch) => <Rows key={batch.at} batch={batch} />)
            )}
          </section>
        );
      })}
      <Returned run={run} time={time} />
    </>
  );
};

function explain(state: InterleaveState, run: InterleaveRun, time: number) {
  const isInterleave = run.config.mode === "interleave";
  if (state.status === "complete") {
    return isInterleave
      ? `All ${run.outputPartitions} output partitions finished. Every key stayed in its original hash partition across all ${run.config.inputs} input plans.`
      : `All ${run.outputPartitions} UnionExec output partitions finished. Each key now appears in ${run.config.inputs} separate output partitions, so hash partitioning was lost.`;
  }
  const latest = run.events.filter((e) => e.at <= time).at(-1);
  if (!latest) {
    return isInterleave
      ? `Each of the ${run.config.inputs} input plans is hash-partitioned into ${run.config.partitions} partitions on k. Step forward to see InterleaveExec combine matching partitions into ${run.outputPartitions} output streams.`
      : `UnionExec concatenates the ${run.config.inputs} input plans into ${run.outputPartitions} separate output partitions without interleaving matching hash partitions.`;
  }
  const lane = state.lanes[latest.partition];
  if (latest.kind.startsWith("input from ")) {
    const branch = latest.kind.slice("input from ".length);
    return `Output P${latest.partition} received a batch from input ${branch}. It forwards the batch intact without sorting or re-batching.`;
  }
  if (latest.kind.startsWith("output from ")) {
    const branch = latest.kind.slice("output from ".length);
    return isInterleave
      ? `Output P${latest.partition} returned a batch from input ${branch}. Keys observed in P${latest.partition}: ${lane.keys.join(", ")}.`
      : `UnionExec output P${latest.partition} returned a batch from input ${branch}. Each input branch keeps its own output lane.`;
  }
  if (latest.kind.endsWith(" end") && latest.kind.startsWith("input ")) {
    const branch = latest.kind.slice("input ".length, -4);
    return `Input ${branch} ended in P${latest.partition}. Remaining active branches in P${latest.partition} continue supplying batches.`;
  }
  if (latest.kind === "output end") {
    return `All contributing inputs for P${latest.partition} ended, so output P${latest.partition} closed.`;
  }
  return "Step through the recorded stream polls.";
}

export const InterleaveScene = ({
  run,
  time,
  inspect,
}: View & { inspect: (content: ReactNode) => void }) => {
  const state = lessonSnapshot(run, time);
  const { partitions, inputs, mode } = run.config;
  const totalReturned = state.lanes.reduce(
    (sum, lane) => sum + lane.returned,
    0,
  );
  const totalBatches = run.outputs.reduce(
    (sum, lane) => sum + lane.filter((b) => b.at <= time).length,
    0,
  );

  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="interleave-lesson"
      data-mode={mode}
      data-partitions={run.outputPartitions}
    >
      <div className="run-title">
        <div>
          <h2>
            {inputs} × {partitions} hash partitions → {run.outputPartitions}{" "}
            output partitions
          </h2>
          <span className="run-subtitle">
            {mode === "interleave"
              ? `InterleaveExec · preserves Hash([k], ${partitions})`
              : `UnionExec · UnknownPartitioning(${run.outputPartitions})`}
          </span>
        </div>
        <button
          className="text-button"
          onClick={() => inspect(<Returned run={run} time={time} />)}
        >
          Returned rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <p
        className="merge-decision"
        aria-live="polite"
        data-testid="interleave-decision"
      >
        {explain(state, run, time)}
      </p>
      <InterleaveDiagram
        run={run}
        state={state}
        time={time}
        inspect={(title, batch) =>
          inspect(
            <>
              <h2>{title}</h2>
              <Rows batch={batch} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong data-testid="interleave-output-partitions">
            {run.outputPartitions}
          </strong>
          <span>output partitions</span>
        </div>
        <div>
          <strong>{totalBatches}</strong>
          <span>batches returned</span>
        </div>
        <div>
          <strong data-testid="interleave-row-count">{totalReturned}</strong>
          <span>rows returned</span>
        </div>
      </div>
      <p className="sort-context">
        Color and From label identify the input branch (A, B, or C) and batch
        number. Inputs below the box preview recorded batches for each lane.
      </p>
    </article>
  );
};
