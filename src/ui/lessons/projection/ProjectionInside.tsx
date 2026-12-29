import { useState } from "react";
import type {
  ProjectedBatch,
  ProjectionExpression,
  ProjectionRow,
} from "../../../core/projection.ts";
import { DataTable, SelectSetting } from "../../common/OperatorFrame.tsx";
import {
  projectionColumnLabel as label,
  projectionExpressionInputs as inputsFor,
  projectionValueLabel as valueLabel,
} from "./projectionDisplay.ts";

export type ProjectionBatchInspection = {
  batch: ProjectedBatch;
  inputs: ProjectionRow[];
  partition: number;
  at: number;
};

/** Explanation steps read model results; they do not schedule execution work. */
export const ProjectionInside = ({
  batches,
  expressions,
  inputColumns,
  preview,
}: {
  batches: ProjectionBatchInspection[];
  expressions: readonly ProjectionExpression[];
  inputColumns: string[];
  preview: boolean;
}) => {
  const [batchId, setBatchId] = useState(
    preview ? batches[0]?.batch.id : batches.at(-1)?.batch.id,
  );
  const [step, setStep] = useState(0);
  const selected = batches.find((item) => item.batch.id === batchId);
  if (!selected) return <p>No batch is available to inspect.</p>;
  const { batch, partition, at } = selected;
  const source: readonly Record<string, unknown>[] = selected.inputs;
  const expression = step < expressions.length ? expressions[step] : undefined;
  const dependencies = expression ? inputsFor(expression) : [];
  const assembled = step === expressions.length;
  const stepLabel = expression
    ? `${expression.kind === "column" ? "Reuse" : "Compute"} ${label(expression.output)}`
    : "Assemble output batch";
  return (
    <div className="projection-inside" data-testid="projection-inside">
      <h2>Inside ProjectionExec</h2>
      <p className="projection-inside-caption">
        Column arrays → expressions → one output batch
      </p>
      <p className="projection-inside-note">
        Explanation only · these steps belong to one poll and add no simulation
        time.
      </p>
      {preview && (
        <p className="projection-inside-preview">
          First-batch preview: this example has not been returned yet. Playback
          and row counters stay at their current position.
        </p>
      )}
      <SelectSetting
        label="Batch to inspect"
        value={batchId ?? ""}
        options={batches.map((item) => ({
          value: item.batch.id,
          label: `${item.batch.id} · ${item.batch.rows.length} rows`,
        }))}
        onChange={(next) => {
          setBatchId(next);
          setStep(0);
        }}
      />
      <p className="projection-inside-caption">
        Partition {partition} · {batch.rows.length} rows ·{" "}
        {preview ? "Example poll" : "Returned"} at {at.toFixed(1)}u
      </p>
      <ol className="projection-inside-steps" aria-label="Explanation steps">
        {expressions.map((item, index) => (
          <li key={item.output}>
            <button
              type="button"
              aria-current={step === index ? "step" : undefined}
              aria-label={`Explain ${label(item.output)}`}
              onClick={() => setStep(index)}
            >
              <span>{index + 1}</span>
              {item.kind === "column" ? "Reuse" : "Compute"}{" "}
              {label(item.output)}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            aria-current={assembled ? "step" : undefined}
            aria-label="Explain batch assembly"
            onClick={() => setStep(expressions.length)}
          >
            <span>{expressions.length + 1}</span>Assemble batch
          </button>
        </li>
      </ol>
      <div className="projection-inside-body">
        <section aria-label="Input batch columns">
          <h3>Original input batch · Arrow columns</h3>
          <div
            className="projection-array-grid"
            style={{
              gridTemplateColumns: `repeat(${inputColumns.length}, minmax(0, 1fr))`,
            }}
          >
            {inputColumns.map((column) => (
              <div
                key={column}
                className="projection-array"
                data-input-column={column}
                data-active={dependencies.some((input) => input === column)}
              >
                <h4>{column}</h4>
                <ol aria-label={`Input ${column} values`}>
                  {source.map((row, index) => (
                    <li key={batch.rows[index].id}>
                      {valueLabel(row[column])}
                    </li>
                  ))}
                </ol>
                <span className="projection-array-source">Input array</span>
              </div>
            ))}
          </div>
        </section>
        <div className="projection-inside-arrow" aria-hidden="true">
          →
        </div>
        <section
          className="projection-expression-detail"
          aria-label="Current expression"
        >
          <p role="status">
            Step {step + 1} of {expressions.length + 1} · {stepLabel}
          </p>
          {expression ? (
            <>
              <strong>
                {dependencies.join(", ")} <span aria-hidden="true">→</span>{" "}
                {label(expression.output)}
              </strong>
              <span
                className="projection-operation-badge"
                data-kind={expression.kind === "column" ? "reused" : "computed"}
              >
                {expression.kind === "column" ? "Reused" : "Computed"}
              </span>
              <p>
                {expression.kind === "column"
                  ? `DataFusion shares the original ${expression.input} Arrow array. Its values are not copied row by row.`
                  : expression.kind === "date-bin"
                    ? `Evaluate DATE_BIN on the timestamp array with width ${expression.width}s and origin ${expression.origin}s. NULL stays NULL.`
                    : "Evaluate the arithmetic expression across the input arrays. Both operands come from the original input batch."}
              </p>
            </>
          ) : (
            <>
              <strong>{expressions.length} output arrays → one batch</strong>
              <p>
                Attach the prepared output schema and return all{" "}
                {batch.rows.length} rows together, in the same poll.
              </p>
            </>
          )}
        </section>
        <div className="projection-inside-arrow" aria-hidden="true">
          →
        </div>
        <section aria-label="Output arrays">
          <h3>Arrays collected for the output batch</h3>
          <div
            className="projection-array-grid"
            style={{
              gridTemplateColumns: `repeat(${expressions.length}, minmax(0, 1fr))`,
            }}
          >
            {expressions.map((item, index) => (
              <div
                key={item.output}
                className="projection-array"
                data-output-column={item.output}
                data-active={assembled || step === index}
                data-pending={index > step}
              >
                <h4>{label(item.output)}</h4>
                {index <= step ? (
                  <>
                    <ol aria-label={`Output ${label(item.output)} values`}>
                      {batch.rows.map((row) => (
                        <li key={row.id}>
                          {valueLabel(row.cells[item.output])}
                        </li>
                      ))}
                    </ol>
                    <span
                      className="projection-operation-badge"
                      data-kind={item.kind === "column" ? "reused" : "computed"}
                    >
                      {item.kind === "column" ? "Reused" : "Computed"}
                    </span>
                  </>
                ) : (
                  <p className="projection-array-pending">Next expression</p>
                )}
              </div>
            ))}
          </div>
          <p className="projection-inside-caption">
            Array positions retain the input row order. All expressions finish
            before the output batch is returned.
          </p>
        </section>
      </div>
      {assembled && (
        <section
          className="projection-assembled"
          aria-label="Assembled output batch"
        >
          <h3>Output batch · {batch.rows.length} rows</h3>
          <DataTable
            columns={batch.columns}
            rows={batch.rows.map((row) => row.cells)}
          />
        </section>
      )}
      <div className="projection-inside-controls">
        <button
          className="button secondary"
          disabled={step === 0}
          aria-label="Previous explanation step"
          onClick={() => setStep(step - 1)}
        >
          Previous
        </button>
        <button
          className="button primary"
          disabled={assembled}
          aria-label="Next explanation step"
          onClick={() => setStep(step + 1)}
        >
          Next step
        </button>
      </div>
    </div>
  );
};
