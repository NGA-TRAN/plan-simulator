import { FileGlyph } from "../../common/DataGlyphs.tsx";
import { InspectIcon } from "../../common/Inspection.tsx";
import type { PartitionedFile } from "../../../core/partitionedScan.ts";
import type { RunSnapshot, SourceRun } from "../../../core/source.ts";
import { partitionedFileAppearance } from "./partitionedScanPresentation.ts";

/**
 * Shows each partition's files in read order. Shading represents key position,
 * read markers track progress, and selecting a file opens its batch details.
 */
export const PartitionedScanFiles = ({
  order,
  run,
  state,
  files,
  filesPerPartition,
  onInspect,
}: {
  order: "Sorted" | "Unsorted";
  run: SourceRun;
  state: RunSnapshot;
  files: Record<number, PartitionedFile>;
  filesPerPartition: number;
  onInspect: (fileId: number) => void;
}) => (
  <div className="partition-order-strips">
    <p>File read order →</p>
    {run.groups.map((fileIds, partition) => (
      <div
        className="partition-order-row"
        key={partition}
        data-partition={partition}
      >
        <span>P{partition}</span>
        {fileIds.map((id, index) => {
          const file = files[id];
          const appearance = partitionedFileAppearance(file, filesPerPartition);
          return (
            <button
              key={id}
              aria-label={`Inspect ${order.toLowerCase()} file F${id}`}
              title={`Inspect file F${id} and its batches`}
              data-file-rank={file.rank}
              data-read={state.lanes[partition].completedFiles > index}
              style={{
                background: appearance.color,
                color: appearance.labelColor,
              }}
              onClick={() => onInspect(id)}
            >
              <svg
                width="12"
                height="14"
                viewBox="0 0 12 14"
                aria-hidden="true"
              >
                <FileGlyph
                  width={12}
                  height={14}
                  color={appearance.color}
                  labelColor={appearance.labelColor}
                />
              </svg>
              F{id}
              <InspectIcon />
            </button>
          );
        })}
      </div>
    ))}
  </div>
);
