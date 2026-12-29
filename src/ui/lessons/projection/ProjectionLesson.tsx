import { useContext, useEffect, useId, useRef, useState } from "react";
import { LessonHost } from "../../common/lessonHost.ts";
import type { ReactNode } from "react";
import type { DataFusion } from "../../../core/datafusionRecording.ts";
import { DEFAULT_PROJECTION } from "../../../core/projection.ts";
import type { ProjectionConfig } from "../../../core/projection.ts";
import {
  projectionQuery,
  projectionRecordingOptions,
  projectionRunFromRecording,
} from "../../../core/projectionRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { MOTION, presentationEnd } from "../../../presentation/motion.ts";
import { DataTable, OperatorFrame } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { ProjectionGuide } from "./ProjectionGuide.tsx";
import { ProjectedRows, ProjectionScene } from "./ProjectionScene.tsx";
import { ProjectionSettings } from "./ProjectionSettings.tsx";
import {
  ProjectionTabs,
  projectionExample,
  projectionTabId,
} from "./ProjectionTabs.tsx";
import type { ProjectionExample } from "./ProjectionTabs.tsx";

const buildProjectionRun = (dataFusion: DataFusion, config: ProjectionConfig) =>
  projectionRunFromRecording(
    config,
    dataFusion(projectionQuery(config), projectionRecordingOptions(config)),
  );

export const ProjectionLesson = ({ picker }: { picker: ReactNode }) => {
  const id = useId();
  const root = useContext(LessonHost)?.root ?? document;
  const [config, setConfig] = useState(DEFAULT_PROJECTION);
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildProjectionRun);
  const example = projectionExample(config.preset);
  const isDateBin = example.preset === "date-bin";
  const apply = (next: ProjectionConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };
  // Switching examples remounts the frame, so the lesson restores tab focus.
  const focusTab = useRef<string | null>(null);
  useEffect(() => {
    if (focusTab.current) {
      root.getElementById(projectionTabId(id, focusTab.current))?.focus();
      focusTab.current = null;
    }
  }, [example.preset, id, root]);
  const selectExample = (preset: ProjectionExample["preset"]) => {
    focusTab.current = preset;
    apply({ ...config, preset });
  };
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  return (
    <OperatorFrame
      key={JSON.stringify(config)}
      picker={picker}
      operator="ProjectionExec"
      title="New columns. Same rows."
      subtitle={
        isDateBin
          ? "Keep key and value; map each timestamp to its time-bin start."
          : "Follow a and b through a projection: keep a, compute a + b and a × b."
      }
      playbackEnd={presentationEnd(
        run.time,
        MOTION.projection.poll,
        MOTION.projection.output,
      )}
      run={run}
      onDefault={() => apply({ ...DEFAULT_PROJECTION, preset: example.preset })}
      navigation={
        <ProjectionTabs
          id={id}
          selected={example.preset}
          onSelect={selectExample}
        />
      }
      settings={
        <ProjectionSettings
          draft={draft}
          isDateBin={isDateBin}
          onChange={setDraft}
          onApply={() => apply(draft)}
        />
      }
      guide={<ProjectionGuide isDateBin={isDateBin} />}
      inspector={(time) => (
        <>
          <h2>Input rows · {example.input.join(", ")}</h2>
          {isDateBin && (
            <p>Timestamps are seconds relative to 2024-01-01 00:00:00 UTC.</p>
          )}
          {run.inputs.map((rows, p) => (
            <section key={p}>
              <h3>Partition {p}</h3>
              <DataTable columns={[...example.input]} rows={rows} />
            </section>
          ))}
          <ProjectedRows
            run={run}
            state={lessonSnapshot(run, time)}
            isDateBin={isDateBin}
          />
        </>
      )}
    >
      {(time, inspect) => (
        <ProjectionScene
          id={id}
          run={run}
          config={config}
          example={example}
          state={lessonSnapshot(run, time)}
          time={time}
          inspect={inspect}
        />
      )}
    </OperatorFrame>
  );
};
