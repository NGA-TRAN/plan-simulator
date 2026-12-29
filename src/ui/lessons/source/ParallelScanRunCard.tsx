import type {
  Comparison,
  RunSnapshot,
  SourceRun,
} from "../../../core/source.ts";
import { ScanDiagram } from "./ScanDiagram.tsx";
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
  const speedup = comparison.runs[0].duration / run.duration;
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
      <ParallelScanRunStats
        completedFiles={state.completedFiles}
        fileCount={comparison.input.fileCount}
        outputBatches={state.outputBatches}
        totalBatches={comparison.totals.outputBatches}
        speedup={speedup}
        isBaseline={run.target === 1}
      />
      <ParallelScanRunProgress target={run.target} progress={progress} />
    </article>
  );
};

const ParallelScanRunHeader = ({
  run,
  fileCount,
  status,
}: {
  run: SourceRun;
  fileCount: number;
  status: string;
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
          {run.target} {partitionLabel}
        </h2>
        <span className="run-subtitle">{subtitle}</span>
      </div>
      <span className={`run-status ${status === "Complete" ? "done" : ""}`}>
        {status}
      </span>
    </div>
  );
};

const ParallelScanRunStats = ({
  completedFiles,
  fileCount,
  outputBatches,
  totalBatches,
  speedup,
  isBaseline,
}: {
  completedFiles: number;
  fileCount: number;
  outputBatches: number;
  totalBatches: number;
  speedup: number;
  isBaseline: boolean;
}) => (
  <div className="run-stats">
    <div>
      <strong data-testid="files">
        {completedFiles}
        <small>/{fileCount}</small>
      </strong>
      <span>files read</span>
    </div>
    <div>
      <strong data-testid="batches">
        {outputBatches}
        <small>/{totalBatches}</small>
      </strong>
      <span>batches out</span>
    </div>
    <div className="speedup">
      <strong>{Number(speedup.toFixed(2))}×</strong>
      <span>{isBaseline ? "baseline" : "ideal speedup"}</span>
    </div>
  </div>
);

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
