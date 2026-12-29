import { createComparison, DEFAULT_INPUT, retainedRows } from "./source.ts";
export type PartitionedScanConfig = {
  partitioning: "hash" | "range";
  partitions: 2 | 4;
  filesPerPartition: number;
  batchesPerFile: number;
  filterEnabled: boolean;
  keepPercent: number;
};
export const DEFAULT_PARTITIONED_SCAN: PartitionedScanConfig = {
  partitioning: "range",
  partitions: 2,
  filesPerPartition: 6,
  batchesPerFile: 2,
  filterEnabled: false,
  keepPercent: DEFAULT_INPUT.keepPercent,
};
export const PARTITIONED_SCAN_LIMITS = {
  filesPerPartition: 100,
  batchesPerFile: 8,
};
export const PARTITIONED_SCAN_ROWS_PER_BATCH = 50;
const KEYS_PER_FILE = 4;
export type PartitionedFile = {
  id: number;
  partition: number;
  rank: number;
  keys: number[];
  rowKeys: number[];
  outputKeys: number[];
};
export function scanFileKeys(file: PartitionedFile) {
  return file.keys;
}

/** Prepared data, not a repartition/sort operator. Toy hash h(key)=key. */
export function createPartitionedScan(config: PartitionedScanConfig) {
  if (!["hash", "range"].includes(config.partitioning))
    throw new Error("Unsupported partitioning");
  if (config.partitions !== 2 && config.partitions !== 4)
    throw new Error("Choose 2 or 4 partitions");
  for (const [field, label] of [
    ["filesPerPartition", "Files per partition"],
    ["batchesPerFile", "Input batches per file"],
  ] as const) {
    if (
      !Number.isInteger(config[field]) ||
      config[field] < 1 ||
      config[field] > PARTITIONED_SCAN_LIMITS[field]
    )
      throw new Error(
        `${label} must be an integer from 1 to ${PARTITIONED_SCAN_LIMITS[field]}.`,
      );
  }
  const keysPerPartition = config.filesPerPartition * KEYS_PER_FILE;
  const rowsPerFile = config.batchesPerFile * PARTITIONED_SCAN_ROWS_PER_BATCH;
  const files: Record<number, PartitionedFile> = {};
  const sorted = Array.from({ length: config.partitions }, (_, partition) =>
    Array.from({ length: config.filesPerPartition }, (_, rank) => {
      const id = partition * config.filesPerPartition + rank + 1;
      const keys = Array.from({ length: KEYS_PER_FILE }, (_, i) =>
        config.partitioning === "range"
          ? partition * keysPerPartition + rank * KEYS_PER_FILE + i
          : partition + config.partitions * (rank * KEYS_PER_FILE + i),
      );
      const rowKeys = Array.from(
        { length: rowsPerFile },
        (_, i) => keys[Math.floor((i * KEYS_PER_FILE) / rowsPerFile)],
      );
      // A deterministic survivor subset agrees with cumulative count rounding
      // in the shared scan model. Filtering preserves order and key ownership.
      const outputKeys = rowKeys.filter(
        (_, i) => retainedRows(i + 1, config) > retainedRows(i, config),
      );
      files[id] = { id, partition, rank, keys, rowKeys, outputKeys };
      return id;
    }),
  );
  const unordered = sorted.map((ids) => {
    if (ids.length <= 2) return [...ids].reverse();
    // Weave low and high ranks deterministically; retain the default 0,4,1,5,2,3.
    const split = Math.ceil((ids.length * 2) / 3);
    return ids
      .slice(0, split)
      .flatMap((id, i) =>
        i + split < ids.length ? [id, ids[i + split]] : [id],
      );
  });
  const comparison = createComparison(
    {
      ...DEFAULT_INPUT,
      fileCount: config.partitions * config.filesPerPartition,
      batchesPerFile: config.batchesPerFile,
      rowsPerBatch: PARTITIONED_SCAN_ROWS_PER_BATCH,
      filterEnabled: config.filterEnabled,
      keepPercent: config.keepPercent,
    },
    [
      { id: "unordered", target: config.partitions, groups: unordered },
      { id: "sorted", target: config.partitions, groups: sorted },
    ],
  );
  return { config: { ...config }, files, comparison, keysPerPartition };
}
