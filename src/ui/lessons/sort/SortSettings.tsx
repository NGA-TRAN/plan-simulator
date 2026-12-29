import {
  MAX_SORT_INPUT_BATCHES,
  MAX_SORT_ROWS_PER_BATCH,
} from "../../../core/sort.ts";
import {
  MAX_SORT_PARTITIONS,
  type SortLessonConfig,
} from "../../../core/sortRecording.ts";
import { SelectSetting } from "../../common/OperatorFrame.tsx";
import type { ReactNode } from "react";

const upTo = (max: number) => Array.from({ length: max }, (_, i) => i + 1);

export const SortSettings = ({
  draft,
  onChange,
  onApply,
  minPartitions = 1,
  children,
}: {
  draft: SortLessonConfig;
  onChange: (draft: SortLessonConfig) => void;
  onApply: () => void;
  minPartitions?: 1 | 2;
  children?: ReactNode;
}) => (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      onApply();
    }}
  >
    <SelectSetting
      label="Partitions"
      value={draft.partitions}
      options={upTo(MAX_SORT_PARTITIONS).slice(minPartitions - 1)}
      onChange={(v) => onChange({ ...draft, partitions: Number(v) })}
    />
    <SelectSetting
      label="Direction"
      value={draft.direction}
      options={[
        { value: "asc", label: "ASC NULLS LAST" },
        { value: "desc", label: "DESC NULLS FIRST" },
      ]}
      onChange={(v) =>
        onChange({ ...draft, direction: v as SortLessonConfig["direction"] })
      }
    />
    <SelectSetting
      label="Input batches (total)"
      value={draft.inputBatches}
      options={upTo(MAX_SORT_INPUT_BATCHES)}
      onChange={(v) => onChange({ ...draft, inputBatches: Number(v) })}
    />
    <SelectSetting
      label="Rows per batch"
      value={draft.rowsPerBatch}
      options={upTo(MAX_SORT_ROWS_PER_BATCH)}
      onChange={(v) => onChange({ ...draft, rowsPerBatch: Number(v) })}
    />
    {children}
    <button className="button secondary">Apply</button>
  </form>
);
