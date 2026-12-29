import { useState, type ReactNode } from "react";
import {
  buildSortMergeJoinRun,
  DEFAULT_SORT_MERGE_JOIN,
  SORT_MERGE_JOIN_TYPES,
  type SortMergeJoinConfig,
  type SortMergeJoinType,
} from "../../../core/sortMergeJoinRecording.ts";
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
  const [draft, setDraft] = useState(config);
  const result = useDataFusionRun(config, buildSortMergeJoinRun);
  const apply = (next: SortMergeJoinConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };

  if (!("run" in result))
    return (
      <main className="app-shell">
        {picker}
        <p role="status">
          {"error" in result ? result.error : "Loading DataFusion…"}
        </p>
      </main>
    );

  const { run } = result;
  return (
    <OperatorFrame
      key={JSON.stringify(config)}
      picker={picker}
      operator="SortMergeJoinExec"
      title="SortMergeJoinExec joins two sorted streams in key order"
      subtitle="Two cursors walk co-partitioned sorted inputs and buffer only the active matching key group."
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded sorted inputs and join outputs · Inferred cursor and buffer steps · Illustrative timing`}
      onDefault={() => apply(DEFAULT_SORT_MERGE_JOIN)}
      settings={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <SelectSetting
            label="Join type"
            value={draft.joinType}
            options={SORT_MERGE_JOIN_TYPES.map((value) => ({
              value,
              label: JOIN_TYPE_LABELS[value],
            }))}
            onChange={(v) =>
              setDraft({ ...draft, joinType: v as SortMergeJoinType })
            }
          />
          <SelectSetting
            label="NULL keys"
            value={draft.nullsEqual ? "equal" : "unmatched"}
            options={[
              { value: "unmatched", label: "Unmatched (=)" },
              { value: "equal", label: "Equal (IS NOT DISTINCT FROM)" },
            ]}
            onChange={(v) => setDraft({ ...draft, nullsEqual: v === "equal" })}
          />
          <SelectSetting
            label="Partitions"
            value={draft.partitions}
            options={[2, 3]}
            onChange={(v) =>
              setDraft({ ...draft, partitions: Number(v) as 2 | 3 })
            }
          />
          <button className="button secondary">Apply</button>
        </form>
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
