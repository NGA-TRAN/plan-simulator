import { aggregateSnapshot } from "../../../core/aggregate.ts";
import type {
  AggregateConfig,
  AggregateRow,
  AggregateRun,
} from "../../../core/aggregate.ts";
import { AggregateDiagram } from "./AggregateDiagram.tsx";
import {
  aggregateOrderName,
  aggregateRowLabel,
} from "./aggregatePresentation.ts";

/**
 * `finished` follows the whole lesson, including output batch flights,
 * rather than this run's final simulation event.
 */
export const AggregateRunCard = ({
  run,
  time,
  finished,
  totalRows,
  onInspect,
}: {
  run: AggregateRun;
  time: number;
  finished: boolean;
  totalRows: number;
  onInspect: (rows: AggregateRow[]) => void;
}) => {
  const state = aggregateSnapshot(run, time);
  const outputs = state.outputs.flat();

  return (
    <article
      className={`run-card ${finished ? "complete" : ""}`}
      data-testid={`aggregate-${run.order}`}
    >
      <AggregateRunHeader run={run} />
      <div className="aggregate-flow">
        <AggregateDiagram run={run} time={time} onSelect={onInspect} />
      </div>
      <AggregateRunStats
        consumed={state.consumed}
        totalRows={totalRows}
        activeGroups={state.groups.flat().length}
        emitted={outputs.length}
        mode={run.config.mode}
      />
      <AggregateRunResults outputs={outputs} mode={run.config.mode} />
    </article>
  );
};

const AggregateRunHeader = ({ run }: { run: AggregateRun }) => {
  const isStreaming = run.order !== "unordered";
  const streamingLabel = isStreaming
    ? "(pipeline streaming)"
    : "(non-pipeline streaming)";
  const streamingDescription = isStreaming
    ? "Completed groups can produce final values while input continues."
    : "Final values wait until this partition's input ends.";
  const subtitle = {
    unordered: run.config.pressure
      ? "Flush states; continue grouping"
      : "Keep groups until input ends",
    sorted: "Light → dark · finish at key changes",
    clustered: "Rows with the same key stay together, in any key order.",
  }[run.order];

  return (
    <div className="run-title">
      <div>
        <h2 className="aggregate-heading">
          <span>{aggregateOrderName(run.order)}</span>{" "}
          <span
            className="aggregate-streaming-label"
            data-streaming={isStreaming}
            title={streamingDescription}
          >
            {streamingLabel}
          </span>
        </h2>
        <span className="run-subtitle">{subtitle}</span>
      </div>
    </div>
  );
};

const AggregateRunStats = ({
  consumed,
  totalRows,
  activeGroups,
  emitted,
  mode,
}: {
  consumed: number;
  totalRows: number;
  activeGroups: number;
  emitted: number;
  mode: AggregateConfig["mode"];
}) => {
  const inputLabel = mode === "final" ? "states in" : "rows in";
  const outputLabel = mode === "partial" ? "states out" : "results out";

  return (
    <div className="run-stats">
      <div>
        <strong data-testid="rows-consumed">
          {consumed}
          <small>/{totalRows}</small>
        </strong>
        <span>{inputLabel}</span>
      </div>
      <div>
        <strong data-testid="active-groups">{activeGroups}</strong>
        <span>active groups</span>
      </div>
      <div>
        <strong data-testid="rows-emitted">{emitted}</strong>
        <span>{outputLabel}</span>
      </div>
    </div>
  );
};

const AggregateRunResults = ({
  outputs,
  mode,
}: {
  outputs: AggregateRow[];
  mode: AggregateConfig["mode"];
}) => {
  const heading = mode === "partial" ? "Emitted states" : "Emitted results";
  const text = outputs.length
    ? outputs.map(aggregateRowLabel).join("  /  ")
    : "Waiting for a group to finish…";

  return (
    <div className="aggregate-results" data-testid="aggregate-results">
      <span>{heading}</span>
      <p>{text}</p>
    </div>
  );
};
