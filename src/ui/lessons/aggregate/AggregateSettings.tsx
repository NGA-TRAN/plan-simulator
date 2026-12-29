import type { AggregateConfig } from "../../../core/aggregate.ts";
import type { AggregatePipelineScenario } from "../../../core/aggregatePipeline.ts";
import type { AggregateExample } from "./AggregateExamples.tsx";

export const AggregateSettings = ({
  example,
  pipelineScenario,
  draft,
  onChange,
  onApply,
}: {
  example: AggregateExample;
  pipelineScenario: AggregatePipelineScenario;
  draft: AggregateConfig;
  onChange: (draft: AggregateConfig) => void;
  onApply: (config: AggregateConfig) => void;
}) => (
  <form
    className="aggregate-settings"
    onSubmit={(e) => {
      e.preventDefault();
      onApply(draft);
    }}
  >
    <label>
      Function
      <select
        aria-label="Function"
        value={draft.fn}
        onChange={(e) =>
          onChange({
            ...draft,
            fn: e.target.value as AggregateConfig["fn"],
          })
        }
      >
        <option>SUM</option>
        <option>AVG</option>
      </select>
    </label>
    <label>
      Input partitions
      <select
        aria-label="Input partitions"
        value={draft.partitions}
        disabled={example === "single"}
        onChange={(e) =>
          onChange({ ...draft, partitions: Number(e.target.value) })
        }
      >
        {(example === "single" ? [1] : [2, 3]).map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
    </label>
    <label>
      Rows per batch
      <select
        aria-label="Rows per batch"
        value={draft.rowsPerBatch}
        onChange={(e) =>
          onChange({ ...draft, rowsPerBatch: Number(e.target.value) })
        }
      >
        {[1, 2, 3, 4].map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
    </label>
    {draft.mode === "partial" && pipelineScenario === "unordered" && (
      <label className="aggregate-pressure">
        <input
          type="checkbox"
          checked={draft.pressure}
          onChange={(e) => onChange({ ...draft, pressure: e.target.checked })}
        />{" "}
        Simulate memory pressure
      </label>
    )}
    <button className="button secondary" type="submit">
      Apply
    </button>
  </form>
);
