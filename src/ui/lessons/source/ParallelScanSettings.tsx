import type { SourceInput } from "../../../core/source.ts";
import { FileFilterSettings } from "./FileFilterSettings.tsx";

export type ParallelScanDraft = ReturnType<typeof toDraft>;

export const toDraft = (input: SourceInput) => ({
  fileCount: String(input.fileCount),
  thirdTarget: String(input.thirdTarget),
  batchesPerFile: String(input.batchesPerFile),
  rowsPerBatch: String(input.rowsPerBatch),
  filterEnabled: input.filterEnabled,
  keepPercent: String(input.keepPercent),
});

export const toInput = (draft: ParallelScanDraft): SourceInput => ({
  fileCount: Number(draft.fileCount),
  thirdTarget: Number(draft.thirdTarget),
  batchesPerFile: Number(draft.batchesPerFile),
  rowsPerBatch: Number(draft.rowsPerBatch),
  filterEnabled: draft.filterEnabled,
  keepPercent: draft.keepPercent === "" ? NaN : Number(draft.keepPercent),
});

export const ParallelScanSettings = ({
  draft,
  error,
  onChange,
}: {
  draft: ParallelScanDraft;
  error: string;
  onChange: (draft: ParallelScanDraft) => void;
}) => (
  <>
    <form onSubmit={(event) => event.preventDefault()} noValidate>
      <label>
        Files
        <input
          type="number"
          min="1"
          max="500"
          value={draft.fileCount}
          onChange={(e) => onChange({ ...draft, fileCount: e.target.value })}
        />
      </label>
      <label className="partition-setting">
        Target partitions
        <span className="partition-input">
          <span>1, 2 and</span>
          <input
            aria-label="Third partition target"
            type="number"
            min="3"
            max="16"
            value={draft.thirdTarget}
            onChange={(e) =>
              onChange({ ...draft, thirdTarget: e.target.value })
            }
          />
        </span>
      </label>
      <label>
        Input batches per file
        <input
          type="number"
          min="1"
          max="8"
          title="Input batches per file, before filtering"
          value={draft.batchesPerFile}
          onChange={(e) =>
            onChange({ ...draft, batchesPerFile: e.target.value })
          }
        />
      </label>
      <label>
        Rows per batch
        <input
          type="number"
          min="1"
          max="8192"
          title="Rows per input batch and maximum rows per output batch"
          value={draft.rowsPerBatch}
          onChange={(event) =>
            onChange({ ...draft, rowsPerBatch: event.target.value })
          }
        />
      </label>
      <FileFilterSettings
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
