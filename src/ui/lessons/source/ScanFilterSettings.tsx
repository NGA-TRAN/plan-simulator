type FilterDraft = { filterEnabled: boolean; keepPercent: string };

export const ScanFilterSettings = ({
  draft,
  onChange,
  stage = "reader",
}: {
  draft: FilterDraft;
  onChange: (change: Partial<FilterDraft>) => void;
  stage?: "reader" | "after" | "plan";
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
        {stage === "reader" ? "Filter while reading" : "Filter after scan"}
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
            {stage === "reader"
              ? "Modeled inside the file reader"
              : stage === "plan"
                ? "Assumed for simulation"
                : "Separate FilterExec"}
          </small>
        </>
      )}
    </div>
  );
};
