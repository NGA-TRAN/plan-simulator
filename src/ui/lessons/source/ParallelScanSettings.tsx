import type { SourceInput } from "../../../core/source.ts";

/** The form's values. Number inputs stay text until Apply, so a field can be
 * cleared while typing.
 */
export type ParallelScanDraft = ReturnType<typeof toDraft>;

export const toDraft = (input: SourceInput) => ({
  fileCount: String(input.fileCount),
  thirdTarget: String(input.thirdTarget),
  batchesPerFile: String(input.batchesPerFile),
  rowsPerBatch: String(input.rowsPerBatch),
  filterEnabled: input.filterEnabled,
  keepPercent: String(input.keepPercent),
});

/** An empty "Rows kept" field becomes NaN, which the model rejects with an
 * error. With filtering off, the applied percentage is kept for next time.
 */
const toInput = (
  draft: ParallelScanDraft,
  appliedKeepPercent: number,
): SourceInput => ({
  fileCount: Number(draft.fileCount),
  thirdTarget: Number(draft.thirdTarget),
  batchesPerFile: Number(draft.batchesPerFile),
  rowsPerBatch: Number(draft.rowsPerBatch),
  filterEnabled: draft.filterEnabled,
  keepPercent: draft.filterEnabled
    ? draft.keepPercent.trim() === ""
      ? NaN
      : Number(draft.keepPercent)
    : appliedKeepPercent,
});

export const ParallelScanSettings = ({
  draft,
  appliedKeepPercent,
  error,
  onChange,
  onApply,
}: {
  draft: ParallelScanDraft;
  appliedKeepPercent: number;
  error: string;
  onChange: (draft: ParallelScanDraft) => void;
  onApply: (input: SourceInput) => void;
}) => (
  <>
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onApply(toInput(draft, appliedKeepPercent));
      }}
      noValidate
    >
      <span className="custom-label">or customize</span>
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
        Compare partitions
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
        Batches per file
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
      <div className="filter-settings">
        <label className="filter-toggle">
          <input
            type="checkbox"
            checked={draft.filterEnabled}
            onChange={(event) =>
              onChange({ ...draft, filterEnabled: event.target.checked })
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
              value={draft.keepPercent}
              onChange={(event) =>
                onChange({ ...draft, keepPercent: event.target.value })
              }
            />
          </label>
        )}
      </div>
      <button className="button secondary" type="submit">
        Apply
      </button>
    </form>
    {error && (
      <p role="alert" className="error">
        {error}
      </p>
    )}
  </>
);
