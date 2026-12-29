import type {
  PartitionedFile,
  PartitionedScanConfig,
} from "../../../core/partitionedScan.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import {
  partitionedFileAppearance,
  partitionedKeySummary,
} from "./partitionedScanPresentation.ts";

export const PartitionedScanFileDetails = ({
  file,
  config,
  rowsPerBatch,
}: {
  file: PartitionedFile;
  config: PartitionedScanConfig;
  rowsPerBatch: number;
}) => (
  <>
    <h2>
      File F{file.id} · P{file.partition}
    </h2>
    <p>
      {partitionedFileAppearance(file, config.filesPerPartition).description}.
      Both scans read this same file; only its position in the queue changes.
    </p>
    {config.filterEnabled && <h3>Input batches</h3>}
    <p>
      Each file has {file.rowKeys.length} rows. “key × count” shows repeated
      keys.
    </p>
    <DataTable
      columns={["batch", "rows", "keys"]}
      rows={batchRows(file.rowKeys, rowsPerBatch)}
    />
    {config.filterEnabled && (
      <>
        <h3>Output after filtering · keep {config.keepPercent}%</h3>
        {file.outputKeys.length ? (
          <DataTable
            columns={["batch", "rows", "keys"]}
            rows={batchRows(file.outputKeys, rowsPerBatch)}
          />
        ) : (
          <p>No rows kept; no output batches.</p>
        )}
      </>
    )}
  </>
);

const batchRows = (keys: number[], rowsPerBatch: number) =>
  Array.from({ length: Math.ceil(keys.length / rowsPerBatch) }, (_, index) => {
    const batch = keys.slice(index * rowsPerBatch, (index + 1) * rowsPerBatch);
    return {
      batch: index + 1,
      rows: batch.length,
      keys: partitionedKeySummary(batch),
    };
  });
