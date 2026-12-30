type FilterDraft = { filterEnabled: boolean; keepPercent: string };

export const ScanFilterSettings = ({
  draft,
  onChange,
  stage = "reader",
}: {
  draft: FilterDraft;
  onChange: (change: Partial<FilterDraft>) => void;
  stage?: "reader" | "after";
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
        {stage === "after" ? "Filter after scan" : "Filter while reading"}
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
          <small>
            {stage === "after"
              ? "Separate FilterExec"
              : "Modeled inside the file reader"}
          </small>
        </>
      )}
    </div>
  );
};
