import { useContext, useEffect, useId, useRef, useState } from "react";
import { LessonHost } from "../../common/lessonHost.ts";
import type { ReactNode } from "react";
import { DEFAULT_JOIN } from "../../../core/hashJoin.ts";
import type { JoinConfig } from "../../../core/hashJoin.ts";
import { hashJoinRunFromDataFusion } from "../../../core/hashJoinRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { HashJoinGuide } from "./HashJoinGuide.tsx";
import { HashJoinScene, JoinResultTable } from "./HashJoinScene.tsx";
import { HashJoinSettings } from "./HashJoinSettings.tsx";
import { joinOutputColumns, joinOutputRecords } from "./hashJoinDisplay.ts";
import { RecordedHashJoin } from "./RecordedHashJoin.tsx";
import { StationJoin } from "./StationJoin.tsx";

const examples = [
  { id: "collect-left", label: "CollectLeft" },
  { id: "partitioned", label: "Partitioned" },
  { id: "dynamic", label: "Dynamic filtering" },
] as const;
type Example = (typeof examples)[number]["id"];
const scenario = (example: Example, config: JoinConfig): JoinConfig => ({
  ...config,
  mode: example === "collect-left" ? "collect-left" : "partitioned",
  extraProbeRows: example === "dynamic",
  dynamicFilter: example === "dynamic" ? "in-list" : undefined,
  filterConsumer: true,
});

export const HashJoinLesson = ({
  picker,
  initialExample,
}: {
  picker: ReactNode;
  initialExample?: string | null;
}) => {
  const id = useId();
  const root = useContext(LessonHost)?.root ?? document;
  const focusTab = useRef(false);
  const [example, setExample] = useState<Example>(
    initialExample === "stations" ? "partitioned" : "collect-left",
  );
  const [stations, setStations] = useState(initialExample === "stations");
  const [config, setConfig] = useState(() => scenario(example, DEFAULT_JOIN));
  const [replay, setReplay] = useState(false);
  const result = useDataFusionRun(config, hashJoinRunFromDataFusion, !stations);
  const selectExample = (next: Example) => {
    if (next === example) return;
    focusTab.current = true;
    setReplay(false);
    setExample(next);
    setStations(false);
    setConfig(scenario(next, config));
  };
  useEffect(() => {
    if (focusTab.current && (stations || "run" in result)) {
      root.getElementById(`${id}-${example}-tab`)?.focus();
      focusTab.current = false;
    }
  }, [example, id, root, result, stations]);
  const navigation = (
    <nav
      className="projection-tabs join-tabs"
      role="tablist"
      aria-label="Hash join examples"
    >
      {examples.map((tab, index) => (
        <button
          key={tab.id}
          role="tab"
          id={`${id}-${tab.id}-tab`}
          aria-controls={`${id}-simulation`}
          aria-selected={example === tab.id}
          tabIndex={example === tab.id ? 0 : -1}
          onClick={() => selectExample(tab.id)}
          onKeyDown={(event) => {
            const target = {
              ArrowRight: (index + 1) % examples.length,
              ArrowLeft: (index + examples.length - 1) % examples.length,
              Home: 0,
              End: examples.length - 1,
            }[event.key];
            if (target !== undefined) {
              event.preventDefault();
              selectExample(examples[target].id);
            }
          }}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
  const inputs = example === "partitioned" && (
    <SelectSetting
      label="Input data"
      options={[
        { value: "keys", label: "Letter keys" },
        { value: "stations", label: "Stations and rides" },
      ]}
      value={stations ? "stations" : "keys"}
      onChange={(value) => {
        setReplay(false);
        setStations(value === "stations");
      }}
    />
  );
  if (stations)
    return (
      <StationJoin
        picker={picker}
        navigation={navigation}
        inputs={inputs}
        id={id}
      />
    );
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  const { plan, join } = run;
  return (
    <OperatorFrame
      picker={picker}
      operator="HashJoinExec"
      title="Build a table. Stream the other side."
      subtitle={
        replay
          ? "DataFusion’s physical join and batch order. Timing, lookups and possible filtering are illustrated."
          : "DataFusion computes the joined rows. The animation models indexing, probe timing and filtering."
      }
      run={replay ? plan : run}
      navigation={navigation}
      onDefault={() => {
        setReplay(false);
        setConfig(scenario(example, DEFAULT_JOIN));
      }}
      settings={
        <HashJoinSettings
          config={config}
          onChange={setConfig}
          inputs={inputs}
        />
      }
      guide={<HashJoinGuide />}
      inspector={(time) =>
        replay ? (
          <>
            <h2>DataFusion physical plan</h2>
            <pre style={{ whiteSpace: "pre-wrap" }}>{plan.plan}</pre>
            <h3>SQL result so far</h3>
            <DataTable
              columns={Object.keys(plan.resultRows[0] ?? {})}
              rows={lessonSnapshot(plan, time).nodes[plan.root].emittedRows}
            />
          </>
        ) : (
          <>
            <h2>Two independent inputs</h2>
            <h3>Left upstream · build</h3>
            <DataTable
              columns={["id", "key", "value"]}
              rows={run.left.flat()}
            />
            <h3>Right upstream · probe</h3>
            <DataTable
              columns={["id", "key", "value"]}
              rows={run.right.flat()}
            />
            <h2>Buffered inside the join</h2>
            {lessonSnapshot(run, time).buffered.map((rows, p) => (
              <section key={p}>
                <h3>
                  P{p} · {rows.length} / {config.outputBatchSize}
                </h3>
                <DataTable
                  columns={joinOutputColumns(config.type)}
                  rows={joinOutputRecords(rows, config.type)}
                />
              </section>
            ))}
            <JoinResultTable
              state={lessonSnapshot(run, time)}
              type={config.type}
            />
          </>
        )
      }
    >
      {(time, inspect) => (
        <section
          id={`${id}-simulation`}
          role="tabpanel"
          aria-labelledby={`${id}-${example}-tab`}
          data-testid="hashjoin-lesson"
        >
          {replay ? (
            <article className="run-card">
              <div className="run-title">
                <h2>Recorded batches · {join.hashJoin?.mode}</h2>
                <button
                  className="text-button"
                  onClick={() => setReplay(false)}
                >
                  Teaching steps
                </button>
              </div>
              <RecordedHashJoin
                node={join}
                run={plan}
                time={time}
                inspect={inspect}
              />
              <div className="run-stats">
                <div>
                  <strong>{join.partitions}</strong>
                  <span>output partitions</span>
                </div>
                <div>
                  <strong>
                    {lessonSnapshot(plan, time).nodes[join.node].batchesOut}
                  </strong>
                  <span>batches out</span>
                </div>
                <div>
                  <strong data-testid="join-output">
                    {lessonSnapshot(plan, time).nodes[join.node].rowsOut}
                  </strong>
                  <span>rows out</span>
                </div>
              </div>
            </article>
          ) : (
            <HashJoinScene
              run={run}
              state={lessonSnapshot(run, time)}
              time={time}
              inspect={inspect}
              onReplay={() => setReplay(true)}
            />
          )}
        </section>
      )}
    </OperatorFrame>
  );
};
