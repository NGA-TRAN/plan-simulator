import type { createPartitionedScan } from "../../../core/partitionedScan.ts";
import type { RunSnapshot, SourceRun } from "../../../core/source.ts";
import { ScanDiagram } from "../source/ScanDiagram.tsx";
import { PartitionedScanFiles } from "./PartitionedScanFiles.tsx";
import {
  PARTITION_COLORS,
  partitionedFileAppearance,
} from "./partitionedScanPresentation.ts";
import type { BatchFlight } from "../source/sourcePresentation.ts";

/**
 * Presents one sorted or unordered scan at the lesson's shared playback position.
 * Combines scan animation, file order, and totals; the lesson supplies
 * the snapshot and handles partition/file inspection callbacks.
 */
export const PartitionedScanRunCard = ({
  lesson,
  run,
  state,
  time,
  eventCount,
  reducedMotion,
  batchHistory,
  onInspectPartition,
  onInspectFile,
}: {
  lesson: ReturnType<typeof createPartitionedScan>;
  run: SourceRun;
  state: RunSnapshot;
  time: number;
  eventCount: number;
  reducedMotion: boolean;
  batchHistory: BatchFlight[][];
  onInspectPartition: (partition: number) => void;
  onInspectFile: (fileId: number) => void;
}) => {
  const { comparison, config, files } = lesson;
  const orderLabel = run.id === "sorted" ? "Sorted" : "Unordered";
  const orderDescription =
    run.id === "sorted" ? "low → high" : "mixed file order";
  const status = state.done
    ? "Complete"
    : `${state.completedFiles} / ${comparison.input.fileCount} files`;

  return (
    <article className="run-card" data-testid={`partition-scan-${run.id}`}>
      <div className="run-title">
        <div>
          <h2>
            {orderLabel} within {config.partitioning} partitions
          </h2>
          <span className="run-subtitle">
            {config.partitions} partitions · {orderDescription}
          </span>
        </div>
        <span className="run-status">{status}</span>
      </div>
      <ScanDiagram
        comparison={comparison}
        run={run}
        state={state}
        time={time}
        eventCount={eventCount}
        labels={true}
        selected={null}
        onSelect={onInspectPartition}
        reducedMotion={reducedMotion}
        batchHistory={batchHistory}
        fileAppearance={(id) =>
          partitionedFileAppearance(files[id], config.filesPerPartition)
        }
        laneColors={PARTITION_COLORS}
        partitioning={config.partitioning}
      />
      <PartitionedScanFiles
        run={run}
        state={state}
        files={files}
        filesPerPartition={config.filesPerPartition}
        onInspect={onInspectFile}
      />
      <div className="run-stats">
        <div>
          <strong data-testid="partition-scan-files">
            {state.completedFiles}
            <small>/{comparison.input.fileCount}</small>
          </strong>
          <span>files read</span>
        </div>
        <div>
          <strong data-testid="partition-scan-batches">
            {state.outputBatches}
          </strong>
          <span>batches out</span>
        </div>
        <div>
          <strong data-testid="partition-scan-rows">{state.outputRows}</strong>
          <span>rows out</span>
        </div>
      </div>
    </article>
  );
};
