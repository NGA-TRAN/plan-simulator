import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import type {
  UnionBatch,
  UnionRun,
  UnionState,
} from "../../../core/unionRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { UnionDiagram } from "./UnionDiagram.tsx";

type View = { run: UnionRun; time: number };

const Rows = ({ batch }: { batch: UnionBatch }) => (
  <DataTable
    columns={["id", "amount", "from"]}
    rows={batch.rows.map((row) => ({
      ...row,
      from: `${batch.inputName}·P${batch.inputPartition} · B${batch.number}`,
    }))}
  />
);

const Returned = ({ run, time }: View) => (
  <>
    <h2>Returned rows by output partition</h2>
    {run.lanes.map((info) => {
      const p = info.outputPartition;
      const batches = run.outputs[p].filter((b) => b.at <= time);
      const sourceTag = `${info.inputName}·P${info.inputPartition}`;
      return (
        <section key={p}>
          <h3>
            Output P{p} (from {sourceTag}) · {batches.length}{" "}
            {batches.length === 1 ? "batch" : "batches"}
          </h3>
          {!batches.length && <p>No batch returned yet.</p>}
          {batches.map((batch) => (
            <div key={batch.number}>
              <Rows batch={batch} />
            </div>
          ))}
        </section>
      );
    })}
  </>
);

export const UnionInspector = ({ run, time }: View) => {
  const state = lessonSnapshot(run, time);
  return (
    <>
      <h2>Partition mapping and inputs received</h2>
      {run.lanes.map((info) => {
        const p = info.outputPartition;
        const lane = state.lanes[p];
        const sourceTag = `${info.inputName}·P${info.inputPartition}`;
        const received = run.inputs[p].filter((b) => b.at <= time);
        return (
          <section key={p}>
            <h3>
              P{p} ← {sourceTag} ·{" "}
              {lane.inputEnded ? "Input end observed" : "Input end pending"}
            </h3>
            {!received.length && <p>No input batch read yet.</p>}
            {received.map((batch) => (
              <Rows key={batch.number} batch={batch} />
            ))}
          </section>
        );
      })}
      <Returned run={run} time={time} />
    </>
  );
};

function explain(state: UnionState, run: UnionRun, time: number) {
  const totalOutputs = run.lanes.length;
  const endedCount = state.lanes.filter((l) => l.ended).length;
  const forwarding = state.lanes
    .map((l, p) => (l.current ? p : -1))
    .filter((p) => p >= 0);

  if (state.status === "complete") {
    const emptyLanes = run.lanes.filter(
      (info) => state.lanes[info.outputPartition].received === 0,
    );
    const totalRows = state.lanes.reduce((sum, l) => sum + l.returned, 0);
    if (emptyLanes.length) {
      const labels = emptyLanes
        .map(
          (info) =>
            `P${info.outputPartition} (${info.inputName}·P${info.inputPartition})`,
        )
        .join(", ");
      return `All ${totalOutputs} output partitions completed with ${totalRows} rows total. ${labels} stayed empty after observing input end.`;
    }
    return `All ${totalOutputs} output partitions completed with ${totalRows} rows total. Each partition passed its assigned input batches through intact.`;
  }

  const lastEvent = run.events.filter((e) => e.at <= time).at(-1);
  if (!lastEvent) {
    const counts = run.inputPlans
      .map((plan) => `${plan.name} (${plan.partitions})`)
      .join(" + ");
    return `UnionExec concatenates ${counts} into ${totalOutputs} output partitions. Step forward to watch each partition forward batches independently.`;
  }

  if (forwarding.length) {
    const activeLabels = forwarding.map((p) => {
      const info = run.lanes[p];
      return `P${p} ← ${info.inputName}·P${info.inputPartition}`;
    });
    return `Forwarding intact batches through ${activeLabels.join(", ")} with no cross-partition merge or sorting.`;
  }

  if (endedCount > 0 && endedCount < totalOutputs) {
    const running = state.lanes
      .map((l, p) => (!l.ended ? `P${p}` : null))
      .filter((label): label is string => label !== null);
    const finishedVerb = endedCount === 1 ? "has" : "have";
    const readingClause =
      running.length === 1
        ? `${running[0]} continues reading its own input stream.`
        : `${running.join(", ")} continue reading their own input streams.`;
    return `${endedCount} of ${totalOutputs} output partitions ${finishedVerb} finished while ${readingClause}`;
  }

  return `Each output partition forwards batches directly from its single assigned input partition.`;
}

export const UnionScene = ({
  run,
  time,
  inspect,
}: View & { inspect: (content: ReactNode) => void }) => {
  const state = lessonSnapshot(run, time);
  const totalOutputs = run.lanes.length;
  const sumExpr = run.inputPlans.map((p) => p.partitions).join(" + ");
  const totalReceived = state.lanes.reduce((sum, l) => sum + l.received, 0);
  const totalReturned = state.lanes.reduce((sum, l) => sum + l.returned, 0);
  const totalBatches = run.outputs.reduce(
    (sum, batches) => sum + batches.filter((b) => b.at <= time).length,
    0,
  );

  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="union-lesson"
      data-partitions={totalOutputs}
    >
      <div className="run-title">
        <div>
          <h2>
            {sumExpr} = {totalOutputs} output partitions
          </h2>
          <span className="run-subtitle">
            {run.inputPlans.length} input plans · Direct partition pass-through
          </span>
        </div>
        <button
          className="text-button"
          onClick={() => inspect(<Returned run={run} time={time} />)}
        >
          Returned rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <p className="merge-decision" aria-live="polite">
        {explain(state, run, time)}
      </p>
      <UnionDiagram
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
          <strong>{totalReceived}</strong>
          <span>rows received</span>
        </div>
        <div>
          <strong>{totalBatches}</strong>
          <span>batches returned</span>
        </div>
        <div>
          <strong data-testid="union-row-count">{totalReturned}</strong>
          <span>rows returned</span>
        </div>
      </div>
      <p className="sort-context">
        From identifies the owning input plan, local partition, and batch
        number. Colors group lanes by input plan across both sides of UnionExec.
      </p>
    </article>
  );
};
