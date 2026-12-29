import { useState, type ReactNode } from "react";
import {
  buildCoalesceRun,
  DEFAULT_COALESCE,
  type CoalesceConfig,
} from "../../../core/coalescePartitionsRecording.ts";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { CoalesceInspector, CoalesceScene } from "./CoalesceScene.tsx";

export const CoalesceLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_COALESCE);
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildCoalesceRun);
  const apply = (next: CoalesceConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  return (
    <OperatorFrame
      key={JSON.stringify(config)}
      picker={picker}
      operator="CoalescePartitionsExec"
      title="How do several partitions become one stream?"
      subtitle="Follow a whole batch from any ready input. The output has one partition, but no guaranteed sort order."
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded browser batches and stream ends · Illustrative timing`}
      onDefault={() => apply(DEFAULT_COALESCE)}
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
            options={[2, 3, 4]}
            onChange={(v) => setDraft({ ...draft, partitions: Number(v) })}
          />
          <SelectSetting
            label="Fetch"
            value={draft.fetch ?? "all"}
            options={[
              { value: "all", label: "All rows" },
              { value: "4", label: "First 4" },
              { value: "5", label: "First 5" },
            ]}
            onChange={(v) =>
              setDraft({
                ...draft,
                fetch: v === "all" ? null : v === "4" ? 4 : 5,
              })
            }
          />
          <button className="button secondary">Apply</button>
        </form>
      }
      guide={
        <>
          <h2>One output, no sorting</h2>
          <p>
            Step up from the inputs below. Each table previews a recorded batch,
            not a measured queue. Click it or press Enter or Space to inspect
            it. The color and From label identify the input partition and batch.
            They are not extra SQL columns. On narrow screens, scroll sideways
            to see the outer partitions.
          </p>
          <h3>Watch the IDs</h3>
          <p>
            In the default recording, P0 returns IDs 1, 2, 3 before P1 supplies
            6, 7. IDs 4 and 5 arrive later. Unlike SortPreservingMergeExec, this
            operator does not compare rows or wait for a head from every input.
            It combines streams, not small batches. Try four partitions to see
            P3 confirmed empty only when it ends.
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
            Apply records a fresh query.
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
