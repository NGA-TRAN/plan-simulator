import { useState } from "react";
import type { ReactNode } from "react";
import type { JoinState } from "../../../core/hashJoin.ts";
import type { HashJoinRun } from "../../../core/hashJoinRecording.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { HashJoinFlow } from "./HashJoinFlow.tsx";
import { joinOutputColumns, joinOutputRecords } from "./hashJoinDisplay.ts";
import { joinSourceIds } from "./joinSourceIds.ts";

export const JoinResultTable = ({
  state,
  run,
  time,
  showSources = false,
}: {
  state: JoinState;
  run: HashJoinRun;
  time: number;
  showSources?: boolean;
}) => (
  <>
    <h2>Joined rows</h2>
    <p>
      {state.outputs.flat().length}{" "}
      {state.outputs.flat().length === 1 ? "row" : "rows"} returned so far. L/R
      IDs label source rows; they are not extra output columns.
    </p>
    {state.outputs.map((rows, p) => {
      const sources = joinSourceIds(rows, run, time);
      return (
        <section key={p}>
          <h3 title={showSources ? undefined : sources}>Output P{p}</h3>
          {showSources && sources && <p>{sources}</p>}
          <DataTable
            columns={joinOutputColumns(run.config.type)}
            rows={joinOutputRecords(rows, run.config.type)}
          />
        </section>
      );
    })}
  </>
);

/** The join at one moment: the flow, each build table, counts and results. */
export const HashJoinScene = ({
  run,
  state,
  time,
  inspect,
}: {
  run: HashJoinRun;
  state: JoinState;
  time: number;
  inspect: (content: ReactNode) => void;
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
      results={<JoinResultTable state={state} run={run} time={time} />}
      inspect={inspect}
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
  inlineResults = true,
  inspect,
  retained,
  probed,
  pruned,
  returned,
  children,
}: {
  title: string;
  results: ReactNode;
  inlineResults?: boolean;
  inspect: (content: ReactNode) => void;
  retained: number;
  probed: number;
  pruned?: number;
  returned: number;
  children: (compact: boolean) => ReactNode;
}) => {
  const [compact, setCompact] = useState(false);
  const showResults = compact && inlineResults;
  return (
    <div className={showResults ? "operator-layout" : "join-lesson"}>
      <article className="run-card">
        <div className="run-title">
          <h2>{title}</h2>
          <button className="text-button" onClick={() => setCompact(!compact)}>
            {compact ? "Detailed view" : "Compact view"}
          </button>
          {!showResults && (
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
      {showResults && <aside className="operator-result-card">{results}</aside>}
    </div>
  );
};
