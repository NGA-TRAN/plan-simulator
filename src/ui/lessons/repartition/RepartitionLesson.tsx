import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  createRepartitionComparison,
  DEFAULT_REPARTITION,
} from "../../../core/repartition.ts";
import type {
  RepartitionComparison,
  RepartitionInput,
} from "../../../core/repartition.ts";
import { repartitionMilestones } from "../../../core/streamMilestones.ts";
import { OperatorFrame } from "../../common/OperatorFrame.tsx";
import type { FrameRun } from "../../common/OperatorFrame.tsx";
import { PollingInspector } from "./PollingInspector.tsx";
import { RepartitionGuide } from "./RepartitionGuide.tsx";
import { RepartitionScene } from "./RepartitionScene.tsx";
import type { RepartitionView } from "./RepartitionScene.tsx";
import {
  RepartitionSettings,
  toDraft,
  toInput,
  type RepartitionDraft,
} from "./RepartitionSettings.tsx";
import { RowLineage } from "./RowLineage.tsx";
import { prepareRepartitionPresentation } from "./repartitionPresentation.ts";

/** Both modes' events on one clock, for the frame's Next event button and
 * event list. The last event marks the comparison complete.
 */
const frameRun = (comparison: RepartitionComparison): FrameRun => {
  const events = comparison.runs
    .flatMap((run) => run.events.map((e) => ({ mode: run.mode, e })))
    .sort((a, b) => a.e.at - b.e.at);
  return {
    time: events.at(-1)?.e.at ?? 0,
    initial: { status: "running" },
    events: events.map(({ mode, e }, i) => ({
      at: e.at,
      sequence: i + 1,
      stage: mode,
      kind: e.kind,
      partition: e.output ?? e.input ?? 0,
      ids: e.batchId ? [e.batchId] : [],
      state: { status: i === events.length - 1 ? "complete" : "running" },
    })),
  };
};

export const RepartitionLesson = ({ picker }: { picker: ReactNode }) => {
  const [comparison, setComparison] = useState(() =>
    createRepartitionComparison(DEFAULT_REPARTITION),
  );
  const [draft, setDraft] = useState(() => toDraft(DEFAULT_REPARTITION));
  const [error, setError] = useState("");
  const [view, setView] = useState<RepartitionView>(() =>
    window.matchMedia("(max-width: 820px)").matches ? "round-robin" : "compare",
  );
  const presentation = useMemo(
    () => prepareRepartitionPresentation(comparison),
    [comparison],
  );
  const run = useMemo(() => frameRun(comparison), [comparison]);
  const mode = view === "compare" ? undefined : view;
  const end = Math.ceil(presentation.duration * 10) / 10;

  const changeSettings = (next: RepartitionDraft) => {
    setDraft(next);
    const input = toInput(next);
    try {
      // Correcting an unfinished edit back to the active value preserves time.
      if (
        (Object.keys(input) as (keyof RepartitionInput)[]).some(
          (key) => input[key] !== comparison.input[key],
        )
      )
        setComparison(createRepartitionComparison(input));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invalid settings");
    }
  };

  return (
    <OperatorFrame
      picker={picker}
      title="Same rows. Different destinations."
      subtitle="Follow whole batches with round-robin, or bring matching keys together with hash."
      operator="RepartitionExec"
      run={run}
      visibleStage={mode}
      milestones={repartitionMilestones(
        comparison.runs.filter((r) => !mode || r.mode === mode),
      )}
      playbackEnd={end}
      onDefault={() => {
        setDraft(toDraft(DEFAULT_REPARTITION));
        setComparison(createRepartitionComparison(DEFAULT_REPARTITION));
        setError("");
      }}
      settings={
        <RepartitionSettings
          draft={draft}
          error={error}
          onChange={changeSettings}
        />
      }
      guide={<RepartitionGuide comparison={comparison} />}
      inspector={(time) => (
        <PollingInspector
          key={view}
          comparison={comparison}
          initialSelection={{ mode: mode ?? "round-robin", output: 0 }}
          time={time}
        />
      )}
    >
      {(time, inspect) => (
        <RepartitionScene
          comparison={comparison}
          presentation={presentation}
          view={view}
          onViewChange={setView}
          time={time}
          finished={time >= end}
          onInspectOutput={(mode, output) =>
            inspect(
              <PollingInspector
                key={`${mode}-${output}`}
                comparison={comparison}
                initialSelection={{ mode, output }}
                time={time}
              />,
            )
          }
          onSelectRows={(rows) => inspect(<RowLineage rows={rows} />)}
        />
      )}
    </OperatorFrame>
  );
};
