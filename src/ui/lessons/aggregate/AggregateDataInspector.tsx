import {
  aggregateModeName,
  aggregateSnapshot,
} from "../../../core/aggregate.ts";
import type {
  AggregateConfig,
  AggregateRow,
  AggregateRun,
} from "../../../core/aggregate.ts";
import {
  aggregateOrderName,
  aggregateRowLabel,
} from "./aggregatePresentation.ts";

const RunData = ({
  run,
  title,
  fn,
  time,
}: {
  run: AggregateRun;
  title: string;
  fn: AggregateConfig["fn"];
  time: number;
}) => {
  const state = aggregateSnapshot(run, time);
  return (
    <section>
      <h3>{title}</h3>
      {run.inputs.map((batches, p) => (
        <div className="aggregate-data-partition" key={p}>
          <strong>Partition {p}</strong>
          <p>
            Input:{" "}
            {batches
              .map((b) => `[${b.rows.map(aggregateRowLabel).join("; ")}]`)
              .join(" → ") || "empty"}
          </p>
          <p>
            Active:{" "}
            {state.groups[p]
              .map(
                (g) =>
                  `${g.key}: sum ${g.sum}${fn === "AVG" ? `, count ${g.count}` : ""}`,
              )
              .join("; ") || "none"}
          </p>
          <p>
            Output:{" "}
            {state.outputs[p].map(aggregateRowLabel).join("; ") || "none"}
          </p>
        </div>
      ))}
      <p className="row-id-list">
        Recent events:{" "}
        {run.events
          .filter((e) => e.at <= time && e.kind !== "groups")
          .slice(-5)
          .map(
            (e) =>
              `${e.at}u P${e.partition} ${e.kind}${e.reason ? ` (${e.reason})` : ""}`,
          )
          .join(" · ") || "not started"}
      </p>
    </section>
  );
};

/** One batch's rows and the raw rows that contributed to them. */
export const SelectedBatch = ({ rows }: { rows: AggregateRow[] }) => (
  <div className="aggregate-data">
    <h2>Selected batch</h2>
    <p>{rows.map(aggregateRowLabel).join(" / ")}</p>
    <p className="row-id-list">
      Contributing raw rows: {rows.flatMap((r) => r.lineage).join(", ")}
    </p>
  </div>
);

/** Every run's input, active groups and output at the current time. */
export const AggregateDataInspector = ({
  runs,
  isPipeline,
  fn,
  time,
}: {
  runs: AggregateRun[];
  isPipeline: boolean;
  fn: AggregateConfig["fn"];
  time: number;
}) => (
  <div className="aggregate-data">
    <h2>Input, active state and output</h2>
    {runs.map((run) => (
      <RunData
        key={`${run.config.mode}-${run.order}`}
        run={run}
        title={
          isPipeline
            ? aggregateModeName(run.config)
            : aggregateOrderName(run.order)
        }
        fn={fn}
        time={time}
      />
    ))}
  </div>
);
