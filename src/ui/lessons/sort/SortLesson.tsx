import { useState } from "react";
import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  buildSortRun,
  DEFAULT_SORT_LESSON,
} from "../../../core/sortRecording.ts";
import { OperatorFrame } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { SortGuide } from "./SortGuide.tsx";
import { SortRowsTable, SortScene, SortedRows } from "./SortScene.tsx";
import { SortSettings } from "./SortSettings.tsx";

export const SortLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_SORT_LESSON);
  const result = useDataFusionRun(config, buildSortRun);
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  return (
    <OperatorFrame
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
      onDefault={() => setConfig({ ...DEFAULT_SORT_LESSON })}
      settings={<SortSettings config={config} onChange={setConfig} />}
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
