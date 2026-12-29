import type { ReactNode } from "react";
import type {
  ProjectionConfig,
  ProjectionState,
} from "../../../core/projection.ts";
import type { ProjectionRun } from "../../../core/projectionRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { ProjectionFlow } from "./ProjectionFlow.tsx";
import { ProjectionInside } from "./ProjectionInside.tsx";
import { projectionPanelId, projectionTabId } from "./ProjectionTabs.tsx";
import type { ProjectionExample } from "./ProjectionTabs.tsx";

export const projectionOutputColumns = (run: ProjectionRun) =>
  run.expressions.map((expression) => expression.output);

const outputLabel = (run: ProjectionRun) =>
  projectionOutputColumns(run)
    .map((c) => (c === "a * b" ? "a × b" : c))
    .join(", ");

/** Every row returned so far, for the inspector and the Projected rows button. */
export const ProjectedRows = ({
  run,
  state,
  isDateBin,
}: {
  run: ProjectionRun;
  state: ProjectionState;
  isDateBin: boolean;
}) => (
  <>
    <h2>Projected rows</h2>
    <p>
      {state.outputs.flat().reduce((n, batch) => n + batch.rows.length, 0)} rows
      returned so far · {outputLabel(run)}
    </p>
    {isDateBin && (
      <p>
        Timestamps and bin starts are seconds relative to 2024-01-01 00:00:00
        UTC.
      </p>
    )}
    {state.outputs.map((batches, p) => (
      <section key={p}>
        <h3>Partition {p}</h3>
        <DataTable
          columns={projectionOutputColumns(run)}
          rows={batches.flatMap((batch) => batch.rows.map((row) => row.cells))}
        />
      </section>
    ))}
  </>
);

/** Inspect inside: the batches returned so far, or the first batch as a
 * preview before any output exists.
 */
const insideView = (
  run: ProjectionRun,
  inputColumns: string[],
  time: number,
) => {
  const outputs = run.events.filter((event) => event.kind === "output");
  const returned = outputs.filter((event) => event.at <= time);
  const preview = returned.length === 0;
  const selected = preview
    ? outputs.filter((event) => event.at === outputs[0]?.at)
    : returned;
  return (
    <ProjectionInside
      key={`inside-${time}`}
      preview={preview}
      expressions={run.expressions}
      inputColumns={inputColumns}
      batches={selected.map((event) => ({
        batch: event.state.outputs[event.partition].at(-1)!,
        inputs: run.inputs[event.partition].filter((row) =>
          event.ids.includes(row.id),
        ),
        partition: event.partition,
        at: event.at,
      }))}
    />
  );
};

/** The projection at one moment: the flow, row counts and the inspect buttons. */
export const ProjectionScene = ({
  id,
  run,
  config,
  example,
  state,
  time,
  inspect,
}: {
  /** Shared with the tabs, which this panel is labeled by. */
  id: string;
  run: ProjectionRun;
  config: ProjectionConfig;
  example: ProjectionExample;
  state: ProjectionState;
  time: number;
  inspect: (content: ReactNode) => void;
}) => {
  const isDateBin = example.preset === "date-bin";
  const inputColumns = [...example.input];
  return (
    <article
      className="run-card projection-card"
      data-testid="projection-lesson"
      data-example={example.preset}
      data-partitions={config.partitions}
      id={projectionPanelId(id)}
      role="tabpanel"
      aria-labelledby={projectionTabId(id, example.preset)}
    >
      <div className="run-title">
        <h2>Streaming projection</h2>
        <div className="projection-card-actions">
          <button
            className="text-button"
            onClick={() => inspect(insideView(run, inputColumns, time))}
          >
            Inspect inside <span aria-hidden="true">↗</span>
          </button>
          <button
            className="text-button"
            onClick={() =>
              inspect(
                <ProjectedRows run={run} state={state} isDateBin={isDateBin} />,
              )
            }
          >
            Projected rows <span aria-hidden="true">↗</span>
          </button>
        </div>
      </div>
      <p className="projection-context">
        {isDateBin ? (
          <>
            Input: <strong>key, timestamp, value</strong>. Bin starts use{" "}
            {config.width}-second windows with origin {config.origin}s. Times
            are seconds relative to 2024-01-01 00:00:00 UTC.
          </>
        ) : (
          <>
            Two example input columns, <strong>a</strong> and <strong>b</strong>
            . A projection can work with many columns.
          </>
        )}{" "}
        Each incoming batch is projected and returned in the same poll; there is
        no internal batch queue. Column paths inside the box illustrate that
        poll; movement is a teaching animation.
      </p>
      <ProjectionFlow
        inputs={run.inputs}
        inputColumns={inputColumns}
        outputColumns={projectionOutputColumns(run)}
        example={example.preset}
        expressions={run.expressions}
        events={run.events}
        state={state}
        time={time}
        inspect={inspect}
      />
      {config.partitions > 1 && (
        <p className="projection-context">
          Each partition projects its own batches. Scroll sideways on narrow
          screens to see every partition.
        </p>
      )}
      <div className="run-stats">
        <div>
          <strong>{state.consumed.reduce((a, b) => a + b, 0)}</strong>
          <span>rows in</span>
        </div>
        <div>
          <strong data-testid="projection-row-count">
            {state.outputs.flat().reduce((n, b) => n + b.rows.length, 0)}
          </strong>
          <span>rows out</span>
        </div>
      </div>
      <p className="projection-context">
        {isDateBin
          ? "Projection retains key, value and the input row sequence."
          : "Input is sorted by a within each partition. Projection keeps that row order."}{" "}
        Inspect a batch for its input/output pair, or open Projected rows to see
        all returned rows.
      </p>
    </article>
  );
};
