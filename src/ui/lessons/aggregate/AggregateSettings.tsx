import {
  AGGREGATE_FUNCTIONS,
  type AggregateConfig,
} from "../../../core/aggregate.ts";
import type { AggregatePipelineScenario } from "../../../core/aggregatePipeline.ts";
import { RIDE_GROUP_KEYS } from "../../../core/stationExamples.ts";
import type { AggregateExample } from "./AggregateExamples.tsx";

export const AggregateSettings = ({
  example,
  pipelineScenario,
  config,
  onChange,
  stations,
  onStationsChange,
  stationTarget,
  onStationTargetChange,
}: {
  example: AggregateExample;
  pipelineScenario: AggregatePipelineScenario;
  config: AggregateConfig;
  onChange: (config: AggregateConfig) => void;
  stations: boolean;
  onStationsChange: (enabled: boolean) => void;
  stationTarget: number;
  onStationTargetChange: (target: number) => void;
}) => (
  <form className="aggregate-settings" onSubmit={(e) => e.preventDefault()}>
    {example !== "pipeline" && (
      <label>
        Group by
        <select
          aria-label="Group by"
          value={stations ? "stations" : "letters"}
          onChange={(e) => onStationsChange(e.target.value === "stations")}
        >
          <option value="stations">{RIDE_GROUP_KEYS.join(", ")}</option>
          <option value="letters">Letter key</option>
        </select>
      </label>
    )}
    <label>
      Function
      <select
        aria-label="Function"
        value={stations ? "COUNT" : config.fn}
        disabled={stations}
        onChange={(e) =>
          onChange({
            ...config,
            fn: e.target.value as AggregateConfig["fn"],
          })
        }
      >
        {(stations ? ["COUNT"] : AGGREGATE_FUNCTIONS).map((fn) => (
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
      {stations ? "Output batch target" : "Rows per batch"}
      <select
        aria-label={stations ? "Output batch target" : "Rows per batch"}
        value={stations ? stationTarget : config.rowsPerBatch}
        onChange={(e) =>
          stations
            ? onStationTargetChange(Number(e.target.value))
            : onChange({ ...config, rowsPerBatch: Number(e.target.value) })
        }
      >
        {(stations ? [2, 4] : [1, 2, 3, 4]).map((n) => (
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
