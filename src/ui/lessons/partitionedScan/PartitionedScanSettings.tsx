import { PARTITIONED_SCAN_LIMITS } from "../../../core/partitionedScan.ts";
import type { PartitionedScanConfig } from "../../../core/partitionedScan.ts";
import { SelectSetting } from "../../common/OperatorFrame.tsx";
import { ScanFilterSettings } from "../source/ScanFilterSettings.tsx";

export type PartitionedScanDraft = Omit<
  PartitionedScanConfig,
  "keepPercent" | "filesPerPartition" | "batchesPerFile"
> & { keepPercent: string; filesPerPartition: string; batchesPerFile: string };

export const toDraft = (
  config: PartitionedScanConfig,
): PartitionedScanDraft => ({
  ...config,
  keepPercent: String(config.keepPercent),
  filesPerPartition: String(config.filesPerPartition),
  batchesPerFile: String(config.batchesPerFile),
});

export const toConfig = (
  draft: PartitionedScanDraft,
): PartitionedScanConfig => ({
  ...draft,
  filesPerPartition: Number(draft.filesPerPartition),
  batchesPerFile: Number(draft.batchesPerFile),
  keepPercent: draft.keepPercent === "" ? NaN : Number(draft.keepPercent),
});

const COUNT_FIELDS = [
  ["filesPerPartition", "Files per partition"],
  ["batchesPerFile", "Input batches per file"],
] as const;

export const PartitionedScanSettings = ({
  draft,
  onChange,
  error,
}: {
  draft: PartitionedScanDraft;
  onChange: (draft: PartitionedScanDraft) => void;
  error: string;
}) => (
  <>
    <form onSubmit={(event) => event.preventDefault()} noValidate>
      <SelectSetting
        label="Partitioning"
        value={draft.partitioning}
        options={[
          { value: "range", label: "Range · contiguous keys" },
          { value: "hash", label: "Hash · keys by bucket" },
        ]}
        onChange={(v) =>
          onChange({
            ...draft,
            partitioning: v as PartitionedScanConfig["partitioning"],
          })
        }
      />
      <SelectSetting
        label="Partitions per scan"
        value={draft.partitions}
        options={[2, 4]}
        onChange={(v) => onChange({ ...draft, partitions: Number(v) as 2 | 4 })}
      />
      {COUNT_FIELDS.map(([field, label]) => (
        <label key={field}>
          {label}
          <input
            type="number"
            min="1"
            max={PARTITIONED_SCAN_LIMITS[field]}
            step="1"
            required
            value={draft[field]}
            onChange={(e) => onChange({ ...draft, [field]: e.target.value })}
          />
        </label>
      ))}
      <ScanFilterSettings
        draft={draft}
        onChange={(change) => onChange({ ...draft, ...change })}
      />
    </form>
    {error && (
      <p role="alert" className="error">
        {error} Showing the last valid settings.
      </p>
    )}
  </>
);
