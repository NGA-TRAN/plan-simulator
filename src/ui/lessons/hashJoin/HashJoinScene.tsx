import { useState } from "react";
import type { ReactNode } from "react";
import type { JoinConfig, JoinState } from "../../../core/hashJoin.ts";
import type { HashJoinRun } from "../../../core/hashJoinRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { HashJoinFlow } from "./HashJoinFlow.tsx";
import { joinOutputColumns, joinOutputRecords } from "./hashJoinDisplay.ts";

export const JoinResultTable = ({
  state,
  type,
}: {
  state: JoinState;
  type: JoinConfig["type"];
}) => (
  <>
    <h2>Joined rows</h2>
    <p>
      {state.outputs.flat().length} rows returned so far. L/R IDs label source
      rows; they are not extra output columns.
    </p>
    {state.outputs.map((rows, p) => (
      <section key={p}>
        <h3>Output P{p}</h3>
        <DataTable
          columns={joinOutputColumns(type)}
          rows={joinOutputRecords(rows, type)}
        />
      </section>
    ))}
  </>
);

/** The join at one moment: the flow, each build table, counts and results. */
export const HashJoinScene = ({
  run,
  state,
  time,
  inspect,
  onReplay,
}: {
  run: HashJoinRun;
  state: JoinState;
  time: number;
  inspect: (content: ReactNode) => void;
  onReplay: () => void;
}) => {
  const [compact, setCompact] = useState(false);
  const { config } = run;
  const shared = config.mode === "collect-left";
  const dynamic = config.dynamicFilter !== undefined;
  const results = <JoinResultTable state={state} type={config.type} />;
  return (
    <div className={compact ? "operator-layout" : "join-lesson"}>
      <article className="run-card">
        <div className="run-title">
          <h2>
            {dynamic
              ? "Build keys travel back to the probe source"
              : shared
                ? "One build, shared by every probe"
                : "One table per pair of input partitions"}
          </h2>
          <button className="text-button" onClick={onReplay}>
            DataFusion replay
          </button>
          <button className="text-button" onClick={() => setCompact(!compact)}>
            {compact ? "Detailed view" : "Compact view"}
          </button>
          {!compact && (
            <button className="text-button" onClick={() => inspect(results)}>
              Joined rows ↗
            </button>
          )}
        </div>
        <HashJoinFlow
          compact={compact}
          run={run}
          state={state}
          time={time}
          inspect={inspect}
        />
        <div className="run-stats">
          <div>
            <strong>{state.tables.flat().length}</strong>
            <span>retained build rows</span>
          </div>
          <div>
            <strong data-testid="join-probed">
              {state.probed.flat().length}
            </strong>
            <span>rows probed</span>
          </div>
          {dynamic && (
            <div>
              <strong data-testid="join-pruned">
                {state.dynamicFilter.removed.flat().length}
              </strong>
              <span>pruned upstream</span>
            </div>
          )}
          <div>
            <strong data-testid="join-output">
              {state.outputs.flat().length}
            </strong>
            <span>rows out</span>
          </div>
        </div>
      </article>
      {compact && <aside className="operator-result-card">{results}</aside>}
    </div>
  );
};
