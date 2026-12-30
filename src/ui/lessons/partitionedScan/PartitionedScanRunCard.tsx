import type { createPartitionedScan } from "../../../core/partitionedScan.ts";
import type { RunSnapshot, SourceRun } from "../../../core/source.ts";
import { ScanDiagram } from "../source/ScanDiagram.tsx";
import { ScanStats } from "../source/ScanStats.tsx";
import { PartitionedScanFiles } from "./PartitionedScanFiles.tsx";
import {
  fileOrder,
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
  const order = fileOrder(run.id, config.filesPerPartition);
  const status = state.done
    ? "Complete"
    : `${state.completedFiles} / ${comparison.input.fileCount} files`;

  return (
    <article className="run-card" data-testid={`partition-scan-${run.id}`}>
      <div className="run-title">
        <div>
          <h2>
            {order} within {config.partitioning} partitions
          </h2>
          <span className="run-subtitle">
            {config.partitions} partitions ·{" "}
            {order === "Sorted" ? "low → high" : "mixed file order"}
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
        order={order}
      />
      <PartitionedScanFiles
        order={order}
        run={run}
        state={state}
        files={files}
        filesPerPartition={config.filesPerPartition}
        onInspect={onInspectFile}
      />
      <ScanStats
        profile="partitioned"
        counts={{ ...state, partitions: run.groups.length }}
        extra={
          <div>
            <strong data-testid="partition-scan-files">
              {state.completedFiles}
              <small>/{comparison.input.fileCount}</small>
            </strong>
            <span>files read</span>
          </div>
        }
      />
    </article>
  );
};
