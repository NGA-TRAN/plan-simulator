import type { ProjectionConfig } from "../../../core/projection.ts";
import { SelectSetting } from "../../common/OperatorFrame.tsx";

export const ProjectionSettings = ({
  draft,
  isDateBin,
  onChange,
  onApply,
}: {
  draft: ProjectionConfig;
  /** Date bin adds bin width and origin settings. */
  isDateBin: boolean;
  onChange: (draft: ProjectionConfig) => void;
  onApply: () => void;
}) => {
  const set = (change: Partial<ProjectionConfig>) =>
    onChange({ ...draft, ...change });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onApply();
      }}
    >
      <SelectSetting
        label="Partitions"
        value={draft.partitions}
        options={[1, 2, 3]}
        onChange={(v) => set({ partitions: Number(v) })}
      />
      <SelectSetting
        label="Input batches per partition"
        value={draft.batchesPerPartition}
        options={Array.from({ length: 12 }, (_, i) => i + 1)}
        onChange={(v) => set({ batchesPerPartition: Number(v) })}
      />
      <SelectSetting
        label="Rows per batch"
        value={draft.rowsPerBatch}
        options={[1, 2, 3]}
        onChange={(v) => set({ rowsPerBatch: Number(v) })}
      />
      {isDateBin && (
        <>
          <SelectSetting
            label="Bin width (s)"
            value={draft.width}
            options={[30, 60, 120]}
            onChange={(v) => set({ width: Number(v) })}
          />
          <SelectSetting
            label="Origin offset (s)"
            value={draft.origin}
            options={[0, 15]}
            onChange={(v) => set({ origin: Number(v) })}
          />
        </>
      )}
      <button className="button secondary">Apply</button>
    </form>
  );
};
