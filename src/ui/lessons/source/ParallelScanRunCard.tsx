import type {
  Comparison,
  RunSnapshot,
  SourceRun,
} from "../../../core/source.ts";
import { ScanDiagram } from "./ScanDiagram.tsx";
import { ScanStats } from "./ScanStats.tsx";
import type { BatchFlight } from "./sourcePresentation.ts";

/**
 * Time and event count stay separate so inspection can stop between events
 * that share a timestamp.
 */
export const ParallelScanRunCard = ({
  comparison,
  run,
  state,
  time,
  eventCount,
  reducedMotion,
  batchHistory,
  onSelect,
}: {
  comparison: Comparison;
  run: SourceRun;
  state: RunSnapshot;
  time: number;
  eventCount: number;
  reducedMotion: boolean;
  batchHistory: BatchFlight[][];
  onSelect: (partition: number) => void;
}) => {
  const status = state.done
    ? "Complete"
    : `${state.completedFiles} / ${comparison.input.fileCount} files`;
  const progress = state.readBatches / comparison.totals.readBatches;

  return (
    <article
      className={`run-card ${state.done ? "complete" : ""}`}
      data-testid={`run-${run.target}`}
    >
      <ParallelScanRunHeader
        run={run}
        fileCount={comparison.input.fileCount}
        status={status}
        speedup={comparison.runs[0].duration / run.duration}
      />
      <ScanDiagram
        comparison={comparison}
        run={run}
        state={state}
        time={time}
        eventCount={eventCount}
        labels={true}
        reducedMotion={reducedMotion}
        batchHistory={batchHistory}
        selected={null}
        onSelect={onSelect}
      />
      <ScanStats
        profile="parallel"
        counts={{ ...state, partitions: run.groups.length }}
        totalBatches={comparison.totals.outputBatches}
        extra={
          <div>
            <strong data-testid="files">
              {state.completedFiles}
              <small>/{comparison.input.fileCount}</small>
            </strong>
            <span>files read</span>
          </div>
        }
      />
      <ParallelScanRunProgress target={run.target} progress={progress} />
    </article>
  );
};

const ParallelScanRunHeader = ({
  run,
  fileCount,
  status,
  speedup,
}: {
  run: SourceRun;
  fileCount: number;
  status: string;
  speedup: number;
}) => {
  const partitionLabel = run.target === 1 ? "partition" : "partitions";
  const subtitle =
    run.groups.length === run.target
      ? `${fileCount} ${fileCount === 1 ? "file" : "files"} total`
      : `${run.groups.length} output ${run.groups.length === 1 ? "stream" : "streams"}`;

  return (
    <div className="run-title">
      <div>
        <h2>
          {run.groups.length !== run.target ? "Target: " : ""}
          {run.target} {partitionLabel}
        </h2>
        <span className="run-subtitle">{subtitle}</span>
        <span className="run-subtitle speedup">
          <strong>{Number(speedup.toFixed(2))}×</strong>{" "}
          {run.target === 1 ? "baseline" : "ideal speedup"}
        </span>
      </div>
      <span className={`run-status ${status === "Complete" ? "done" : ""}`}>
        {status}
      </span>
    </div>
  );
};

const ParallelScanRunProgress = ({
  target,
  progress,
}: {
  target: number;
  progress: number;
}) => (
  <div
    className="progress-track"
    role="progressbar"
    aria-label={`${target}-partition read progress`}
    aria-valuenow={Math.round(progress * 100)}
    aria-valuemin={0}
    aria-valuemax={100}
  >
    <div style={{ width: `${progress * 100}%` }} />
  </div>
);
