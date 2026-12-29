import { aggregateModeName } from "../../../core/aggregate.ts";
import type {
  AggregateConfig,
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
import { aggregatePartitionLabel } from "./aggregatePresentation.ts";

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

export type OrderView = "compare" | "unordered" | "sorted" | "clustered";

const ORDER_VIEWS: [OrderView, string][] = [
  ["compare", "Compare"],
  ["unordered", "Unordered"],
  ["sorted", "Sorted"],
  ["clustered", "Clustered"],
];

const SCHEMA: Record<AggregateConfig["mode"], string> = {
  final: "Partial states → values",
  partial: "Raw rows → partial states",
  single: "Raw rows → values",
};

const partitioningNote = (config: AggregateConfig) => {
  if (config.mode === "partial")
    return "Same keys in each input · local group state";
  if (config.partitions > 1)
    return "Key-partitioned input · groups never cross partitions";
  return "One input partition · all groups together";
};

/** The same input in unordered, sorted and clustered order, side by side or
 * one at a time.
 */
export const OrderComparisonScene = ({
  comparison,
  config,
  view,
  onViewChange,
  time,
  finished,
  onInspect,
}: {
  comparison: AggregateComparison;
  config: AggregateConfig;
  view: OrderView;
  onViewChange: (view: OrderView) => void;
  time: number;
  finished: boolean;
  onInspect: (rows: AggregateRow[]) => void;
}) => (
  <>
    <div className="repartition-viewbar">
      <div className="view-selector" role="group" aria-label="Comparison view">
        {ORDER_VIEWS.map(([v, label]) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => onViewChange(v)}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="aggregate-schema">
        {aggregateModeName(config)} · {SCHEMA[config.mode]}
      </span>
    </div>
    <div className="aggregate-legend">
      <span>{partitioningNote(config)}</span>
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
            {aggregatePartitionLabel(config, p)}
          </span>
        ))}
      </div>
      <span>Shade = group key · light → dark = increasing key</span>
    </div>
    <section
      className={`aggregate-grid ${view !== "compare" ? "focused" : ""}`}
      aria-label="Aggregation comparison"
    >
      {comparison.runs
        .filter((r) => view === "compare" || view === r.order)
        .map((run) => (
          <AggregateRunCard
            key={run.order}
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
