type FilterDraft = { filterEnabled: boolean; keepPercent: string };

export const FileFilterSettings = ({
  draft,
  onChange,
}: {
  draft: FilterDraft;
  onChange: (change: Partial<FilterDraft>) => void;
}) => {
  return (
    <div className="filter-settings">
      <label className="filter-toggle">
        <input
          type="checkbox"
          checked={draft.filterEnabled}
          onChange={(event) =>
            onChange({ filterEnabled: event.target.checked })
          }
        />
        Filter while reading
      </label>
      {draft.filterEnabled && (
        <>
          <label className="retention-setting">
            Rows kept (%)
            <input
              type="number"
              min="0"
              max="100"
              step="1"
              required
              value={draft.keepPercent}
              onChange={(event) =>
                onChange({ keepPercent: event.target.value })
              }
            />
          </label>
          <small>Modeled inside the file reader</small>
        </>
      )}
    </div>
  );
};
