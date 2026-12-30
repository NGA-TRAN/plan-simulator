import { DEFAULT_REPARTITION } from "../../../core/repartition.ts";
import type { RepartitionInput } from "../../../core/repartition.ts";

/** Keep number fields editable even when temporarily blank or invalid. */
export type RepartitionDraft = ReturnType<typeof toDraft>;

export const toDraft = (input: RepartitionInput) => ({
  inputs: String(input.inputs),
  batchesPerInput: String(input.batchesPerInput),
  rowsPerBatch: String(input.rowsPerBatch),
  distribution: input.distribution,
});

export const toInput = (draft: RepartitionDraft): RepartitionInput => ({
  inputs: Number(draft.inputs),
  outputs: DEFAULT_REPARTITION.outputs,
  batchesPerInput: Number(draft.batchesPerInput),
  rowsPerBatch: Number(draft.rowsPerBatch),
  distribution: draft.distribution,
});

const COUNT_FIELDS = [
  ["batchesPerInput", "Batches per input", 12],
  ["rowsPerBatch", "Rows per batch", 12],
] as const;

export const RepartitionSettings = ({
  draft,
  error,
  onChange,
}: {
  draft: RepartitionDraft;
  error: string;
  onChange: (draft: RepartitionDraft) => void;
}) => (
  <>
    <form
      className="repartition-settings"
      noValidate
      onSubmit={(e) => e.preventDefault()}
    >
      <label>
        Input partitions
        <select
          value={draft.inputs}
          onChange={(e) => onChange({ ...draft, inputs: e.target.value })}
        >
          {[1, 2, 3].map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
      </label>
      <label>
        Output partitions
        <output>{DEFAULT_REPARTITION.outputs}</output>
      </label>
      {COUNT_FIELDS.map(([key, label, max]) => (
        <label key={key}>
          {label}
          <input
            type="number"
            min="1"
            max={max}
            value={draft[key]}
            onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
          />
        </label>
      ))}
      <label>
        Key distribution
        <select
          value={draft.distribution}
          onChange={(e) =>
            onChange({
              ...draft,
              distribution: e.target.value as RepartitionInput["distribution"],
            })
          }
        >
          <option value="even">Even keys</option>
          <option value="mostly-a">Mostly A (75%)</option>
        </select>
      </label>
    </form>
    {error && (
      <p className="error" role="alert">
        {error} Showing the last valid settings.
      </p>
    )}
  </>
);
