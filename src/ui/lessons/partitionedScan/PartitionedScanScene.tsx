import type { ReactNode } from "react";
import { InspectIcon } from "../../common/Inspection.tsx";
import type { PartitionedScanConfig } from "../../../core/partitionedScan.ts";
import { eventCountAt, snapshotAfter } from "../../../core/source.ts";
import type { prepareSourcePresentation } from "../source/sourcePresentation.ts";
import {
  PartitionInspector,
  partitionKeysLabel,
} from "./PartitionInspector.tsx";
import type { PartitionedScan } from "./PartitionInspector.tsx";
import { PartitionedScanFileDetails } from "./PartitionedScanFileDetails.tsx";
import { PartitionedScanRunCard } from "./PartitionedScanRunCard.tsx";
import { PARTITION_COLORS } from "./partitionedScanPresentation.ts";

/** Both scans at one moment, with a legend that opens each partition. */
export const PartitionedScanScene = ({
  lesson,
  config,
  presentation,
  reducedMotion,
  time,
  inspect,
}: {
  lesson: PartitionedScan;
  config: PartitionedScanConfig;
  presentation: ReturnType<typeof prepareSourcePresentation>;
  reducedMotion: boolean;
  time: number;
  inspect: (content: ReactNode) => void;
}) => {
  const { comparison, files } = lesson;
  const count = time === 0 ? 0 : eventCountAt(comparison, time);
  const states = snapshotAfter(comparison, count);
  const inspectPartition = (partition: number) =>
    inspect(
      <PartitionInspector
        lesson={lesson}
        config={config}
        partition={partition}
      />,
    );
  return (
    <>
      <div className="partition-scan-legend">
        <span>Color = partition · light → dark = increasing key</span>
        <div>
          {comparison.runs[0].groups.map((_, p) => (
            <button
              key={p}
              title={`Inspect partition P${p}`}
              onClick={() => inspectPartition(p)}
            >
              <i style={{ background: PARTITION_COLORS[p] }} />P{p} ·{" "}
              {partitionKeysLabel(lesson, config, p)}
              <InspectIcon />
            </button>
          ))}
        </div>
      </div>
      <section
        className="partition-scan-grid"
        aria-label="Partitioned scan comparison"
      >
        {comparison.runs.map((scanRun, index) => (
          <PartitionedScanRunCard
            key={scanRun.id}
            lesson={lesson}
            run={scanRun}
            state={states[index]}
            time={time}
            eventCount={count}
            reducedMotion={reducedMotion}
            batchHistory={presentation.runs.get(scanRun.id)!}
            onInspectPartition={inspectPartition}
            onInspectFile={(fileId) =>
              inspect(
                <PartitionedScanFileDetails
                  file={files[fileId]}
                  config={config}
                  rowsPerBatch={comparison.input.rowsPerBatch}
                />,
              )
            }
          />
        ))}
      </section>
    </>
  );
};
