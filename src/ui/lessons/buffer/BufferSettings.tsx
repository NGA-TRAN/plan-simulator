import type { BufferConfig } from "../../../core/buffer.ts";
import { SelectSetting } from "../../common/OperatorFrame.tsx";

const NUMERIC_SETTINGS = [
  ["capacity", "Queue capacity (B)", [0, 32, 64, 128, 192, 384]],
  ["batchBytes", "Bytes per batch", [64, 128, 256]],
  ["partitions", "Partitions", [1, 2, 3]],
  ["producerDelay", "Producer interval", [1, 2, 4]],
  ["consumerDelay", "Consumer interval", [1, 2, 4, 6]],
  ["consumerStart", "Consumer starts at", [0, 3, 6, 10]],
] as const;

export const BufferSettings = ({
  draft,
  onChange,
  onApply,
}: {
  draft: BufferConfig;
  onChange: (draft: BufferConfig) => void;
  onApply: () => void;
}) => (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      onApply();
    }}
  >
    {NUMERIC_SETTINGS.map(([key, label, options]) => (
      <SelectSetting
        key={key}
        label={label}
        value={draft[key]}
        options={options}
        onChange={(v) => onChange({ ...draft, [key]: Number(v) })}
      />
    ))}
    <button className="button secondary">Apply</button>
  </form>
);
