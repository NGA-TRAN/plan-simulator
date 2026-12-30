import {
  AGGREGATE_FUNCTIONS,
  type AggregateConfig,
} from "../../../core/aggregate.ts";
import type { AggregatePipelineScenario } from "../../../core/aggregatePipeline.ts";
import type { AggregateExample } from "./AggregateExamples.tsx";

export const AggregateSettings = ({
  example,
  pipelineScenario,
  config,
  onChange,
}: {
  example: AggregateExample;
  pipelineScenario: AggregatePipelineScenario;
  config: AggregateConfig;
  onChange: (config: AggregateConfig) => void;
}) => (
  <form className="aggregate-settings" onSubmit={(e) => e.preventDefault()}>
    <label>
      Function
      <select
        aria-label="Function"
        value={config.fn}
        onChange={(e) =>
          onChange({
            ...config,
            fn: e.target.value as AggregateConfig["fn"],
          })
        }
      >
        {AGGREGATE_FUNCTIONS.map((fn) => (
          <option key={fn}>{fn}</option>
        ))}
      </select>
    </label>
    <label>
      Input partitions
      <select
        aria-label="Input partitions"
        value={config.partitions}
        disabled={example === "single"}
        onChange={(e) =>
          onChange({ ...config, partitions: Number(e.target.value) })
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
        value={config.rowsPerBatch}
        onChange={(e) =>
          onChange({ ...config, rowsPerBatch: Number(e.target.value) })
        }
      >
        {[1, 2, 3, 4].map((n) => (
          <option key={n}>{n}</option>
        ))}
      </select>
    </label>
    {config.mode === "partial" && pipelineScenario === "unordered" && (
      <label className="aggregate-pressure">
        <input
          type="checkbox"
          checked={config.pressure}
          onChange={(e) => onChange({ ...config, pressure: e.target.checked })}
        />{" "}
        Simulate memory pressure
      </label>
    )}
  </form>
);
