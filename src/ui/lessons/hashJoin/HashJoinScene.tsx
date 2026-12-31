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
      {state.outputs.flat().length}{" "}
      {state.outputs.flat().length === 1 ? "row" : "rows"} returned so far. L/R
      IDs label source rows; they are not extra output columns.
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
  const { config } = run;
  const shared = config.mode === "collect-left";
  const dynamic = config.dynamicFilter !== undefined;
  return (
    <JoinScene
      title={
        dynamic
          ? "Build keys travel back to the probe source"
          : shared
            ? "One build, shared by every probe"
            : "One table per pair of input partitions"
      }
      results={<JoinResultTable state={state} type={config.type} />}
      inspect={inspect}
      onReplay={onReplay}
      retained={state.tables.flat().length}
      probed={state.probed.flat().length}
      pruned={dynamic ? state.dynamicFilter.removed.flat().length : undefined}
      returned={state.outputs.flat().length}
    >
      {(compact) => (
        <HashJoinFlow
          compact={compact}
          run={run}
          state={state}
          time={time}
          inspect={inspect}
        />
      )}
    </JoinScene>
  );
};

export const JoinScene = ({
  title,
  results,
  inspect,
  onReplay,
  retained,
  probed,
  pruned,
  returned,
  children,
}: {
  title: string;
  results: ReactNode;
  inspect: (content: ReactNode) => void;
  onReplay?: () => void;
  retained: number;
  probed: number;
  pruned?: number;
  returned: number;
  children: (compact: boolean) => ReactNode;
}) => {
  const [compact, setCompact] = useState(false);
  return (
    <div className={compact ? "operator-layout" : "join-lesson"}>
      <article className="run-card">
        <div className="run-title">
          <h2>{title}</h2>
          {onReplay && (
            <button className="text-button" onClick={onReplay}>
              DataFusion replay
            </button>
          )}
          <button className="text-button" onClick={() => setCompact(!compact)}>
            {compact ? "Detailed view" : "Compact view"}
          </button>
          {!compact && (
            <button className="text-button" onClick={() => inspect(results)}>
              Joined rows ↗
            </button>
          )}
        </div>
        {children(compact)}
        <div className="run-stats">
          <div>
            <strong>{retained}</strong>
            <span>retained build rows</span>
          </div>
          <div>
            <strong data-testid="join-probed">{probed}</strong>
            <span>rows probed</span>
          </div>
          {pruned !== undefined && (
            <div>
              <strong data-testid="join-pruned">{pruned}</strong>
              <span>pruned upstream</span>
            </div>
          )}
          <div>
            <strong data-testid="join-output">{returned}</strong>
            <span>rows out</span>
          </div>
        </div>
      </article>
      {compact && <aside className="operator-result-card">{results}</aside>}
    </div>
  );
};
