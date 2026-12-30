import type {
  createPartitionedScan,
  PartitionedScanConfig,
} from "../../../core/partitionedScan.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { PartitionedScanFileDetails } from "./PartitionedScanFileDetails.tsx";
import {
  fileOrder,
  partitionedKeySummary,
} from "./partitionedScanPresentation.ts";

export type PartitionedScan = ReturnType<typeof createPartitionedScan>;

/** The keys a partition owns, written as a range or as its hash bucket. */
export const partitionKeysLabel = (
  lesson: PartitionedScan,
  config: PartitionedScanConfig,
  p: number,
) =>
  config.partitioning === "range"
    ? `keys ${p * lesson.keysPerPartition}–${(p + 1) * lesson.keysPerPartition - 1}`
    : `${p}, ${p + config.partitions}, …, ${p + (lesson.keysPerPartition - 1) * config.partitions}`;

const fileRows = (lesson: PartitionedScan, ids: number[]) =>
  ids.map((id) => ({
    file: `F${id}`,
    keys: lesson.files[id].keys.join(", "),
    "kept keys": partitionedKeySummary(lesson.files[id].outputKeys),
    "batches out": Math.ceil(
      lesson.files[id].outputKeys.length / lesson.comparison.input.rowsPerBatch,
    ),
  }));

/** One partition's key ownership, both read orders and every file's details. */
export const PartitionInspector = ({
  lesson,
  config,
  partition: p,
}: {
  lesson: PartitionedScan;
  config: PartitionedScanConfig;
  partition: number;
}) => {
  const { comparison, files, keysPerPartition } = lesson;
  const rowsPerBatch = comparison.input.rowsPerBatch;
  return (
    <>
      <h2>
        Partition {p} · {config.partitioning}
      </h2>
      <p>
        {config.partitioning === "range"
          ? `This partition owns keys ${p * keysPerPartition}–${(p + 1) * keysPerPartition - 1} in this dataset.`
          : `This example uses h(key) = key: key % ${config.partitions} = ${p}. These are not DataFusion's exact hash bucket IDs.`}{" "}
        The same keys stay in this partition in both scans.
      </p>
      <p>
        Each file has {config.batchesPerFile * rowsPerBatch} rows across four
        keys, in {config.batchesPerFile} input batches of {rowsPerBatch} rows.
        “key × count” shows repeated keys.
      </p>
      {comparison.runs.map((r) => (
        <section key={r.id}>
          <h3>
            {fileOrder(r.id, config.filesPerPartition) === "Sorted"
              ? "Sorted: low to high"
              : "Unsorted: mixed file order"}
          </h3>
          <DataTable
            columns={[
              "file",
              "keys",
              ...(config.filterEnabled ? ["kept keys"] : []),
              "batches out",
            ]}
            rows={fileRows(lesson, r.groups[p])}
          />
        </section>
      ))}
      <h3>File details</h3>
      <div className="partition-scan-inspector">
        {comparison.runs[1].groups[p].map((id) => (
          <details key={id} data-file-details={id}>
            <summary>File F{id}</summary>
            <PartitionedScanFileDetails
              file={files[id]}
              config={config}
              rowsPerBatch={rowsPerBatch}
            />
          </details>
        ))}
      </div>
    </>
  );
};
