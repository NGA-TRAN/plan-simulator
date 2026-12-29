import { useState } from "react";
import { SelectSetting } from "./OperatorFrame.tsx";

const presets = [1, 2, 3, 4, 5, 10];

// The largest teaching sort has 6 batches of 4 rows. SQL LIMIT 0 can remove
// the operator altogether; only explicitly constructed limits offer zero.
export const FetchSetting = ({
  value,
  onChange,
  allowAll = true,
  allowZero = false,
}: {
  value: number | null;
  onChange: (fetch: number | null) => void;
  allowAll?: boolean;
  allowZero?: boolean;
}) => {
  const [editing, setEditing] = useState(false);
  const counts = allowZero ? [0, ...presets] : presets;
  const custom = value !== null && (editing || !counts.includes(value));
  return (
    <>
      <SelectSetting
        label="Fetch"
        value={custom ? "custom" : (value ?? "all")}
        options={[
          ...(allowAll ? [{ value: "all", label: "All rows" }] : []),
          ...counts.map((n) => ({ value: String(n), label: `First ${n}` })),
          { value: "custom", label: "Custom" },
        ]}
        onChange={(v) => {
          setEditing(v === "custom");
          onChange(
            v === "custom" ? (value ?? 3) : v === "all" ? null : Number(v),
          );
        }}
      />
      {custom && (
        <label>
          Rows to fetch
          <input
            type="number"
            min={allowZero ? 0 : 1}
            max={24}
            required
            defaultValue={value}
            onChange={(e) => {
              if (e.target.validity.valid) onChange(e.target.valueAsNumber);
            }}
          />
        </label>
      )}
    </>
  );
};
