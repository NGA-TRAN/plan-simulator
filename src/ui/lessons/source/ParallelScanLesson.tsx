import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { fileScanMilestones } from "../../../core/scanMilestones.ts";
import { createComparison, DEFAULT_INPUT } from "../../../core/source.ts";
import { OperatorFrame } from "../../common/OperatorFrame.tsx";
import type { FrameRun } from "../../common/OperatorFrame.tsx";
import { ParallelScanGuide } from "./ParallelScanGuide.tsx";
import { ParallelScanScene } from "./ParallelScanScene.tsx";
import {
  ParallelScanSettings,
  toDraft,
  toInput,
} from "./ParallelScanSettings.tsx";
import { useScanSettings } from "./useScanSettings.ts";
import { PollingInspector } from "./PollingInspector.tsx";
import { prepareSourcePresentation } from "./sourcePresentation.ts";

export const ParallelScanLesson = ({
  picker,
  navigation,
}: {
  picker?: ReactNode;
  navigation: ReactNode;
}) => {
  const {
    run: comparison,
    settings,
    onDefault,
  } = useScanSettings(DEFAULT_INPUT, toDraft, toInput, createComparison);
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const listener = () => setReducedMotion(query.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);
  // Allow the final emitted pieces to clear the diagram after scanning finishes.
  // Semantic time and counters stay at their completed values during this tail.
  const presentation = useMemo(
    () => prepareSourcePresentation(comparison),
    [comparison],
  );
  // OperatorFrame drives playback from these events; their states only mark
  // when the comparison completes.
  const run = useMemo<FrameRun>(
    () => ({
      time: comparison.duration,
      initial: { status: "running" },
      events: comparison.events.map((e, i) => ({
        at: e.at,
        sequence: e.sequence,
        stage: e.runId,
        kind: e.kind,
        partition: e.partition,
        ids: e.fileId ? [`F${e.fileId}`] : [],
        state: {
          status: i === comparison.events.length - 1 ? "complete" : "running",
        },
      })),
    }),
    [comparison],
  );

  return (
    <OperatorFrame
      picker={picker}
      navigation={navigation}
      title="Parallel file scans"
      subtitle="Same files. More partitions. Watch the difference."
      operator="DataSourceExec"
      run={run}
      milestones={fileScanMilestones(comparison)}
      playbackEnd={reducedMotion ? comparison.duration : presentation.duration}
      onDefault={onDefault}
      settings={<ParallelScanSettings {...settings} />}
      guide={<ParallelScanGuide comparison={comparison} />}
      inspector={(time) => (
        <PollingInspector
          key="all"
          comparison={comparison}
          initialSelection={{ runId: "p1", partition: 0 }}
          time={time}
        />
      )}
    >
      {(time, inspect) => (
        <ParallelScanScene
          comparison={comparison}
          presentation={presentation}
          reducedMotion={reducedMotion}
          time={time}
          onSelect={(runId, partition) =>
            inspect(
              <PollingInspector
                key={`${runId}-${partition}`}
                comparison={comparison}
                initialSelection={{ runId, partition }}
                time={time}
              />,
            )
          }
        />
      )}
    </OperatorFrame>
  );
};
