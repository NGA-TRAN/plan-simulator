import { useState, type ReactNode } from "react";
import {
  buildWindowAggRun,
  DEFAULT_WINDOW_AGG,
  modeSpec,
  WINDOW_MODES,
  type WindowAggConfig,
  type WindowModeId,
} from "../../../core/windowAggRecording.ts";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { WindowAggInspector, WindowAggScene } from "./WindowAggScene.tsx";

const guide = (
  <>
    <h2>Read each partition from bottom to top</h2>
    <p>
      Follow each physical partition upward from upstream input batches below
      the operator, into the partition buffer inside, and out to the returned
      batches above. Select any batch or press Enter or Space while it has focus
      to inspect its rows.
    </p>
    <h3>1. Why WindowAggExec waits for input EOF</h3>
    <p>
      WindowAggExec runs when a window frame extends to UNBOUNDED FOLLOWING,
      such as SUM(amount) OVER (PARTITION BY dept), or when a function requires
      the full partition row count upfront, such as NTILE(2). Because later
      batches can still belong to the same partition group, WindowAggStream
      appends every incoming batch to an in-memory vector until the input stream
      ends.
    </p>
    <h3>2. One combined output batch per physical partition</h3>
    <p>
      When input ends, WindowAggExec concatenates all buffered batches in that
      partition, splits contiguous PARTITION BY groups, evaluates the window
      expression for each group, appends the new column, and emits one combined
      RecordBatch. With two partitions on PARTITION BY dept, DataFusion hash
      partitions by dept so each lane buffers and emits independently.
    </p>
    <h3>3. Compare with BoundedWindowAggExec</h3>
    <p>
      Switch the Window function control to the running SUM, ROW_NUMBER, or RANK
      options to run BoundedWindowAggExec over the same six rows. Because those
      frames stay bounded at CURRENT ROW, DataFusion streams output batches as
      inputs arrive and clears emitted rows from the buffer.
    </p>
    <p>
      All batches, stream ends, and window values are recorded from DataFusion
      56.0.0 WASM. Display spacing illustrates the execution sequence and does
      not measure compute latency or memory allocation.
    </p>
  </>
);

export const WindowAggLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_WINDOW_AGG);
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildWindowAggRun);

  const apply = (next: WindowAggConfig) => {
    const spec = modeSpec(next.mode);
    const normalized: WindowAggConfig = {
      mode: next.mode,
      partitions: spec.partitioned ? next.partitions : 1,
    };
    setDraft(normalized);
    setConfig(normalized);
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
  const draftSpec = modeSpec(draft.mode);
  const isBlocking = run.operator === "WindowAggExec";

  return (
    <OperatorFrame
      key={JSON.stringify(config)}
      picker={picker}
      operator={run.operator}
      title={
        isBlocking
          ? "Buffer a full partition before computing window values"
          : "Stream window values as input batches arrive"
      }
      subtitle={
        isBlocking
          ? "WindowAggExec holds every input batch in a physical partition until input EOF, then computes and returns one combined batch."
          : "BoundedWindowAggExec evaluates bounded frames incrementally and returns rows before the input stream ends."
      }
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded batches and stream ends · Illustrative timing`}
      onDefault={() => apply(DEFAULT_WINDOW_AGG)}
      settings={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <SelectSetting
            label="Window function"
            value={draft.mode}
            options={WINDOW_MODES.map((m) => ({
              value: m.id,
              label: m.label,
            }))}
            onChange={(value) => {
              const mode = value as WindowModeId;
              const spec = modeSpec(mode);
              setDraft({
                mode,
                partitions: spec.partitioned ? draft.partitions : 1,
              });
            }}
          />
          {draftSpec.partitioned && (
            <SelectSetting
              label="Partitions"
              value={draft.partitions}
              options={[1, 2]}
              onChange={(value) =>
                setDraft({ ...draft, partitions: Number(value) })
              }
            />
          )}
          <button className="button secondary">Apply</button>
        </form>
      }
      guide={guide}
      inspector={(time) => <WindowAggInspector run={run} time={time} />}
    >
      {(time, inspect) => (
        <WindowAggScene run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
