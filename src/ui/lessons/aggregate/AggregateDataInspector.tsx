import {
  aggregateModeName,
  aggregateSnapshot,
} from "../../../core/aggregate.ts";
import { RIDE_GROUP_KEYS } from "../../../core/stationExamples.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import type {
  AggregateConfig,
  AggregateRow,
  AggregateRun,
} from "../../../core/aggregate.ts";
import {
  aggregateKeyLabel,
  aggregateOrderName,
  aggregateOutputReason,
  aggregateRowLabel,
  aggregateView,
  groupLabel,
  rideCells,
  RIDE_KEY,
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
                  `${aggregateKeyLabel(g.key)}: ${groupLabel(g, fn, true)}`,
              )
              .join("; ") || "none"}
          </p>
          <p>
            Output:{" "}
            {state.outputs[p].map(aggregateRowLabel).join("; ") || "none"}
          </p>
          {state.outputs[p].length > 0 && (
            <details>
              <summary>Output batches and source rows</summary>
              {run.events
                .filter(
                  (e) =>
                    e.partition === p && e.at <= time && e.kind === "output",
                )
                .map((e) => (
                  <p key={e.sequence}>
                    {e.at}u · {aggregateOutputReason(run, e.reason)}:{" "}
                    {e
                      .rows!.map(
                        (row) =>
                          `${aggregateRowLabel(row)} ← ${row.lineage.join(", ")}`,
                      )
                      .join("; ")}
                  </p>
                ))}
            </details>
          )}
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
    {rows[0]?.key.startsWith("[") ? (
      <DataTable
        columns={[
          ...RIDE_GROUP_KEYS,
          ...(rows[0].kind === "value" ? ["count"] : []),
          "source rows",
        ]}
        rows={rows.map((row) => {
          const [stationID, time] = rideCells(row.key);
          return {
            stationID,
            time,
            count: row.kind === "value" ? row.value : undefined,
            "source rows": row.lineage.join(", "),
          };
        })}
      />
    ) : (
      <p>{rows.map(aggregateRowLabel).join(" / ")}</p>
    )}
    <p className="row-id-list">
      Contributing raw rows: {rows.flatMap((r) => r.lineage).join(", ")}
    </p>
  </div>
);

/** Every run's input, active groups and output at the current time. */
export const AggregateDataInspector = ({
  runs,
  isPipeline,
  stations,
  fn,
  time,
}: {
  runs: AggregateRun[];
  isPipeline: boolean;
  stations: boolean;
  fn: AggregateConfig["fn"];
  time: number;
}) => (
  <div className="aggregate-data">
    <h2>Input, active state and output</h2>
    {stations && (
      <p>GROUP BY {RIDE_KEY} · COUNT(*) counts rides for each pair.</p>
    )}
    {runs.map((run) => (
      <RunData
        key={`${run.config.mode}-${aggregateView(run)}`}
        run={run}
        title={
          isPipeline ? aggregateModeName(run.config) : aggregateOrderName(run)
        }
        fn={fn}
        time={time}
      />
    ))}
  </div>
);
