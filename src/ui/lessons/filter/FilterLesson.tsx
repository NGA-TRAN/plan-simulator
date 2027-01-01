import { useState, type ReactNode } from "react";
import {
  buildFilterRun,
  COMPARISONS,
  DEFAULT_FILTER,
  type FilterConfig,
} from "../../../core/filter.ts";
import { filterMilestones } from "../../../core/filterMilestones.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { FilterBufferDetails, FilterDiagram } from "./FilterDiagram.tsx";

const guide = (
  <>
    <h2>Read each partition from bottom to top</h2>
    <p>
      One FilterExec processes each partition independently. Follow a column
      upward from its input batches through its latest decision table to the
      returned batches. R2 means the row with id 2. Select a batch to inspect
      its values. Inspect data includes earlier batches that have moved
      offscreen.
    </p>
    <h3>1. Test the whole batch</h3>
    <p>
      FilterExec evaluates the predicate for every row. Only TRUE passes. A
      comparison with NULL is UNKNOWN, so that row also drops out. Try IS NULL
      to keep just the missing amounts.
    </p>
    <h3>2. Follow the output buffer</h3>
    <p>
      A dashed buffer holds matches across input batches in one partition. The
      target is three rows. A large group of matches can bypass an empty buffer.
      When input ends, any remaining rows become ready to return. Select the
      buffer to inspect both stages. Only returned batches count toward output.
    </p>
    <h3>3. Compare partitions</h3>
    <p>
      With the defaults, P0 keeps R2 but its next batch has no matches. P1 has
      three matches ready right away. Try one partition at 8u: R2, R7 and R8 are
      ready together while R9 stays buffered.
    </p>
    <p>
      DataFusion supplies the input and returned batches. The decisions, buffer
      contents and timing illustrate how those batches form.
    </p>
  </>
);

export const FilterLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_FILTER);
  const result = useDataFusionRun(config, buildFilterRun);
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  return (
    <OperatorFrame
      picker={picker}
      operator="FilterExec"
      title="Which rows pass the filter?"
      subtitle="Only TRUE passes. Follow 12 rows through the predicate and see when matches leave as batches."
      run={run}
      milestones={filterMilestones(run.events)}
      modelNote={`DataFusion ${run.version ?? "(version unknown)"} · Synthetic input · Recorded batches, modeled buffers and timing`}
      onDefault={() => setConfig({ ...DEFAULT_FILTER })}
      settings={
        <form onSubmit={(e) => e.preventDefault()}>
          <SelectSetting
            label="Partitions"
            value={config.partitions}
            options={[1, 2]}
            onChange={(value) =>
              setConfig({ ...config, partitions: Number(value) })
            }
          />
          <SelectSetting
            label="Compare amount"
            value={config.comparison}
            options={COMPARISONS}
            onChange={(value) =>
              setConfig({
                ...config,
                comparison: value as FilterConfig["comparison"],
              })
            }
          />
          {config.comparison !== "IS NULL" && (
            <SelectSetting
              label="Threshold"
              value={config.threshold}
              options={[0, 10, 15, 20, 25, 30, 40, 50, 60]}
              onChange={(value) =>
                setConfig({ ...config, threshold: Number(value) })
              }
            />
          )}
        </form>
      }
      guide={guide}
      inspector={(time) => (
        <>
          <h2>WHERE {run.predicate}</h2>
          {lessonSnapshot(run, time).lanes.map((lane, p) => (
            <section key={p}>
              <h3>P{p} · Input and decisions</h3>
              <DataTable
                columns={["batch", "id", "amount", "result"]}
                rows={run.inputs[p].flatMap((batch, i) =>
                  batch.map((row, j) => ({
                    batch: i + 1,
                    ...row,
                    result: lane.decisions[i]?.[j] ?? "—",
                  })),
                )}
              />
              <FilterBufferDetails lane={lane} />
              <h3>P{p} · Returned rows</h3>
              <DataTable
                columns={["batch", "id", "amount"]}
                rows={lane.output.flatMap((batch, i) =>
                  batch.map((row) => ({ batch: i + 1, ...row })),
                )}
              />
            </section>
          ))}
        </>
      )}
    >
      {(time, inspect) => (
        <FilterDiagram run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
