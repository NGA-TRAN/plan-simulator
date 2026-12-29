import type { ReactNode } from "react";
import type {
  WindowAggRun,
  WindowAggState,
  WindowInputBatch,
  WindowOutputBatch,
} from "../../../core/windowAggRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { WindowAggDiagram } from "./WindowAggDiagram.tsx";

type View = { run: WindowAggRun; time: number };

const InputRows = ({ batch }: { batch: WindowInputBatch }) => (
  <DataTable
    columns={["id", "dept", "amount"]}
    rows={batch.rows.map((r) => ({
      id: r.id,
      dept: r.dept,
      amount: r.amount ?? "NULL",
    }))}
  />
);

const OutputRows = ({
  batch,
  columnLabel,
}: {
  batch: WindowOutputBatch;
  columnLabel: string;
}) => (
  <DataTable
    columns={["id", "dept", "amount", columnLabel]}
    rows={batch.rows.map((r) => ({
      id: r.id,
      dept: r.dept,
      amount: r.amount ?? "NULL",
      [columnLabel]: r.winValue ?? "NULL",
    }))}
  />
);

const Returned = ({ run, time }: View) => {
  const col = run.spec.columnLabel;
  return (
    <>
      <h2>Returned rows</h2>
      {run.outputs.map((batches, p) => {
        const emitted = batches.filter((b) => b.at <= time);
        return (
          <section key={p}>
            <h3>
              P{p} · {emitted.length}{" "}
              {emitted.length === 1 ? "batch" : "batches"}
            </h3>
            {!emitted.length && <p>No batch returned yet.</p>}
            {emitted.map((batch) => (
              <div key={batch.at}>
                <p>Output batch {batch.number}</p>
                <OutputRows batch={batch} columnLabel={col} />
              </div>
            ))}
          </section>
        );
      })}
    </>
  );
};

export const WindowAggInspector = ({ run, time }: View) => {
  const state = lessonSnapshot(run, time);
  return (
    <>
      <h2>Recorded SQL</h2>
      <p>
        <code>{run.sql}</code>
      </p>
      <h2>Inputs received</h2>
      {state.lanes.map((lane, p) => {
        const received = run.inputs[p].filter((b) => b.at <= time);
        return (
          <section key={p}>
            <h3>
              P{p} · {lane.inputEnded ? "Input ended" : "Input open"} ·{" "}
              {lane.buffered.length} buffered
            </h3>
            {!received.length && <p>No input batch received yet.</p>}
            {received.map((batch) => (
              <div key={batch.at}>
                <p>Input batch {batch.number}</p>
                <InputRows batch={batch} />
              </div>
            ))}
          </section>
        );
      })}
      <Returned run={run} time={time} />
    </>
  );
};

function explain(state: WindowAggState, run: WindowAggRun, time: number) {
  const isBlocking = run.operator === "WindowAggExec";
  const lastEvent = run.events.filter((e) => e.at <= time).at(-1);
  const totalBuffered = state.lanes.reduce(
    (sum, l) => sum + l.buffered.length,
    0,
  );
  const totalReturned = state.lanes.reduce((sum, l) => sum + l.returned, 0);
  const totalRead = state.lanes.reduce((sum, l) => sum + l.readRows, 0);

  if (state.status === "complete") {
    if (isBlocking) {
      return `Every partition drained its input, evaluated the full partition buffer, and returned one combined batch (${totalReturned} rows total).`;
    }
    return `BoundedWindowAggExec streamed ${totalReturned} rows across ${run.outputs.reduce((s, o) => s + o.length, 0)} output batches without holding the full partition until EOF.`;
  }

  if (!lastEvent) {
    if (isBlocking) {
      return "Step forward to see each input batch enter the partition buffer. WindowAggExec holds all rows until the input stream ends.";
    }
    return "Step forward to see BoundedWindowAggExec evaluate and emit rows as each input batch arrives.";
  }

  if (lastEvent.kind === "input") {
    if (isBlocking) {
      return `P${lastEvent.partition} buffered ${lastEvent.ids.length} more rows (${totalBuffered} buffered so far, 0 returned). Output waits for input EOF.`;
    }
    return `P${lastEvent.partition} received ${lastEvent.ids.length} rows (${totalRead} read). BoundedWindowAggExec can compute this batch immediately.`;
  }

  if (lastEvent.kind === "input end") {
    if (isBlocking) {
      return `P${lastEvent.partition} observed input EOF. WindowAggExec can now concatenate its buffered batches and compute the window values.`;
    }
    return `P${lastEvent.partition} observed input EOF and closes its output stream.`;
  }

  if (lastEvent.kind === "compute") {
    return `P${lastEvent.partition} evaluated ${run.spec.clause} across its concatenated partition buffer.`;
  }

  if (lastEvent.kind === "output") {
    if (isBlocking) {
      return `P${lastEvent.partition} emitted all ${lastEvent.ids.length} buffered rows in a single combined RecordBatch.`;
    }
    return `P${lastEvent.partition} emitted ${lastEvent.ids.length} rows immediately (${totalReturned} returned so far) before reading the remaining input.`;
  }

  return `P${lastEvent.partition} closed its output stream.`;
}

export const WindowAggScene = ({
  run,
  time,
  inspect,
}: View & { inspect: (content: ReactNode) => void }) => {
  const state = lessonSnapshot(run, time);
  const isBlocking = run.operator === "WindowAggExec";
  const totalBuffered = state.lanes.reduce(
    (sum, l) => sum + l.buffered.length,
    0,
  );
  const totalReturned = state.lanes.reduce((sum, l) => sum + l.returned, 0);
  const batchesReturned = run.outputs.reduce(
    (sum, batches) => sum + batches.filter((b) => b.at <= time).length,
    0,
  );

  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="window-agg-lesson"
      data-operator={run.operator}
      data-partitions={state.lanes.length}
    >
      <div className="run-title">
        <div>
          <h2 data-testid="window-operator-name">
            {isBlocking
              ? "WindowAggExec · Full-partition buffer"
              : "BoundedWindowAggExec · Streaming contrast"}
          </h2>
          <span className="run-subtitle">
            {run.spec.clause} · {state.lanes.length}{" "}
            {state.lanes.length === 1 ? "partition" : "partitions"}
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
      <WindowAggDiagram
        run={run}
        state={state}
        time={time}
        inspectInput={(title, batch) =>
          inspect(
            <>
              <h2>{title}</h2>
              <InputRows batch={batch} />
            </>,
          )
        }
        inspectOutput={(title, batch) =>
          inspect(
            <>
              <h2>{title}</h2>
              <OutputRows batch={batch} columnLabel={run.spec.columnLabel} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong data-testid="window-buffered-count">{totalBuffered}</strong>
          <span>rows in buffer</span>
        </div>
        <div>
          <strong data-testid="window-batch-count">{batchesReturned}</strong>
          <span>batches returned</span>
        </div>
        <div>
          <strong data-testid="window-row-count">{totalReturned}</strong>
          <span>rows returned</span>
        </div>
      </div>
      <p className="sort-context">
        Batches, row order, stream ends, and window values come directly from
        DataFusion {run.version}. Step spacing is illustrative and does not
        measure wall time or memory bytes.
      </p>
    </article>
  );
};
