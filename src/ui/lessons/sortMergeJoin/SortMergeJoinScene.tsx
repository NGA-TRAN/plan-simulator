import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import type {
  SortMergeInputBatch,
  SortMergeJoinRun,
  SortMergeOutputBatch,
} from "../../../core/sortMergeJoinRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { SortMergeJoinDiagram } from "./SortMergeJoinDiagram.tsx";

const fmtKey = (k: number | null) => (k === null ? "NULL" : String(k));

const InputRowsTable = ({ batch }: { batch: SortMergeInputBatch }) => {
  const keyCol = batch.side === "left" ? "lk" : "rk";
  const valCol = batch.side === "left" ? "lv" : "rv";
  const hasVal = batch.rows.some((r) => r.v !== null);
  return (
    <DataTable
      columns={hasVal ? [keyCol, valCol] : [keyCol]}
      rows={batch.rows.map((r) =>
        hasVal
          ? { [keyCol]: fmtKey(r.k), [valCol]: r.v ?? "NULL" }
          : { [keyCol]: fmtKey(r.k) },
      )}
    />
  );
};

const OutputRowsTable = ({
  batch,
  semiOrAnti,
}: {
  batch: SortMergeOutputBatch;
  semiOrAnti: boolean;
}) => (
  <DataTable
    columns={semiOrAnti ? ["lk", "lv"] : ["lk", "lv", "rk", "rv"]}
    rows={batch.rows.map((r) =>
      semiOrAnti
        ? { lk: fmtKey(r.lk), lv: r.lv ?? "NULL" }
        : {
            lk: fmtKey(r.lk),
            lv: r.lv ?? "NULL",
            rk: fmtKey(r.rk),
            rv: r.rv ?? "NULL",
          },
    )}
  />
);

type View = { run: SortMergeJoinRun; time: number };

const ReturnedRows = ({ run, time }: View) => (
  <>
    <h2>Returned rows</h2>
    {run.outputs.map((batches, p) => {
      const emitted = batches.filter((b) => b.at <= time);
      const count = emitted.reduce((n, b) => n + b.rows.length, 0);
      return (
        <section key={p}>
          <h3>
            P{p} · {count} {count === 1 ? "row" : "rows"}
          </h3>
          {emitted.length === 0 ? (
            <p>No output batch returned on this partition yet.</p>
          ) : (
            emitted.map((b) => (
              <div key={b.number}>
                <p>Output batch B{b.number}</p>
                <OutputRowsTable batch={b} semiOrAnti={run.semiOrAnti} />
              </div>
            ))
          )}
        </section>
      );
    })}
  </>
);

export const SortMergeJoinInspector = ({ run, time }: View) => {
  const state = lessonSnapshot(run, time);
  const recent = run.events.filter((e) => e.at <= time).slice(-10);
  return (
    <>
      <h2>Partition state</h2>
      {state.lanes.map((lane, p) => (
        <section key={p}>
          <h3>
            P{p} · {lane.ended ? "Complete" : "In progress"}
          </h3>
          <p>{lane.comparisonNote}</p>
          <p>
            {lane.bufferedGroup.length
              ? `Buffered key group (k=${fmtKey(lane.bufferedKey)}): ${lane.bufferedGroup.map((r) => r.v ?? fmtKey(r.k)).join(", ")}`
              : "Key buffer is empty."}
          </p>
          <DataTable
            columns={["side", "rows read", "stream status"]}
            rows={[
              {
                side: "Left (l)",
                "rows read": lane.leftReceived.length,
                "stream status": lane.leftEnded ? "Ended" : "Open",
              },
              {
                side: "Right (r)",
                "rows read": lane.rightReceived.length,
                "stream status": lane.rightEnded ? "Ended" : "Open",
              },
            ]}
          />
        </section>
      ))}
      <ReturnedRows run={run} time={time} />
      <h2>Recent events</h2>
      {recent.length === 0 ? (
        <p>At time 0. Step forward or play to observe recorded batches.</p>
      ) : (
        <DataTable
          columns={["time", "partition", "event", "rows"]}
          rows={recent.map((e) => ({
            time: e.at.toFixed(1),
            partition: `P${e.partition}`,
            event: e.kind,
            rows: e.ids.join(", ") || "—",
          }))}
        />
      )}
    </>
  );
};

export const SortMergeJoinScene = ({
  run,
  time,
  inspect,
}: View & { inspect: (content: ReactNode) => void }) => {
  const state = lessonSnapshot(run, time);
  const readCount = state.lanes.reduce(
    (n, l) => n + l.leftReceived.length + l.rightReceived.length,
    0,
  );
  const bufferedCount = state.lanes.reduce(
    (n, l) => n + l.bufferedGroup.length,
    0,
  );
  const returnedCount = state.lanes.reduce((n, l) => n + l.returned, 0);
  const { joinType, nullsEqual, partitions } = run.config;

  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="sort-merge-join-lesson"
    >
      <div className="run-title">
        <div>
          <h2>
            {joinType} join across {partitions} co-partitioned streams
          </h2>
          <span className="run-subtitle">
            {nullsEqual
              ? "NULL keys match (IS NOT DISTINCT FROM)"
              : "NULL keys do not match (=)"}{" "}
            · {run.probeSide === "right" ? "Right streamed" : "Left streamed"}
          </span>
        </div>
        <button
          className="text-button"
          onClick={() => inspect(<ReturnedRows run={run} time={time} />)}
        >
          Returned rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <p className="merge-decision" aria-live="polite">
        {state.decision}
      </p>
      <SortMergeJoinDiagram
        run={run}
        state={state}
        time={time}
        inspectInput={(title, batch) =>
          inspect(
            <>
              <h2>{title}</h2>
              <InputRowsTable batch={batch} />
            </>,
          )
        }
        inspectOutput={(title, batch) =>
          inspect(
            <>
              <h2>{title}</h2>
              <OutputRowsTable batch={batch} semiOrAnti={run.semiOrAnti} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong>{readCount}</strong>
          <span>sorted rows read</span>
        </div>
        <div>
          <strong>{bufferedCount}</strong>
          <span>rows in key buffer</span>
        </div>
        <div>
          <strong data-testid="smj-row-count">{returnedCount}</strong>
          <span>rows returned</span>
        </div>
      </div>
      <p className="sort-context">
        Each partition joins its own co-partitioned left and right streams in
        ASC NULLS FIRST order. Click any input or output batch to inspect its
        rows.
      </p>
    </article>
  );
};
