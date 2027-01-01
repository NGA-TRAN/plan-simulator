import { useState, type ReactNode } from "react";
import {
  buildSortMergeJoinRun,
  DEFAULT_SORT_MERGE_JOIN,
  SORT_MERGE_JOIN_TYPES,
  type SortMergeJoinType,
} from "../../../core/sortMergeJoinRecording.ts";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { SortMergeJoinGuide } from "./SortMergeJoinGuide.tsx";
import {
  SortMergeJoinInspector,
  SortMergeJoinScene,
} from "./SortMergeJoinScene.tsx";

const JOIN_TYPE_LABELS: Record<SortMergeJoinType, string> = {
  Inner: "Inner",
  Left: "Left outer",
  Right: "Right outer",
  Full: "Full outer",
  LeftSemi: "Left semi",
  LeftAnti: "Left anti",
};

export const SortMergeJoinLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_SORT_MERGE_JOIN);
  const result = useDataFusionRun(config, buildSortMergeJoinRun);

  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;

  const { run } = result;
  return (
    <OperatorFrame
      picker={picker}
      operator="SortMergeJoinExec"
      title="SortMergeJoinExec joins two sorted streams in key order"
      subtitle="Two cursors walk co-partitioned sorted inputs and buffer only the active matching key group."
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded sorted inputs and join outputs · Inferred cursor and buffer steps · Illustrative timing`}
      onDefault={() => setConfig({ ...DEFAULT_SORT_MERGE_JOIN })}
      settings={
        <>
          <SelectSetting
            label="Join type"
            value={config.joinType}
            options={SORT_MERGE_JOIN_TYPES.map((value) => ({
              value,
              label: JOIN_TYPE_LABELS[value],
            }))}
            onChange={(v) =>
              setConfig({ ...config, joinType: v as SortMergeJoinType })
            }
          />
          <SelectSetting
            label="NULL keys"
            value={config.nullsEqual ? "equal" : "unmatched"}
            options={[
              { value: "unmatched", label: "Unmatched (=)" },
              { value: "equal", label: "Equal (IS NOT DISTINCT FROM)" },
            ]}
            onChange={(v) =>
              setConfig({ ...config, nullsEqual: v === "equal" })
            }
          />
          <SelectSetting
            label="Partitions"
            value={config.partitions}
            options={[2, 3]}
            onChange={(v) =>
              setConfig({ ...config, partitions: Number(v) as 2 | 3 })
            }
          />
        </>
      }
      guide={<SortMergeJoinGuide sql={run.sql} probeSide={run.probeSide} />}
      inspector={(time) => <SortMergeJoinInspector run={run} time={time} />}
    >
      {(time, inspect) => (
        <SortMergeJoinScene run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
