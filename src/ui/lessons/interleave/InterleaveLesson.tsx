import { useState, type ReactNode } from "react";
import {
  buildInterleaveRun,
  DEFAULT_INTERLEAVE,
  type InterleaveMode,
} from "../../../core/interleaveRecording.ts";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { OperatorFrame, SelectSetting } from "../../common/OperatorFrame.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { InterleaveInspector, InterleaveScene } from "./InterleaveScene.tsx";

export const InterleaveLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_INTERLEAVE);
  const result = useDataFusionRun(config, buildInterleaveRun);

  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;

  const { run } = result;
  return (
    <OperatorFrame
      picker={picker}
      operator={run.operator}
      title="InterleaveExec preserves hash partitioning across unioned inputs"
      subtitle="Combine multiple hash-partitioned input plans into the same number of output partitions by interleaving ready batches within each partition."
      run={run}
      modelNote={`DataFusion ${run.version} · Synthetic input · Recorded browser batches and stream ends · Illustrative cross-partition timing`}
      onDefault={() => setConfig({ ...DEFAULT_INTERLEAVE })}
      settings={
        <form onSubmit={(e) => e.preventDefault()}>
          <SelectSetting
            label="Operator"
            value={config.mode}
            options={[
              { value: "interleave", label: "InterleaveExec (default)" },
              { value: "union", label: "UnionExec (prefer_existing_union)" },
            ]}
            onChange={(v) =>
              setConfig({ ...config, mode: v as InterleaveMode })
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
          <SelectSetting
            label="Inputs"
            value={config.inputs}
            options={[2, 3]}
            onChange={(v) =>
              setConfig({ ...config, inputs: Number(v) as 2 | 3 })
            }
          />
        </form>
      }
      guide={
        <>
          <h2>Preserving partition layout across inputs</h2>
          <p>
            Each input branch aggregates its table by key k using identical hash
            partitioning. Because every branch maps the same key to the same
            partition index, InterleaveExec combines partition p from every
            input into a single output partition p.
          </p>
          <h3>Reading the lanes</h3>
          <p>
            Read each lane from bottom to top. Tables below the operator preview
            upcoming recorded batches for that lane. Colors identify the input
            branch (blue for A, amber for B, purple for C). Click any batch or
            press Enter or Space to inspect its rows. On narrow screens, scroll
            sideways to view all lanes together.
          </p>
          <h3>Comparing InterleaveExec and UnionExec</h3>
          <p>
            With two inputs and three hash partitions, InterleaveExec keeps
            three output partitions and preserves Hash([k], 3). Downstream
            operators that group or join on k can run without another
            repartition. Setting prefer_existing_union to true plans UnionExec
            instead, which produces six separate output partitions and splits
            each key across branches.
          </p>
          <h3>Per-partition interleaving and empty branches</h3>
          <p>
            Within each output partition, CombinedRecordBatchStream polls its
            active input streams starting from a random index and forwards the
            first ready batch intact. Output partition p closes only after all
            contributing input streams for partition p end. With three inputs
            and three partitions, branch C has no keys in P2 and ends empty
            while branches A and B continue returning batches.
          </p>
          <h3>Recorded query</h3>
          <p>
            <code>{run.sql}</code>
          </p>
          <p>
            Each settings change records a fresh DataFusion {run.version} query
            with batch size 2. Cross-partition timing stagger is illustrative so
            parallel lanes advance together while every recorded event remains
            reachable with Next event.
          </p>
        </>
      }
      inspector={(time) => <InterleaveInspector run={run} time={time} />}
    >
      {(time, inspect) => (
        <InterleaveScene run={run} time={time} inspect={inspect} />
      )}
    </OperatorFrame>
  );
};
