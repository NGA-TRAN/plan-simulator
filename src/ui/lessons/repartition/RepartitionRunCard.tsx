import { repartitionSnapshot } from "../../../core/repartition.ts";
import type {
  RepartitionComparison,
  RepartitionMode,
  RepartitionRun,
  Row,
} from "../../../core/repartition.ts";
import { RepartitionDiagram } from "./RepartitionDiagram.tsx";
import { repartitionModeName } from "./repartitionPresentation.ts";
import type { BatchFlight } from "./repartitionPresentation.ts";

/**
 * `finished` follows the whole lesson, including output batch flights,
 * rather than this run's final simulation event.
 */
export const RepartitionRunCard = ({
  comparison,
  run,
  time,
  finished,
  flights,
  onInspect,
  onSelectRows,
}: {
  comparison: RepartitionComparison;
  run: RepartitionRun;
  time: number;
  finished: boolean;
  flights: BatchFlight[];
  onInspect: (output: number) => void;
  onSelectRows: (rows: Row[]) => void;
}) => {
  const state = repartitionSnapshot(run, time);
  const rows = state.outputs.reduce(
    (count, output) => count + output.rows.length,
    0,
  );
  const batches = state.outputs.reduce(
    (count, output) => count + output.batches,
    0,
  );
  return (
    <article
      className={`run-card ${finished ? "complete" : ""}`}
      data-testid={`repartition-${run.mode}`}
    >
      <RepartitionRunHeader mode={run.mode} />
      <RepartitionDiagram
        comparison={comparison}
        run={run}
        time={time}
        flights={flights}
        onInspect={onInspect}
        onSelectRows={onSelectRows}
      />
      <RepartitionRunStats
        consumed={state.consumed}
        totalBatches={comparison.totalBatches}
        rows={rows}
        totalRows={comparison.totalRows}
        batches={batches}
      />
      <RepartitionRunProgress
        mode={run.mode}
        rows={rows}
        totalRows={comparison.totalRows}
      />
    </article>
  );
};

const RepartitionRunHeader = ({ mode }: { mode: RepartitionMode }) => {
  const subtitle =
    mode === "hash"
      ? "Matching keys share an output"
      : "Whole batches take turns";

  return (
    <div className="run-title">
      <div>
        <h2>{repartitionModeName(mode)}</h2>
        <span className="run-subtitle">{subtitle}</span>
      </div>
    </div>
  );
};

const RepartitionRunStats = ({
  consumed,
  totalBatches,
  rows,
  totalRows,
  batches,
}: {
  consumed: number;
  totalBatches: number;
  rows: number;
  totalRows: number;
  batches: number;
}) => (
  <div className="run-stats">
    <div>
      <strong data-testid="inputs-consumed">
        {consumed}
        <small>/{totalBatches}</small>
      </strong>
      <span>batches in</span>
    </div>
    <div>
      <strong data-testid="rows-emitted">
        {rows}
        <small>/{totalRows}</small>
      </strong>
      <span>rows out</span>
    </div>
    <div>
      <strong data-testid="batches-emitted">{batches}</strong>
      <span>batches out</span>
    </div>
  </div>
);

const RepartitionRunProgress = ({
  mode,
  rows,
  totalRows,
}: {
  mode: RepartitionMode;
  rows: number;
  totalRows: number;
}) => {
  const progress = (rows / totalRows) * 100;

  return (
    <div
      className="progress-track"
      role="progressbar"
      aria-label={`${mode} row progress`}
      aria-valuenow={Math.round(progress)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div style={{ width: `${progress}%` }} />
    </div>
  );
};
