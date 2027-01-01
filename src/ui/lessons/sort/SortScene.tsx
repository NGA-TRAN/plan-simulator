import type { ReactNode } from "react";
import type { RecordedRow } from "../../../core/datafusionRecording.ts";
import type { PlanState } from "../../../core/recordingRun.ts";
import {
  sortBufferAt,
  type SortLessonRun,
} from "../../../core/sortRecording.ts";
import type { SortConfig } from "../../../core/sort.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { SortDiagram } from "./SortDiagram.tsx";

const DIRECTION_LABELS: Record<SortConfig["direction"], string> = {
  asc: "k ASC NULLS LAST",
  desc: "k DESC NULLS FIRST",
};

export const SortRowsTable = ({
  rows,
  lane,
}: {
  rows: RecordedRow[];
  lane: SortLessonRun["lanes"][number];
}) => (
  <DataTable
    columns={["k", "v", "input batch"]}
    rows={rows.map(({ k, v }) => ({
      k: k === null ? null : Number(k),
      v,
      "input batch": `B${lane.batchByValue.get(v!)}`,
    }))}
  />
);

/** Every row returned so far, for the inspector and the Sorted rows button. */
export const SortedRows = ({
  run,
  time,
}: {
  run: SortLessonRun;
  time: number;
}) => (
  <>
    <h2>Sorted rows</h2>
    {run.lanes.length > 1 && (
      <p>Each partition is sorted separately. No global merge is shown.</p>
    )}
    {run.lanes.map((lane, p) => {
      const rows = lane.output
        .filter((f) => f.at <= time)
        .flatMap((f) => f.rows);
      return (
        <section key={p}>
          <h3>
            P{p} · {rows.length}{" "}
            {run.fetch === null && `of ${lane.batchByValue.size} `}rows returned
            {run.fetch !== null &&
              ` · ${run.inputOrdered ? "Fetch" : "K ="} ${run.fetch}`}
          </h3>
          <SortRowsTable rows={rows} lane={lane} />
        </section>
      );
    })}
  </>
);

/** The sort at one moment: the flow with its chip area, and the counts. */
export const SortScene = ({
  run,
  config,
  state,
  time,
  inspect,
}: {
  run: SortLessonRun;
  config: SortConfig;
  state: PlanState;
  time: number;
  inspect: (content: ReactNode) => void;
}) => {
  const sortNode = run.root;
  const sortState = state.nodes[sortNode];
  const buffers = run.lanes.map((lane) => sortBufferAt(lane, time));
  const held = buffers.reduce((n, buffer) => n + buffer.held, 0);
  const topK = !run.inputOrdered && run.fetch !== null;
  const mode = run.inputOrdered
    ? run.fetch === null
      ? "Pass-through"
      : `Limit only · Fetch ${run.fetch}`
    : topK
      ? `TopK · K = ${run.fetch}`
      : "Full sort";
  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="sort-lesson"
      data-partitions={run.lanes.length}
      data-direction={config.direction}
    >
      <div className="run-title">
        <div>
          <h2>{mode}</h2>
          <span className="run-subtitle">
            {run.inputOrdered ? "Already sorted input" : "Unordered input"} ·{" "}
            {DIRECTION_LABELS[config.direction]}
          </span>
        </div>
        <div className="sort-card-actions">
          <button
            className="text-button"
            onClick={() => inspect(<SortedRows run={run} time={time} />)}
          >
            Sorted rows <span aria-hidden="true">↗</span>
          </button>
        </div>
      </div>
      <SortDiagram
        run={run}
        buffers={buffers}
        direction={DIRECTION_LABELS[config.direction]}
        time={time}
        inspectBatch={(label, rows, lane) =>
          inspect(
            <>
              <h2>{label}</h2>
              <SortRowsTable rows={rows} lane={lane} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong>
            {sortState.batchesIn} / {config.inputBatches}
          </strong>
          <span>batches in</span>
        </div>
        <div>
          <strong data-testid="sort-buffered-count">{held}</strong>
          <span>{topK ? "candidates held" : "rows held for sorting"}</span>
        </div>
        <div>
          <strong data-testid="sort-row-count">{sortState.rowsOut}</strong>
          <span>rows out</span>
        </div>
      </div>
      <p className="sort-context">
        {run.inputOrdered
          ? run.fetch === null
            ? "Batches keep their original boundaries. No sort buffer is needed."
            : `Each partition returns at most ${run.fetch} rows, slicing the last batch if needed. No TopK candidates are held.`
          : topK
            ? "Candidate decisions and cutoffs are inferred. A shared cutoff can leave a partition with fewer than K rows."
            : "Peak counts rows held for sorting, not bytes. Try Fetch → First 3 to compare TopK."}
        {run.lanes.length > 1 && " Global order needs a separate merge."}
      </p>
    </article>
  );
};
