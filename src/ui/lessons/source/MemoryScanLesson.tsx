import { useState, type ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { scanFrame } from "../../../core/memoryScanFrame.ts";
import {
  memoryScan,
  memoryScanExamples,
  type MemoryScanRun,
} from "../../../core/memoryScan.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { MemoryScanFlow } from "./MemoryScanFlow.tsx";

const examples = [
  { value: "four", label: "Two inputs → four lanes" },
  { value: "planOnly", label: "Same plan · no input history" },
  { value: "three", label: "Two inputs → three lanes" },
  { value: "split", label: "Four lanes · split batches" },
];
type Key = keyof typeof memoryScanExamples;
function scenario(key: Key) {
  const plan = memoryScanExamples[key];
  return { key, plan, run: memoryScan(plan) };
}

const Inspector = ({ run, time }: { run: MemoryScanRun; time: number }) => {
  const { lanes } = scanFrame(run.scan, run.scheduleByLane, time);
  return (
    <>
      <h2>Planned assignments</h2>
      <DataTable
        columns={["Lane", "Assigned", "Read", "Returned"]}
        rows={lanes.map((lane, p) => ({
          Lane: `P${p}`,
          Assigned: lane.inputs.map((b) => b.id).join(", "),
          Read: lane.read,
          Returned: lane.outputs.length,
        }))}
      />
      <h3>Returned batches · modeled polls</h3>
      <DataTable
        columns={["Lane", "From", "Output", "Rows"]}
        rows={lanes.flatMap((lane, p) =>
          lane.outputs.map((b) => ({
            Lane: `P${p}`,
            From: b.ids[0],
            Output: b.id,
            Rows: b.rows ?? "Unknown",
          })),
        )}
      />
    </>
  );
};

export const MemoryScanLesson = ({
  picker,
  navigation,
}: {
  picker?: ReactNode;
  navigation: ReactNode;
}) => {
  const [{ key, plan, run }, setScenario] = useState(() => scenario("four"));
  return (
    <OperatorFrame
      picker={picker}
      navigation={navigation}
      operator="DataSourceExec"
      title="In-memory scan"
      subtitle="Which batches belong to each scan lane before the first poll?"
      modelNote="DataFusion 56 memory plans · modeled polls and timing · lanes are streams, not workers"
      run={run}
      onDefault={() => setScenario(scenario("four"))}
      settings={
        <SelectSetting
          label="Scan example"
          options={examples}
          value={key}
          onChange={(v) => setScenario(scenario(v as Key))}
        />
      }
      inspector={(time) => <Inspector run={run} time={time} />}
      guide={
        <div className="guide-content">
          <h2>Read the plan first</h2>
          <p>
            For this memory source, partition_sizes counts assigned
            RecordBatches, not rows. DataFusion can regroup whole batches during
            planning. It does not hash rides by station or add a RepartitionExec
            here.
          </p>
          <p>
            The synthetic fixture supplies B1–B8 in S0 and B9–B16 in S1, each
            with 1,024 rides. Colors follow the supplied partition. We checked
            the assignments using ride IDs in DataFusion 56. The target is a
            request, not a guarantee.
          </p>
          <p>
            Try the same plan without input history. Labels such as P0·1
            identify planned slots only. The original groups, row counts and
            batch size are unknown. We model one return per slot.
          </p>
          <p>
            In the split example the session batch size is 512. B1.1 and B1.2
            are two returns from B1. The plan still counts B1 once.
          </p>
          <p>
            Each step polls every open stream once. The last poll reports its
            end. These steps illustrate one schedule, not a recording of poll
            order or duration.
          </p>
        </div>
      }
    >
      {(time, inspect) => {
        const state = lessonSnapshot(run, time);
        return (
          <article className="run-card operator-card" data-testid="memory-scan">
            <div className="run-title">
              <div>
                <h2>
                  {time === 0
                    ? "Before execution"
                    : state.status === "complete"
                      ? "All streams ended"
                      : "Scanning memory"}
                </h2>
                <code className="run-subtitle">
                  DataSourceExec: partitions={plan.partitions},
                  partition_sizes=[{plan.partitionSizes.join(", ")}]
                </code>
              </div>
            </div>
            <p className="merge-decision">
              {"batches" in plan ? (
                <>
                  <strong>Supplied:</strong> S0 holds B1–B8 and S1 holds B9–B16.
                  Each batch has 1,024 rides.
                  <br />
                  <strong>Planned:</strong> With targetPartitions ={" "}
                  {plan.partitions}, DataFusion grouped the same 16 batches into{" "}
                  {plan.partitions} lanes without a RepartitionExec.
                  {key === "split" &&
                    " At execution, each batch returns in two 512-row pieces."}
                </>
              ) : (
                <>
                  <strong>Plan only:</strong> We know the four lanes and their
                  assigned batch counts. Original groups and row counts are
                  unknown. We model one return per assigned batch.
                </>
              )}
            </p>
            <MemoryScanFlow
              frame={scanFrame(run.scan, run.scheduleByLane, time)}
              inspect={inspect}
            />
            <div className="run-stats">
              <div>
                <strong>
                  {state.lanes.reduce((n, l) => n + l.read, 0)} /{" "}
                  {run.scan.batches.flat().length}
                </strong>
                <span>assigned batches read</span>
              </div>
              <div>
                <strong>{state.returned}</strong>
                <span>batches returned</span>
              </div>
              <div>
                <strong>
                  {state.rows?.toLocaleString("en-US") ?? "Unknown"}
                </strong>
                <span>rows returned</span>
              </div>
            </div>
          </article>
        );
      }}
    </OperatorFrame>
  );
};
