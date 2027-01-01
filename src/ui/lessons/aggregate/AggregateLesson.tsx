import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { DataFusion } from "../../../core/datafusionRecording.ts";
import { DEFAULT_AGGREGATE } from "../../../core/aggregate.ts";
import type { AggregateConfig, AggregateRow } from "../../../core/aggregate.ts";
import { aggregateMilestones } from "../../../core/aggregateMilestones.ts";
import type { AggregatePipelineScenario } from "../../../core/aggregatePipeline.ts";
import {
  aggregateComparisonFromDataFusion,
  aggregatePipelineFromDataFusion,
  stationComparisonFromDataFusion,
} from "../../../core/aggregateRecording.ts";
import { OperatorFrame } from "../../common/OperatorFrame.tsx";
import type { FrameRun } from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import {
  AggregateDataInspector,
  SelectedBatch,
} from "./AggregateDataInspector.tsx";
import { AggregateExamples } from "./AggregateExamples.tsx";
import type { AggregateExample } from "./AggregateExamples.tsx";
import { AggregateGuide } from "./AggregateGuide.tsx";
import { OrderComparisonScene, PipelineScene } from "./AggregateScene.tsx";
import type { OrderView } from "./AggregateScene.tsx";
import { AggregateSettings } from "./AggregateSettings.tsx";
import { aggregateFlights, aggregateView } from "./aggregatePresentation.ts";

type StageEvent = {
  at: number;
  kind: string;
  partition?: number;
  output?: number;
};

/** Every stage's events on one clock, for the frame's Next event button and
 * event list. The last event marks the lesson complete.
 */
const frameRun = (
  stages: { name: string; events: StageEvent[] }[],
): FrameRun => {
  const events = stages
    .flatMap(({ name, events }) => events.map((e) => ({ name, e })))
    .sort((a, b) => a.e.at - b.e.at);
  return {
    time: events.at(-1)?.e.at ?? 0,
    initial: { status: "running" },
    events: events.map(({ name, e }, i) => ({
      at: e.at,
      sequence: i + 1,
      stage: name,
      kind: e.kind,
      partition: e.partition ?? e.output ?? 0,
      ids: [],
      state: { status: i === events.length - 1 ? "complete" : "running" },
    })),
  };
};

type AggregateQuery = {
  example: AggregateExample;
  config: AggregateConfig;
  stationTarget?: number;
  pipelineScenario: AggregatePipelineScenario;
};

const buildAggregateData = (
  dataFusion: DataFusion,
  { example, config, pipelineScenario, stationTarget }: AggregateQuery,
) => ({
  comparison:
    stationTarget === undefined
      ? aggregateComparisonFromDataFusion(dataFusion, config)
      : stationComparisonFromDataFusion(
          dataFusion,
          config.partitions,
          stationTarget,
        ),
  pipeline:
    example === "pipeline"
      ? aggregatePipelineFromDataFusion(dataFusion, {
          ...config,
          scenario: pipelineScenario,
        })
      : null,
});

export const AggregateLesson = ({
  picker,
  initialExample,
}: {
  picker: ReactNode;
  initialExample?: string | null;
}) => {
  const [example, setExample] = useState<AggregateExample>("single");
  const [groupByStation, setGroupByStation] = useState(
    initialExample !== "letters",
  );
  const [stationTarget, setStationTarget] = useState(4);
  const stations = example !== "pipeline" && groupByStation;
  const [config, setConfig] = useState(DEFAULT_AGGREGATE);
  const [pipelineScenario, setPipelineScenario] =
    useState<AggregatePipelineScenario>("unordered");
  const [view, setView] = useState<OrderView>("compare");
  const selectExample = (target: AggregateExample, next: AggregateConfig) => {
    setExample(target);
    setConfig({
      ...next,
      mode: target === "pipeline" ? "partial" : "single",
      partitions: target === "single" ? 1 : Math.max(2, next.partitions),
      pressure: target === "pipeline",
    });
    if (target !== example) setView("compare");
  };
  const navigation = (
    <AggregateExamples
      example={example}
      onExampleChange={(id) => selectExample(id, config)}
      pipelineScenario={pipelineScenario}
      onPipelineScenarioChange={setPipelineScenario}
    />
  );
  const query = useMemo(
    () => ({
      example,
      config,
      pipelineScenario,
      stationTarget: stations ? stationTarget : undefined,
    }),
    [example, config, pipelineScenario, stations, stationTarget],
  );
  const result = useDataFusionRun(query, buildAggregateData);
  const run = useMemo(() => {
    if (!("run" in result)) return null;
    const { comparison, pipeline } = result.run;
    return frameRun(
      pipeline
        ? [
            { name: "partial", events: pipeline.partial.events },
            { name: "repartition", events: pipeline.repartition.events },
            { name: "final", events: pipeline.final.events },
          ]
        : comparison.runs.map((r) => ({
            name: aggregateView(r),
            events: r.events,
          })),
    );
  }, [result]);
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  if (!run) return null;
  const { comparison, pipeline } = result.run;
  const visibleStage = pipeline || view === "compare" ? undefined : view;
  const end = pipeline
    ? Math.ceil(pipeline.duration * 10) / 10
    : Math.ceil(
        Math.max(
          comparison.duration,
          ...comparison.runs.flatMap((r) =>
            aggregateFlights(r).map((f) => f.end),
          ),
        ) * 10,
      ) / 10;
  return (
    <OperatorFrame
      picker={picker}
      title="When can a group finish?"
      subtitle={
        pipeline
          ? "Follow raw rows through local aggregation, hash routing and the final merge."
          : stations
            ? "Count rides for each (stationID, time) pair. Only the input order changes."
            : "Compare unordered, sorted and contiguous groups with the same input values."
      }
      operator="AggregateExec"
      run={run}
      visibleStage={visibleStage}
      milestones={aggregateMilestones(
        pipeline ??
          comparison.runs.filter(
            (r) => !visibleStage || visibleStage === aggregateView(r),
          ),
      )}
      playbackEnd={end}
      navigation={navigation}
      onDefault={() => {
        setPipelineScenario("unordered");
        setView("compare");
        setGroupByStation(true);
        setStationTarget(4);
        selectExample(example, DEFAULT_AGGREGATE);
      }}
      settings={
        <AggregateSettings
          example={example}
          pipelineScenario={pipelineScenario}
          config={config}
          onChange={setConfig}
          stations={stations}
          onStationsChange={(enabled) => {
            setGroupByStation(enabled);
            setView("compare");
          }}
          stationTarget={stationTarget}
          onStationTargetChange={setStationTarget}
        />
      }
      guide={<AggregateGuide />}
      inspector={(time) => (
        <AggregateDataInspector
          runs={pipeline ? [pipeline.partial, pipeline.final] : comparison.runs}
          isPipeline={pipeline !== null}
          stations={stations}
          fn={comparison.config.fn}
          time={time}
        />
      )}
    >
      {(time, inspect) => {
        const inspectRows = (rows: AggregateRow[]) =>
          inspect(<SelectedBatch rows={rows} />);
        return pipeline ? (
          <PipelineScene
            pipeline={pipeline}
            scenario={pipelineScenario}
            time={time}
            onSelect={inspectRows}
          />
        ) : (
          <OrderComparisonScene
            comparison={comparison}
            stations={stations}
            view={view}
            onViewChange={setView}
            time={time}
            finished={time >= end}
            onInspect={inspectRows}
          />
        );
      }}
    </OperatorFrame>
  );
};
