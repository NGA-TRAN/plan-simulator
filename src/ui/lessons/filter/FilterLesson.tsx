import { useState, type ReactNode } from "react";
import {
  buildFilterRun,
  COMPARISONS,
  DEFAULT_FILTER,
  type FilterConfig,
} from "../../../core/filter.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { FilterDiagram } from "./FilterDiagram.tsx";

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
    <h3>2. Watch for a return</h3>
    <p>
      A match need not come out immediately. DataFusion can combine matches from
      different input batches in the same partition. Here the target is three
      rows. A batch with no matches contributes nothing. Remaining matches are
      flushed when input ends.
    </p>
    <h3>3. Compare partitions</h3>
    <p>
      With the defaults, P0 keeps R2 but its next batch has no matches. P1
      returns three rows right away. Try one partition: R2, R7 and R8 now leave
      together. No row changes partition during filtering.
    </p>
    <p>
      The batches come from DataFusion. The truth labels explain this predicate;
      the animation does not measure how long evaluation took.
    </p>
  </>
);

export const FilterLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_FILTER);
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildFilterRun);
  const apply = (next: FilterConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };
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
      modelNote={`DataFusion ${run.version ?? "(version unknown)"} · Synthetic input · Recorded batches, illustrative timing and partition overlap`}
      onDefault={() => apply(DEFAULT_FILTER)}
      settings={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <SelectSetting
            label="Partitions"
            value={draft.partitions}
            options={[1, 2]}
            onChange={(value) =>
              setDraft({ ...draft, partitions: Number(value) })
            }
          />
          <SelectSetting
            label="Compare amount"
            value={draft.comparison}
            options={COMPARISONS}
            onChange={(value) =>
              setDraft({
                ...draft,
                comparison: value as FilterConfig["comparison"],
              })
            }
          />
          {draft.comparison !== "IS NULL" && (
            <SelectSetting
              label="Threshold"
              value={draft.threshold}
              options={[0, 10, 15, 20, 25, 30, 40, 50, 60]}
              onChange={(value) =>
                setDraft({ ...draft, threshold: Number(value) })
              }
            />
          )}
          <button className="button secondary">Apply</button>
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
