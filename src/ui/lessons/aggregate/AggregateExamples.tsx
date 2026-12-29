import type { AggregatePipelineScenario } from "../../../core/aggregatePipeline.ts";

export type AggregateExample = "single" | "single-partitioned" | "pipeline";

const EXAMPLES = [
  { id: "single", name: "Single", detail: "1 input · rows → values" },
  {
    id: "single-partitioned",
    name: "SinglePartitioned",
    detail: "Disjoint inputs · rows → values",
  },
  {
    id: "pipeline",
    name: "Partial + Repartition + FinalPartitioned",
    detail: "Overlapping inputs · hash by group key",
  },
] as const;

const PIPELINE_SCENARIOS = [
  ["unordered", "Unordered input"],
  ["sorted-hash", "Sorted input · ordinary hash"],
  ["sorted-preserve", "Sorted input · preserve order"],
] as const;

/** The example tabs, plus the scenario tabs when the pipeline is selected. */
export const AggregateExamples = ({
  example,
  onExampleChange,
  pipelineScenario,
  onPipelineScenarioChange,
}: {
  example: AggregateExample;
  onExampleChange: (example: AggregateExample) => void;
  pipelineScenario: AggregatePipelineScenario;
  onPipelineScenarioChange: (scenario: AggregatePipelineScenario) => void;
}) => (
  <>
    <div
      className="aggregate-stage-selector view-selector"
      role="group"
      aria-label="Aggregation examples"
    >
      {EXAMPLES.map(({ id, name, detail }) => (
        <button
          key={id}
          aria-label={name}
          aria-pressed={example === id}
          onClick={() => onExampleChange(id)}
        >
          <strong>{name}</strong>
          <span>{detail}</span>
        </button>
      ))}
    </div>
    {example === "pipeline" && (
      <div
        className="pipeline-scenarios view-selector"
        role="group"
        aria-label="Pipeline scenarios"
      >
        {PIPELINE_SCENARIOS.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={pipelineScenario === id}
            onClick={() => onPipelineScenarioChange(id)}
          >
            {label}
          </button>
        ))}
      </div>
    )}
  </>
);
