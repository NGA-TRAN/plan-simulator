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
  aggregateView,
  RIDE_KEY,
} from "./aggregatePresentation.ts";

/**
 * `finished` follows the whole lesson, including output batch flights,
 * rather than this run's final simulation event.
 */
export const AggregateRunCard = ({
  run,
  stations,
  time,
  finished,
  totalRows,
  onInspect,
}: {
  run: AggregateRun;
  stations: boolean;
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
      data-testid={`aggregate-${aggregateView(run)}`}
    >
      <AggregateRunHeader
        run={run}
        stations={stations}
        rowsAtFirstOutput={state.rowsAtFirstOutput}
      />
      <div className="aggregate-flow">
        <AggregateDiagram
          run={run}
          stations={stations}
          time={time}
          onSelect={onInspect}
        />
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

const AggregateRunHeader = ({
  run,
  stations,
  rowsAtFirstOutput,
}: {
  run: AggregateRun;
  stations: boolean;
  rowsAtFirstOutput?: number;
}) => {
  const isStreaming = run.order !== "unordered";
  const streamingLabel = isStreaming
    ? "(pipeline streaming)"
    : "(non-pipeline streaming)";
  const streamingDescription = isStreaming
    ? "Completed groups can produce final values while input continues."
    : "Final values wait until this partition's input ends.";
  const key = stations ? RIDE_KEY : "key";
  const [rule, subtitle] = {
    unordered: [
      "No ordering guarantee",
      stations
        ? "A pair can recur anywhere. Keep all counts until input ends."
        : "Keys can recur anywhere. Keep all groups until input ends.",
    ],
    sorted: [
      `Sorted by ${key}`,
      stations
        ? "Pairs are ascending by station, then time. A new pair closes the last one."
        : "Keys are ascending, light to dark. A new key closes the last one.",
    ],
    clustered: [
      `Clustered by ${key}`,
      stations
        ? "Equal pairs stay together, in any order. A new pair closes the last one."
        : "Equal keys stay together, in any order. A new key closes the last one.",
    ],
    "partially-clustered": [
      "Clustered by stationID only",
      "Times can recur within a station. A new station closes all counts for the previous one.",
    ],
  }[aggregateView(run)];

  return (
    <div className="run-title">
      <div>
        <h2 className="aggregate-heading">{aggregateOrderName(run)}</h2>
        <div className="aggregate-order-rule">{rule}</div>
        <span className="run-subtitle">{subtitle}</span>
        <span
          className="aggregate-streaming-label"
          data-streaming={isStreaming}
          title={streamingDescription}
        >
          {streamingLabel}
        </span>
        <div className="aggregate-first-output">
          First output:{" "}
          {rowsAtFirstOutput === undefined
            ? "waiting"
            : `after ${rowsAtFirstOutput} ${rowsAtFirstOutput === 1 ? "row" : "rows"}`}
        </div>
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
