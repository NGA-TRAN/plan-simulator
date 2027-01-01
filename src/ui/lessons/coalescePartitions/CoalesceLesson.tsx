import { useState, type ReactNode } from "react";
import {
  buildCoalesceRun,
  DEFAULT_COALESCE,
} from "../../../core/coalescePartitionsRecording.ts";
import { coalesceMilestones } from "../../../core/streamMilestones.ts";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { CoalesceInspector, CoalesceScene } from "./CoalesceScene.tsx";

export const CoalesceLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_COALESCE);
  const result = useDataFusionRun(config, buildCoalesceRun);
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  return (
    <OperatorFrame
      picker={picker}
      operator="CoalescePartitionsExec"
      title="How do several partitions become one stream?"
      subtitle="Any ready partition can send a whole batch. The gather doesn’t combine small batches or sort rows."
      run={run}
      milestones={coalesceMilestones(run)}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded browser batches and stream ends · Illustrative timing`}
      onDefault={() => setConfig({ ...DEFAULT_COALESCE })}
      settings={
        <form onSubmit={(e) => e.preventDefault()}>
          <SelectSetting
            label="Partitions"
            value={config.partitions}
            options={[2, 3, 4]}
            onChange={(v) => setConfig({ ...config, partitions: Number(v) })}
          />
          <SelectSetting
            label="Fetch"
            value={config.fetch ?? "all"}
            options={[
              { value: "all", label: "All rows" },
              { value: "4", label: "First 4" },
              { value: "5", label: "First 5" },
            ]}
            onChange={(v) =>
              setConfig({
                ...config,
                fetch: v === "all" ? null : v === "4" ? 4 : 5,
              })
            }
          />
        </form>
      }
      guide={
        <>
          <h2>One output, no sorting</h2>
          <p>
            An ordered merge (SortPreservingMergeExec) compares the first
            available row from each input. This gather can return a batch before
            the other inputs supply a single row.
          </p>
          <h3>Follow the returned IDs</h3>
          <p>
            In the default run, P2 sends [11] as its own batch. P0’s [4, 5]
            follows. The drop from 11 to 4 shows why one output doesn’t mean
            sorted output.
          </p>
          <p>
            Click a batch or press Enter or Space to inspect it. From shows its
            source, not a SQL column. Scroll sideways to see all inputs. Try
            four partitions: only an end confirms P3 is empty.
          </p>
          <h3>Fetch counts rows across all inputs</h3>
          <p>
            First 4 cuts the second batch short in this run. First 5 fits
            exactly. On the next poll DataFusion can read another input batch
            before checking that the limit was met. Those rows never appear in
            the output. An input without a recorded end may still have data.
          </p>
          <h3>What was recorded?</h3>
          <p>
            <code>{run.sql}</code>
          </p>
          <p>
            {config.fetch === null
              ? "The window function requests one stream. This view stops before the window."
              : "DataFusion applies the limit at the gather and also pushes it into the source."}{" "}
            Each settings change records a fresh query.
          </p>
          <p>
            The browser polls streams cooperatively. Native DataFusion runs
            input tasks feeding a shared channel. Neither promises round-robin
            delivery. Without ORDER BY even the rows selected by LIMIT can
            differ. Motion explains the recorded sequence, not worker placement
            or elapsed time.
          </p>
        </>
      }
      inspector={(time) => <CoalesceInspector run={run} time={time} />}
    >
      {(time, inspect) => (
        <CoalesceScene run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
