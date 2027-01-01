import {
  MAX_SORT_INPUT_BATCHES,
  MAX_SORT_ROWS_PER_BATCH,
} from "../../../core/sort.ts";
import {
  MAX_SORT_PARTITIONS,
  type SortLessonConfig,
} from "../../../core/sortRecording.ts";
import { FetchSetting } from "../../common/FetchSetting.tsx";
import { SelectSetting } from "../../common/OperatorFrame.tsx";
import type { ReactNode } from "react";

const upTo = (max: number) => Array.from({ length: max }, (_, i) => i + 1);

export const SortSettings = <Config extends SortLessonConfig>({
  config,
  onChange,
  showInputOrder = false,
  minPartitions = 1,
  children,
}: {
  config: Config;
  onChange: (config: Config) => void;
  showInputOrder?: boolean;
  minPartitions?: 1 | 2;
  children?: ReactNode;
}) => (
  <form onSubmit={(e) => e.preventDefault()}>
    {showInputOrder && (
      <SelectSetting
        label="Input order"
        value={config.inputOrdered ? "sorted" : "unordered"}
        options={[
          { value: "unordered", label: "Unordered" },
          { value: "sorted", label: "Already sorted" },
        ]}
        onChange={(v) => onChange({ ...config, inputOrdered: v === "sorted" })}
      />
    )}
    <SelectSetting
      label="Partitions"
      value={config.partitions}
      options={upTo(MAX_SORT_PARTITIONS).slice(minPartitions - 1)}
      onChange={(v) => onChange({ ...config, partitions: Number(v) })}
    />
    <SelectSetting
      label="Direction"
      value={config.direction}
      options={[
        { value: "asc", label: "ASC NULLS LAST" },
        { value: "desc", label: "DESC NULLS FIRST" },
      ]}
      onChange={(v) =>
        onChange({ ...config, direction: v as SortLessonConfig["direction"] })
      }
    />
    <SelectSetting
      label="Input batches (total)"
      value={config.inputBatches}
      options={upTo(MAX_SORT_INPUT_BATCHES)}
      onChange={(v) => onChange({ ...config, inputBatches: Number(v) })}
    />
    <SelectSetting
      label="Rows per batch"
      value={config.rowsPerBatch}
      options={upTo(MAX_SORT_ROWS_PER_BATCH)}
      onChange={(v) => onChange({ ...config, rowsPerBatch: Number(v) })}
    />
    <FetchSetting
      value={config.fetch ?? null}
      onChange={(fetch) => onChange({ ...config, fetch })}
    />
    {children}
  </form>
);
