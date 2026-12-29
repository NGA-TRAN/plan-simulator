import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  createPartitionedScan,
  DEFAULT_PARTITIONED_SCAN,
} from "../../../core/partitionedScan.ts";
import type { PartitionedScanConfig } from "../../../core/partitionedScan.ts";
import { OperatorFrame } from "../../common/OperatorFrame.tsx";
import type { FrameRun } from "../../common/OperatorFrame.tsx";
import { prepareSourcePresentation } from "../source/sourcePresentation.ts";
import { PartitionInspector } from "./PartitionInspector.tsx";
import { PartitionedScanGuide } from "./PartitionedScanGuide.tsx";
import { PartitionedScanScene } from "./PartitionedScanScene.tsx";
import {
  PartitionedScanSettings,
  toDraft,
} from "./PartitionedScanSettings.tsx";

export const PartitionedScanLesson = ({
  picker,
  navigation,
}: {
  picker?: ReactNode;
  navigation: ReactNode;
}) => {
  const [config, setConfig] = useState(DEFAULT_PARTITIONED_SCAN);
  const [draft, setDraft] = useState(() => toDraft(config));
  const lesson = useMemo(() => createPartitionedScan(config), [config]);
  const { comparison } = lesson;
  const presentation = useMemo(
    () => prepareSourcePresentation(comparison),
    [comparison],
  );
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReducedMotion(q.matches);
    q.addEventListener("change", change);
    return () => q.removeEventListener("change", change);
  }, []);
  // OperatorFrame drives playback from these events; their states only mark
  // when the comparison completes.
  const run = useMemo<FrameRun>(
    () => ({
      time: comparison.duration,
      initial: { status: "running" },
      events: comparison.events.map((e, i) => ({
        at: e.at,
        sequence: e.sequence,
        kind: `${e.runId} · ${e.kind}`,
        partition: e.partition,
        ids: e.fileId ? [`F${e.fileId}`] : [],
        state: {
          status: i === comparison.events.length - 1 ? "complete" : "running",
        },
      })),
    }),
    [comparison],
  );
  const apply = (next: PartitionedScanConfig) => {
    setConfig({ ...next });
    setDraft(toDraft(next));
  };
  return (
    <OperatorFrame
      picker={picker}
      navigation={navigation}
      title="Partitioned file scans"
      subtitle={
        config.filesPerPartition === 1
          ? "One file per partition. Both scans use the same file order."
          : "Same partitions. Same data. Compare mixed order with light-to-dark order."
      }
      operator="DataSourceExec"
      run={run}
      playbackEnd={reducedMotion ? comparison.duration : presentation.duration}
      onDefault={() => apply(DEFAULT_PARTITIONED_SCAN)}
      settings={
        <PartitionedScanSettings
          draft={draft}
          onChange={setDraft}
          onApply={apply}
        />
      }
      guide={<PartitionedScanGuide />}
      inspector={() => (
        <>
          <h2>Key ownership and file order</h2>
          <p>Select a partition for the exact keys and both read orders.</p>
          <div className="partition-scan-inspector">
            {comparison.runs[0].groups.map((_, p) => (
              <details key={p}>
                <summary>
                  Partition {p} · {config.partitioning} keys
                </summary>
                <PartitionInspector
                  lesson={lesson}
                  config={config}
                  partition={p}
                />
              </details>
            ))}
          </div>
        </>
      )}
    >
      {(time, inspect) => (
        <PartitionedScanScene
          lesson={lesson}
          config={config}
          presentation={presentation}
          reducedMotion={reducedMotion}
          time={time}
          inspect={inspect}
        />
      )}
    </OperatorFrame>
  );
};
