import { useContext, useEffect, useId, useRef, useState } from "react";
import { LessonHost } from "../../common/lessonHost.ts";
import type { ReactNode } from "react";
import { DEFAULT_JOIN } from "../../../core/hashJoin.ts";
import type { JoinConfig, JoinRow } from "../../../core/hashJoin.ts";
import { hashJoinMilestones } from "../../../core/hashJoinMilestones.ts";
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
import { joinSourceIds } from "./joinSourceIds.ts";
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

const JoinInputTable = ({ parts }: { parts: JoinRow[][] }) => (
  <>
    <p>
      {parts
        .map(
          (rows, p) =>
            `P${p}: ${rows.map((row) => row.id).join(", ") || "empty"}`,
        )
        .join(" · ")}
    </p>
    <DataTable columns={["id", "key", "value"]} rows={parts.flat()} />
  </>
);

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
  const result = useDataFusionRun(config, hashJoinRunFromDataFusion, !stations);
  const selectExample = (next: Example) => {
    if (next === example) return;
    focusTab.current = true;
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
      onChange={(value) => setStations(value === "stations")}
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
  return (
    <OperatorFrame
      picker={picker}
      operator="HashJoinExec"
      title="Build a table. Stream the other side."
      subtitle="DataFusion computes the joined rows. The animation models indexing, probe timing and filtering."
      run={run}
      milestones={hashJoinMilestones(run)}
      navigation={navigation}
      onDefault={() => setConfig(scenario(example, DEFAULT_JOIN))}
      settings={
        <HashJoinSettings
          config={config}
          onChange={setConfig}
          inputs={inputs}
        />
      }
      guide={<HashJoinGuide />}
      inspector={(time) => {
        const state = lessonSnapshot(run, time);
        return (
          <>
            <h2>Two independent inputs</h2>
            <h3>Left upstream · build</h3>
            <JoinInputTable parts={run.left} />
            <h3>Right upstream · probe</h3>
            <JoinInputTable parts={run.right} />
            <h2>Buffered inside the join</h2>
            {state.buffered.map((rows, p) => (
              <section key={p}>
                <h3>
                  P{p} · {rows.length} / {config.outputBatchSize}
                </h3>
                {!!rows.length && <p>{joinSourceIds(rows, run, time)}</p>}
                <DataTable
                  columns={joinOutputColumns(config.type)}
                  rows={joinOutputRecords(rows, config.type)}
                />
              </section>
            ))}
            <JoinResultTable state={state} run={run} time={time} showSources />
          </>
        );
      }}
    >
      {(time, inspect) => (
        <section
          id={`${id}-simulation`}
          role="tabpanel"
          aria-labelledby={`${id}-${example}-tab`}
          data-testid="hashjoin-lesson"
        >
          <HashJoinScene
            run={run}
            state={lessonSnapshot(run, time)}
            time={time}
            inspect={inspect}
          />
        </section>
      )}
    </OperatorFrame>
  );
};
