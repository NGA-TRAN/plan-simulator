import { useState, type ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { scanFrame } from "../../../core/memoryScanFrame.ts";
import {
  scanLesson,
  memoryScanExamples,
  type MemoryScanRun,
  type ScanSettings,
} from "../../../core/memoryScan.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
  ToggleSetting,
} from "../../common/OperatorFrame.tsx";
import { MemoryScanFlow } from "./MemoryScanFlow.tsx";
import { MemoryAssignments } from "./MemoryAssignments.tsx";
import { ScanStats } from "./ScanStats.tsx";

const examples = [
  { value: "four", label: "More scan partitions" },
  { value: "three", label: "Uneven scan partitions" },
  { value: "split", label: "Splitting RecordBatches" },
];
function scenario(
  settings: ScanSettings = {
    example: "four",
    information: "data",
    filter: false,
  },
) {
  return { settings, run: scanLesson(settings) };
}

const Inspector = ({ run, time }: { run: MemoryScanRun; time: number }) => {
  const { lanes } = scanFrame(run.scan, run.scheduleByLane, time);
  const { filter } = lessonSnapshot(run, time);
  return (
    <>
      <h2>Planned assignments</h2>
      <DataTable
        columns={["Partition", "Assigned", "Read", "Returned"]}
        rows={lanes.map((lane, p) => ({
          Partition: `P${p}`,
          Assigned: lane.inputs.map((b) => b.id).join(", "),
          Read: lane.read,
          Returned: lane.outputs.length,
        }))}
      />
      <h3>Returned batches · modeled polls</h3>
      <DataTable
        columns={["Partition", "From", "Output", "Rows"]}
        rows={lanes.flatMap((lane, p) =>
          lane.outputs.map((b) => ({
            Partition: `P${p}`,
            From: b.ids[0],
            Output: b.id,
            Rows: b.rows ?? "Unknown",
          })),
        )}
      />
      {filter && (
        <>
          <h3>FilterExec · even ride IDs</h3>
          <DataTable
            columns={["Partition", "From", "Step", "Rows"]}
            rows={filter.partitions.flatMap((part, p) =>
              part.batches.map((b) => ({
                Partition: `P${p}`,
                From: b.from.join(", "),
                Step: b.at,
                Rows: b.rows,
              })),
            )}
          />
        </>
      )}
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
  const [{ settings, run }, setScenario] = useState(() => scenario());
  const { example, information, filter } = settings;
  const plan = memoryScanExamples[example];
  const known = information === "data";
  return (
    <OperatorFrame
      picker={picker}
      navigation={navigation}
      operator="DataSourceExec"
      title="In-memory scans"
      subtitle="How does DataFusion organize in-memory batches into scan partitions?"
      modelNote="DataFusion 56 memory plans · modeled polls and timing · one output stream per scan partition, not necessarily one worker"
      run={run}
      onDefault={() => setScenario(scenario())}
      settings={
        <>
          <SelectSetting
            label="Scan example"
            options={
              known
                ? examples
                : [
                    { value: "four", label: "Four scan partitions" },
                    { value: "three", label: "Uneven scan partitions" },
                  ]
            }
            value={!known && example === "split" ? "four" : example}
            onChange={(v) =>
              setScenario(
                scenario({
                  ...settings,
                  example: v as ScanSettings["example"],
                }),
              )
            }
          />
          <SelectSetting
            label="Input information"
            value={information}
            options={[
              { value: "data", label: "Physical plan and input data" },
              { value: "plan", label: "Physical plan only" },
            ]}
            onChange={(v) =>
              setScenario(
                scenario({
                  ...settings,
                  information: v as ScanSettings["information"],
                  filter: false,
                }),
              )
            }
          />
          {known && (
            <ToggleSetting
              label="Filter after scan"
              checked={filter}
              onChange={(enabled) =>
                setScenario(scenario({ ...settings, filter: enabled }))
              }
            />
          )}
        </>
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
            Input partitions describe how the dataset was stored, not another
            operator. Each colored band identifies the original partition. We
            checked the assignments using ride IDs in DataFusion 56. The target
            partition count is a request, not a guarantee. Each scan partition
            produces an output stream. That does not imply a dedicated worker.
          </p>
          <p>
            Choose Physical plan only. Labels such as P0·1 identify planned
            slots only. The original groups, row counts and batch size are
            unknown. We model one return per slot. Both four-partition examples
            have the same scan plan.
          </p>
          <p>
            In the split example the session batch size is 512. B1.1 and B1.2
            are two returns from B1. The plan still counts B1 once.
          </p>
          <p>
            Filter after scan selects a plan with a separate FilterExec. It
            keeps even ride IDs and combines matches within each partition. A
            short final batch is returned when the scan stream ends. The file
            examples instead model filtering inside the reader.
          </p>
          <p>
            Each scan step polls every open stream once. With FilterExec, the
            next event shows the filter consuming the batch. Only batches still
            in transit appear between operators. Inspect data keeps the complete
            history. This is a teaching schedule, not recorded timing.
          </p>
        </div>
      }
    >
      {(time, inspect) => {
        const state = lessonSnapshot(run, time);
        const planning = known && time < 1;
        const read = state.lanes.reduce((n, l) => n + l.read, 0);
        return (
          <article className="run-card operator-card" data-testid="memory-scan">
            <div className="run-title">
              <div>
                <h2>
                  {planning
                    ? "Before execution · Input data"
                    : state.returned === 0
                      ? "Before execution · Physical plan"
                      : state.status === "complete"
                        ? "All streams ended"
                        : "Scanning memory"}
                </h2>
                {filter && (
                  <code className="run-subtitle">
                    FilterExec: CAST(ride_id@0 AS Int64) % 2 = 0
                  </code>
                )}
                <code className="run-subtitle">
                  {filter && "└ "}
                  DataSourceExec: partitions={plan.partitions},
                  partition_sizes=[{plan.partitionSizes.join(", ")}]
                </code>
              </div>
            </div>
            <p className="merge-decision">
              {known ? (
                <>
                  <strong>Input data:</strong> 2 partitions × 8 RecordBatches ×
                  1,024 rows = 16,384 rides · No declared order
                  <br />
                  <strong>Session:</strong> Target partitions:{" "}
                  {plan.targetPartitions} · Batch size:{" "}
                  {plan.batchSize.toLocaleString("en-US")} rows
                  {example === "split" &&
                    " · Each input batch returns in two pieces."}
                  {filter && (
                    <>
                      <br />
                      <strong>Filter after scan:</strong> FilterExec keeps even
                      ride IDs and combines matches in each partition.
                    </>
                  )}
                </>
              ) : (
                <>
                  <strong>Physical plan only:</strong> We know the{" "}
                  {plan.partitions} scan partitions and their assigned batch
                  counts. Input partitions, row counts and session settings are
                  unknown. We model one return per assigned batch. Filtering
                  needs input data.
                </>
              )}
            </p>
            {planning ? (
              <MemoryAssignments batches={plan.batches} inspect={inspect} />
            ) : (
              <MemoryScanFlow
                frame={scanFrame(run.scan, run.scheduleByLane, time)}
                inspect={inspect}
                filter={state.filter}
              />
            )}
            {state.filter && (
              <p className="merge-decision" data-testid="filter-totals">
                <strong>FilterExec:</strong> {state.filter.returned} batches
                returned · {state.filter.rows.toLocaleString("en-US")} rows
                returned
              </p>
            )}
            <ScanStats
              profile="memory"
              counts={{
                partitions: plan.partitions,
                readBatches: read,
                readRows: state.readRows,
                outputBatches: state.returned,
                outputRows: state.rows,
              }}
              extra={
                <div>
                  <strong>
                    {plan.partitionSizes.reduce((sum, n) => sum + n, 0)}
                  </strong>
                  <span>batches assigned</span>
                </div>
              }
            />
          </article>
        );
      }}
    </OperatorFrame>
  );
};
