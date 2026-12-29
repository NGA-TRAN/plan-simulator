import { JOIN_TYPES } from "../../../core/hashJoin.ts";
import type { JoinConfig, JoinType } from "../../../core/hashJoin.ts";
import { SelectSetting, ToggleSetting } from "../../common/OperatorFrame.tsx";
import { joinExampleSql } from "./hashJoinDisplay.ts";

const explanations: Record<JoinType, string> = {
  inner: "Return one row per matching pair. Drop unmatched rows.",
  left: "Return every matching pair and each unmatched left row, with NULLs in the right columns.",
  right:
    "Return every matching pair and each unmatched right row, with NULLs in the left columns.",
  full: "Return every matching pair and unmatched rows from both sides. Fill the missing side with NULLs.",
  "left-semi":
    "Return only left columns. Keep each left row once if it has at least one match on the right.",
  "right-semi":
    "Return only right columns. Keep each right row once if it has at least one match on the left.",
  "left-anti": "Return only left rows with no match on the right.",
  "right-anti": "Return only right rows with no match on the left.",
};

function keyExample({ type, duplicates }: JoinConfig) {
  if (type === "left-anti")
    return "Keep the left row with key C. Exclude every left row with key A because A appears on the right.";
  if (type === "right-anti")
    return "Keep the right row with key D. Exclude every right row with key A because A appears on the left.";
  if (!duplicates)
    return "A appears once on each side, so it contributes one row.";
  if (type === "left-semi")
    return "L1 and L2 share key A and each matches 3 right rows. Keep L1 and L2 once each: 2 rows, not 6 pairs.";
  if (type === "right-semi")
    return "Each of the 3 right A rows matches both L1 and L2. Keep those 3 rows, not the 6 pairs.";
  return "L1 and L2 share key A. Each matches 3 right rows, so A contributes 2 × 3 = 6 pairs.";
}

const JoinPreview = ({ draft }: { draft: JoinConfig }) => (
  <section className="join-preview" aria-label="Join preview">
    <div aria-live="polite" aria-atomic="true">
      <p>
        <strong>Preview: {draft.type.replace("-", " ")} join</strong> ·{" "}
        {explanations[draft.type]}
      </p>
      <p>
        {keyExample(draft)}{" "}
        {draft.nulls &&
          (draft.nullsEqual
            ? "Two NULL keys match."
            : "Two NULL keys do not match.")}
      </p>
    </div>
    <details>
      <summary>Equivalent SQL</summary>
      <p>Left input: l · Right input: r</p>
      <pre>
        <code>{joinExampleSql(draft.type, draft.nullsEqual)}</code>
      </pre>
    </details>
  </section>
);

export const HashJoinSettings = ({
  draft,
  onChange,
  onApply,
}: {
  draft: JoinConfig;
  onChange: (draft: JoinConfig) => void;
  onApply: () => void;
}) => {
  const set = (change: Partial<JoinConfig>) =>
    onChange({ ...draft, ...change });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onApply();
      }}
    >
      {draft.dynamicFilter !== undefined && (
        <SelectSetting
          label="Join mode"
          value={draft.mode}
          options={[
            { value: "partitioned", label: "Partitioned" },
            { value: "collect-left", label: "CollectLeft · shared build" },
          ]}
          onChange={(v) => set({ mode: v as JoinConfig["mode"] })}
        />
      )}
      <SelectSetting
        label="Join type"
        value={draft.type}
        options={JOIN_TYPES}
        onChange={(v) => set({ type: v as JoinConfig["type"] })}
      />
      <SelectSetting
        label="Probe partitions"
        value={draft.partitions}
        options={[1, 2, 3]}
        onChange={(v) => set({ partitions: Number(v) })}
      />
      {draft.dynamicFilter !== undefined && (
        <>
          <SelectSetting
            label="Dynamic filter"
            value={draft.dynamicFilter}
            options={[
              { value: "in-list", label: "IN list · small build" },
              {
                value: "hash-lookup",
                label: "Hash lookup · force threshold 0",
              },
              { value: "off", label: "Disabled · compare same join" },
            ]}
            onChange={(v) =>
              set({ dynamicFilter: v as JoinConfig["dynamicFilter"] })
            }
          />
          <ToggleSetting
            label="Probe source accepts filter"
            checked={draft.filterConsumer !== false}
            onChange={(v) => set({ filterConsumer: v })}
          />
        </>
      )}
      <details className="join-options">
        <summary>Input &amp; timing</summary>
        <div>
          <SelectSetting
            label="Build interval"
            value={draft.buildDelay}
            options={[1, 2, 4]}
            onChange={(v) => set({ buildDelay: Number(v) })}
          />
          <SelectSetting
            label="Probe interval"
            value={draft.probeDelay}
            options={[1, 2, 4]}
            onChange={(v) => set({ probeDelay: Number(v) })}
          />
          <ToggleSetting
            label="Duplicate A keys"
            checked={draft.duplicates}
            onChange={(v) => set({ duplicates: v })}
          />
          <ToggleSetting
            label="Include NULL keys"
            checked={draft.nulls}
            onChange={(v) => set({ nulls: v })}
          />
          {draft.nulls && (
            <ToggleSetting
              label="NULL equals NULL"
              checked={draft.nullsEqual}
              onChange={(v) => set({ nullsEqual: v })}
            />
          )}
        </div>
      </details>
      <button className="button secondary">Apply</button>
      <JoinPreview draft={draft} />
    </form>
  );
};
