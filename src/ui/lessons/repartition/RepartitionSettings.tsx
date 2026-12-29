import { DEFAULT_REPARTITION } from "../../../core/repartition.ts";
import type { RepartitionInput } from "../../../core/repartition.ts";

/** The form's values. Number inputs stay text until Apply, so a field can be
 * cleared while typing.
 */
export type RepartitionDraft = ReturnType<typeof toDraft>;

export const toDraft = (input: RepartitionInput) => ({
  inputs: String(input.inputs),
  batchesPerInput: String(input.batchesPerInput),
  rowsPerBatch: String(input.rowsPerBatch),
  distribution: input.distribution,
});

const toInput = (draft: RepartitionDraft): RepartitionInput => ({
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
  onApply,
}: {
  draft: RepartitionDraft;
  error: string;
  onChange: (draft: RepartitionDraft) => void;
  onApply: (input: RepartitionInput) => void;
}) => (
  <>
    <form
      className="repartition-settings"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onApply(toInput(draft));
      }}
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
      <button className="button secondary" type="submit">
        Apply
      </button>
    </form>
    {error && (
      <p className="error" role="alert">
        {error}
      </p>
    )}
  </>
);
