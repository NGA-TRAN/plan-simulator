import { useState, type ReactNode } from "react";
import { buildUnionRun, DEFAULT_UNION } from "../../../core/unionRecording.ts";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { UnionInspector, UnionScene } from "./UnionScene.tsx";

export const UnionLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_UNION);
  const result = useDataFusionRun(config, buildUnionRun);
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  return (
    <OperatorFrame
      picker={picker}
      operator="UnionExec"
      title="Combine input plans by concatenating their partitions"
      subtitle="Each output partition streams batches directly from one input partition without merging, sorting, or reordering rows."
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded browser batches and stream ends · Illustrative lane timing`}
      onDefault={() => setConfig({ ...DEFAULT_UNION })}
      settings={
        <form onSubmit={(e) => e.preventDefault()}>
          <SelectSetting
            label="Input A partitions"
            value={config.inputA}
            options={[1, 2]}
            onChange={(v) => setConfig({ ...config, inputA: Number(v) })}
          />
          <SelectSetting
            label="Input B partitions"
            value={config.inputB}
            options={[1, 2]}
            onChange={(v) => setConfig({ ...config, inputB: Number(v) })}
          />
          <SelectSetting
            label="Input C"
            value={config.inputC}
            options={[
              { value: "0", label: "Off (2 inputs)" },
              { value: "1", label: "1 partition (3 inputs)" },
            ]}
            onChange={(v) => setConfig({ ...config, inputC: Number(v) })}
          />
        </form>
      }
      guide={
        <>
          <h2>Partition counts add together</h2>
          <p>
            UnionExec implements SQL UNION ALL by concatenating the partition
            lists of its child plans. When Input A supplies 2 partitions and
            Input B supplies 1 partition, UnionExec exposes 3 output partitions.
            Output P0 reads from A·P0, P1 reads from A·P1, and P2 reads from
            B·P0.
          </p>
          <h3>Each output partition streams independently</h3>
          <p>
            Read the diagram from bottom to top. Click any batch or press Enter
            or Space to inspect its rows. Every batch keeps its original rows,
            batch boundaries, and input-plan color as it passes through
            UnionExec. Shorter partitions finish without waiting for slower
            partitions. Choose 2 partitions for Input B to see an empty
            partition confirmed only when its end event arrives. Enable Input C
            to see DataFusion flatten a three-way UNION ALL into one UnionExec
            with three children.
          </p>
          <h3>
            How UnionExec differs from CoalescePartitionsExec and InterleaveExec
          </h3>
          <p>
            CoalescePartitionsExec takes one multi-partition child and gathers
            all of its streams into a single output partition. InterleaveExec
            requires all input plans to share the same hash or range
            partitioning and mixes same-indexed partitions together so output
            partition count stays equal to one input. UnionExec accepts inputs
            with different partition counts, adds those counts together, and
            maps each output partition straight to a single child partition.
          </p>
          <h3>What was recorded</h3>
          <p>
            <code>{run.sql}</code>
          </p>
          <p>
            Each settings change records a fresh query in DataFusion{" "}
            {run.version} and records every completed input and output poll. The
            adapter validates the physical plan, partition mapping, batch
            contents, and stream ends. Per-lane stagger and motion illustrate
            independent execution while preserving the recorded poll sequence
            within each partition.
          </p>
        </>
      }
      inspector={(time) => <UnionInspector run={run} time={time} />}
    >
      {(time, inspect) => (
        <UnionScene run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
