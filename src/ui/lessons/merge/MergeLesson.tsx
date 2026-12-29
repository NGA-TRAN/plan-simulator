import { useState, type ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  buildMergeRun,
  DEFAULT_MERGE,
  MAX_MERGE_ROWS,
  type MergeConfig,
} from "../../../core/sortPreservingMergeRecording.ts";
import { FetchSetting } from "../../common/FetchSetting.tsx";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { SortSettings } from "../sort/SortSettings.tsx";
import { MergeGuide } from "./MergeGuide.tsx";
import { MergeInspector, MergeScene } from "./MergeScene.tsx";

export const MergeLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_MERGE);
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildMergeRun);
  const apply = (next: MergeConfig) => {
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
      operator="SortPreservingMergeExec"
      title="How do sorted partitions become one ordered stream?"
      subtitle={
        !run.limit
          ? "Compare the first unread row in each partition. Only the winning partition advances."
          : run.limit.fetch === null
            ? `Read upward: sort each partition, merge all rows, then skip the first ${run.limit.skip}.`
            : `To skip ${run.limit.skip} and return ${run.limit.fetch}, the merge needs up to ${run.mergeFetch} rows. Each local sort has the same cap.`
      }
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded batches and stream ends · Inferred row choices${run.limit ? " and skips" : ""} · Illustrative timing`}
      onDefault={() => apply(DEFAULT_MERGE)}
      settings={
        <SortSettings
          draft={draft}
          minPartitions={2}
          onChange={(next) => setDraft({ ...draft, ...next })}
          onApply={() => apply(draft)}
        >
          <FetchSetting
            value={draft.fetch}
            onChange={(fetch) => setDraft({ ...draft, fetch })}
          />
          <SelectSetting
            label="Skip"
            value={draft.skip ?? 0}
            options={Array.from({ length: MAX_MERGE_ROWS + 1 }, (_, i) => i)}
            onChange={(v) => setDraft({ ...draft, skip: Number(v) })}
          />
        </SortSettings>
      }
      guide={<MergeGuide />}
      inspector={(time) => <MergeInspector run={run} time={time} />}
    >
      {(time, inspect) => (
        <MergeScene
          run={run}
          state={lessonSnapshot(run, time)}
          time={time}
          inspect={inspect}
        />
      )}
    </OperatorFrame>
  );
};
