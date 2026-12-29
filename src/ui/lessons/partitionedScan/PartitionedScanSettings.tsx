import {
  DEFAULT_PARTITIONED_SCAN,
  PARTITIONED_SCAN_LIMITS,
} from "../../../core/partitionedScan.ts";
import type { PartitionedScanConfig } from "../../../core/partitionedScan.ts";
import { SelectSetting } from "../../common/OperatorFrame.tsx";

/** The form's values. Number inputs stay text until Apply, so a field can be
 * cleared while typing.
 */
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

const toConfig = (draft: PartitionedScanDraft): PartitionedScanConfig => ({
  ...draft,
  filesPerPartition: Number(draft.filesPerPartition),
  batchesPerFile: Number(draft.batchesPerFile),
  keepPercent:
    draft.keepPercent === ""
      ? DEFAULT_PARTITIONED_SCAN.keepPercent
      : Number(draft.keepPercent),
});

const COUNT_FIELDS = [
  ["filesPerPartition", "Files per partition"],
  ["batchesPerFile", "Input batches per file"],
] as const;

export const PartitionedScanSettings = ({
  draft,
  onChange,
  onApply,
}: {
  draft: PartitionedScanDraft;
  onChange: (draft: PartitionedScanDraft) => void;
  onApply: (config: PartitionedScanConfig) => void;
}) => (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      onApply(toConfig(draft));
    }}
  >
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
    <div className="filter-settings">
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={draft.filterEnabled}
          onChange={(e) =>
            onChange({ ...draft, filterEnabled: e.target.checked })
          }
        />
        Filter while reading
      </label>
      {draft.filterEnabled && (
        <label className="retention-setting">
          Rows kept (%)
          <input
            type="number"
            min="0"
            max="100"
            step="1"
            required
            value={draft.keepPercent}
            onChange={(e) =>
              onChange({ ...draft, keepPercent: e.target.value })
            }
          />
        </label>
      )}
    </div>
    <button className="button secondary">Apply</button>
  </form>
);
