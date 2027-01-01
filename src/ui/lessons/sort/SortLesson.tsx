import { useState } from "react";
import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { sortMilestones } from "../../../core/orderingMilestones.ts";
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
      title="When can SortExec skip sorting?"
      subtitle={
        run.inputOrdered
          ? "Each partition guarantees the requested order. SortExec can return the first batch immediately."
          : run.fetch === null
            ? "Without an ordering guarantee, each partition holds all its rows until its own input ends."
            : `Each partition keeps up to ${run.fetch} candidates. A better row could arrive in the last batch.`
      }
      run={run}
      milestones={sortMilestones(run)}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded batches · Illustrative timing${run.inputOrdered ? " · Order declared on the scan after planning" : " · Inferred row counts inside SortExec"}`}
      onDefault={() => setConfig({ ...DEFAULT_SORT_LESSON })}
      settings={
        <SortSettings config={config} onChange={setConfig} showInputOrder />
      }
      guide={<SortGuide />}
      inspector={(time) => (
        <>
          <h2>Recorded input batches</h2>
          {run.lanes.map((lane, p) => (
            <section key={p}>
              <h3>P{p} · Input</h3>
              <SortRowsTable
                rows={lane.input.flatMap((f) => f.rows)}
                lane={lane}
              />
              {lane.unrequested > 0 && (
                <p>Upstream batches not requested: {lane.unrequested}</p>
              )}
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
