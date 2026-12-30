import { shadedDataAppearance } from "../../../presentation/colors.ts";
import type { PartitionedFile } from "../../../core/partitionedScan.ts";
export { PARTITION_COLORS } from "../../../presentation/colors.ts";

/** Each file is sorted internally, so a single file is sorted in both views. */
export function fileOrder(runId: string, filesPerPartition: number) {
  return runId === "sorted" || filesPerPartition === 1 ? "Sorted" : "Unsorted";
}

/** Compact consecutive duplicates without hiding row order or multiplicity. */
export function partitionedKeySummary(keys: number[]) {
  const runs: { key: number; count: number }[] = [];
  for (const key of keys) {
    const last = runs.at(-1);
    if (last?.key === key) last.count++;
    else runs.push({ key, count: 1 });
  }
  return (
    runs
      .map(({ key, count }) =>
        count === 1 ? String(key) : `${key} × ${count}`,
      )
      .join(", ") || "none"
  );
}
export function partitionedFileAppearance(
  file: PartitionedFile,
  filesPerPartition: number,
) {
  const shade = file.rank / Math.max(1, filesPerPartition - 1);
  return {
    ...shadedDataAppearance(file.partition, 78 - shade * 45),
    description: `F${file.id} · P${file.partition} · keys ${file.keys.join(", ")}`,
  };
}
