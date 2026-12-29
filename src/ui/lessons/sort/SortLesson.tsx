import { useState } from "react";
import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  buildSortRun,
  DEFAULT_SORT_LESSON,
  type SortLessonConfig,
} from "../../../core/sortRecording.ts";
import { FetchSetting } from "../../common/FetchSetting.tsx";
import { OperatorFrame } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { SortGuide } from "./SortGuide.tsx";
import { SortRowsTable, SortScene, SortedRows } from "./SortScene.tsx";
import { SortSettings } from "./SortSettings.tsx";

export const SortLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_SORT_LESSON);
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildSortRun);
  const apply = (next: SortLessonConfig) => {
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
      operator="SortExec"
      title={
        run.fetch === null
          ? "When can a partition start returning rows?"
          : `Which rows make the top ${run.fetch}?`
      }
      subtitle={
        run.fetch === null
          ? "Each partition buffers its own input, then sorts and returns batches without waiting for the others."
          : "Each partition keeps up to K candidates. Watch the inferred decisions, then compare the recorded outputs."
      }
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded batches, ${run.fetch === null ? "illustrative timing and partition overlap" : "inferred candidate decisions and illustrative timing"}`}
      onDefault={() => apply(DEFAULT_SORT_LESSON)}
      settings={
        <SortSettings
          draft={draft}
          onChange={setDraft}
          onApply={() => apply(draft)}
        >
          <FetchSetting
            value={draft.fetch ?? null}
            onChange={(fetch) => setDraft({ ...draft, fetch })}
          />
        </SortSettings>
      }
      guide={<SortGuide fetch={run.fetch} />}
      inspector={(time) => (
        <>
          <h2>Input rows</h2>
          {run.lanes.map((lane, p) => (
            <section key={p}>
              <h3>P{p} · Input</h3>
              <SortRowsTable
                rows={lane.input.flatMap((f) => f.rows)}
                lane={lane}
              />
            </section>
          ))}
          <SortedRows run={run} time={time} />
        </>
      )}
    >
      {(time, inspect) => (
        <SortScene
          run={run}
          config={config}
          state={lessonSnapshot(run, time)}
          time={time}
          inspect={inspect}
        />
      )}
    </OperatorFrame>
  );
};
