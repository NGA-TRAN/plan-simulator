import { aggregateModeName } from "../../../core/aggregate.ts";
import { RIDE_GROUP_KEYS } from "../../../core/stationExamples.ts";
import type {
  AggregateRow,
  createAggregateComparison,
} from "../../../core/aggregate.ts";
import type {
  AggregatePipelineScenario,
  createAggregatePipeline,
} from "../../../core/aggregatePipeline.ts";
import { shadedDataAppearance } from "../../../presentation/colors.ts";
import { AggregatePipelineDiagram } from "./AggregatePipelineDiagram.tsx";
import { AggregateRunCard } from "./AggregateRunCard.tsx";
import {
  aggregateExpression,
  aggregateOrderName,
  aggregatePartitionLabel,
  aggregateView,
} from "./aggregatePresentation.ts";

type AggregatePipeline = ReturnType<typeof createAggregatePipeline>;
type AggregateComparison = ReturnType<typeof createAggregateComparison>;

const SCENARIO_CONTEXT: Record<AggregatePipelineScenario, string> = {
  unordered:
    "Unordered inputs share group keys. Hash brings matching states into 3 disjoint final partitions.",
  "sorted-hash":
    "Partial finishes local groups early. Ordinary hash mixes sorted inputs; Final keeps groups until input ends.",
  "sorted-preserve":
    "Partial finishes local groups early. Hash preserves order by merging sorted streams, so Final can finish groups early too.",
};

/** The connected Partial → Repartition → FinalPartitioned plan. */
export const PipelineScene = ({
  pipeline,
  scenario,
  time,
  onSelect,
}: {
  pipeline: AggregatePipeline;
  scenario: AggregatePipelineScenario;
  time: number;
  onSelect: (rows: AggregateRow[]) => void;
}) => (
  <>
    <p className="aggregate-context">{SCENARIO_CONTEXT[scenario]}</p>
    {pipeline.config.pressure && (
      <p className="aggregate-context">
        Pressure exercise: build the hash table, emit partial states, then clear
        the groups and repeat. Trigger: 2+ groups after a batch.
      </p>
    )}
    <AggregatePipelineDiagram run={pipeline} time={time} onSelect={onSelect} />
  </>
);

export type OrderView = "compare" | ReturnType<typeof aggregateView>;

/** Compare the same input under different ordering guarantees. */
export const OrderComparisonScene = ({
  comparison,
  stations,
  view,
  onViewChange,
  time,
  finished,
  onInspect,
}: {
  comparison: AggregateComparison;
  stations: boolean;
  view: OrderView;
  onViewChange: (view: OrderView) => void;
  time: number;
  finished: boolean;
  onInspect: (rows: AggregateRow[]) => void;
}) => {
  const { config } = comparison;
  const views = [
    { id: "compare" as const, label: "Compare Inputs" },
    ...comparison.runs.map((run) => ({
      id: aggregateView(run),
      label: aggregateOrderName(run),
    })),
  ];
  return (
    <>
      <div className="aggregate-schema">
        <span>
          Execution mode: <strong>{aggregateModeName(config)}</strong> (
          {config.partitions === 1
            ? "one input partition"
            : `${config.partitions} disjoint input partitions`}
          )
        </span>
        <span>
          Group by:{" "}
          <strong>{stations ? RIDE_GROUP_KEYS.join(", ") : "key"}</strong>
        </span>
        <span>
          Aggregation: <strong>{aggregateExpression(config, stations)}</strong>
        </span>
      </div>
      <div className="repartition-viewbar">
        <div
          className="view-selector aggregate-orders"
          role="group"
          aria-label="Comparison view"
        >
          {views.map(({ id, label }) => (
            <button
              key={id}
              aria-pressed={view === id}
              onClick={() => onViewChange(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="aggregate-legend">
        {config.partitions > 1 && (
          <span>Each group belongs to one partition</span>
        )}
        <div className="key-legend">
          {Array.from({ length: config.partitions }, (_, p) => (
            <span key={p}>
              <i
                style={{
                  background: shadedDataAppearance(
                    config.mode === "partial" ? 0 : p,
                    53,
                    55,
                  ).color,
                }}
              />
              {aggregatePartitionLabel(config, p, stations)}
            </span>
          ))}
        </div>
        <span>
          {stations
            ? "Same shade = same pair · time = hour of day"
            : "Shade = group key · light → dark = increasing key"}
        </span>
      </div>
      <section
        className={`aggregate-grid ${view !== "compare" ? "focused" : ""} ${stations ? "station-comparison" : ""}`}
        aria-label="Aggregation comparison"
      >
        {comparison.runs
          .filter((r) => view === "compare" || view === aggregateView(r))
          .map((run) => (
            <AggregateRunCard
              key={aggregateView(run)}
              stations={stations}
              run={run}
              time={time}
              finished={finished}
              totalRows={comparison.totalRows}
              onInspect={onInspect}
            />
          ))}
      </section>
    </>
  );
};
