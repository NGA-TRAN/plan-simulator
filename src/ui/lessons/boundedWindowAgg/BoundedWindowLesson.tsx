import { useState, type ReactNode } from "react";
import {
  buildBoundedWindowRun,
  DEFAULT_BOUNDED_WINDOW,
  FRAME_SPECS,
  WINDOW_FRAMES,
  type BoundedWindowConfig,
  type WindowFrameKind,
} from "../../../core/boundedWindowAggRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { BoundedWindowDiagram } from "./BoundedWindowDiagram.tsx";

const FRAME_OPTIONS = WINDOW_FRAMES.map((value) => ({
  value,
  label: FRAME_SPECS[value].label,
}));

export const BoundedWindowLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState<BoundedWindowConfig>(
    DEFAULT_BOUNDED_WINDOW,
  );
  const [draft, setDraft] = useState<BoundedWindowConfig>(config);
  const result = useDataFusionRun(config, buildBoundedWindowRun);
  const apply = (next: BoundedWindowConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };

  if (!("run" in result)) {
    return (
      <main className="app-shell">
        {picker}
        <p role="status">
          {"error" in result ? result.error : "Loading DataFusion…"}
        </p>
      </main>
    );
  }

  const { run } = result;
  return (
    <OperatorFrame
      key={JSON.stringify(config)}
      picker={picker}
      operator="BoundedWindowAggExec"
      title="Incremental window aggregation over sorted input"
      subtitle="Compute sliding and running window sums as sorted batches arrive, emitting completed rows before end of input."
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded batches and stream ends · Illustrative timing and retained-state summary`}
      onDefault={() => apply(DEFAULT_BOUNDED_WINDOW)}
      settings={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <SelectSetting
            label="Window frame"
            value={draft.frame}
            options={FRAME_OPTIONS}
            onChange={(value) =>
              setDraft({ ...draft, frame: value as WindowFrameKind })
            }
          />
          <SelectSetting
            label="Partitions"
            value={draft.partitions}
            options={[1, 2]}
            onChange={(value) =>
              setDraft({ ...draft, partitions: Number(value) as 1 | 2 })
            }
          />
          <button className="button secondary">Apply</button>
        </form>
      }
      guide={
        <>
          <h2>Reading the flow from bottom to top</h2>
          <p>
            Upstream SortExec supplies batches ordered by group and timestamp.
            Follow each partition upward from pending sorted batches through the
            evaluation table and bounded state strip to the emitted batches
            above. Select any batch to inspect its rows. Open Inspect data to
            view full input and output history.
          </p>
          <h3>Incremental output before end of input</h3>
          <p>
            With 2 preceding to current, every row has its complete window frame
            as soon as its batch arrives. BoundedWindowAggExec appends the
            computed win_sum column and emits the batch immediately. It keeps
            only the last two rows of the active group for the next batch and
            drops earlier rows.
          </p>
          <h3>Running sums and lookahead frames</h3>
          <p>
            Switch to Running sum to compute an unbounded preceding total. The
            operator still streams every batch immediately and retains only the
            running accumulator for the active group. Switch to 1 preceding to 1
            following to see lookahead buffering. Rows whose following neighbor
            has not arrived stay buffered until the next batch arrives, a new
            group closes the previous group, or input ends.
          </p>
          <h3>Partition groups and parallel lanes</h3>
          <p>
            Because input is sorted by group, seeing row B1 proves group A is
            finished. BoundedWindowAggExec closes group A and drops its state
            right away. Row B2 has a NULL val, which SUM ignores. Switch to 2
            partitions to run hash-partitioned groups in parallel lanes with
            independent state.
          </p>
          <h3>Recorded query</h3>
          <p>
            <code>{run.sql}</code>
          </p>
          <p>
            Input batches, output batches, and stream ends come directly from
            DataFusion 56.0.0. The retained-state strip summarizes the operator
            pruning contract. Playback timing is illustrative and leaves
            recorded values unchanged.
          </p>
        </>
      }
      inspector={(time) => {
        const snapshot = lessonSnapshot(run, time);
        return (
          <>
            <h2>{run.frameClause}</h2>
            <p>
              <code>{run.sql}</code>
            </p>
            {snapshot.lanes.map((lane, p) => (
              <section key={p}>
                <h3>P{p} · Received sorted input</h3>
                <DataTable
                  columns={["batch", "id", "grp", "ts", "val"]}
                  rows={lane.input.flatMap((batch, b) =>
                    batch.map((row) => ({ batch: b + 1, ...row })),
                  )}
                />
                <h3>P{p} · Emitted output</h3>
                <DataTable
                  columns={["batch", "id", "grp", "ts", "val", "frame", "sum"]}
                  rows={lane.output.flatMap((batch, b) =>
                    batch.map((row) => ({
                      batch: b + 1,
                      id: row.id,
                      grp: row.grp,
                      ts: row.ts,
                      val: row.val,
                      frame: row.frameIds.join(", "),
                      sum: row.winSum,
                    })),
                  )}
                />
              </section>
            ))}
          </>
        );
      }}
    >
      {(time, inspect) => (
        <BoundedWindowDiagram run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
