import type { ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import { scanFrame } from "../../../core/memoryScanFrame.ts";
import {
  DEFAULT_MEMORY_SCAN,
  scanLesson,
  memoryScanExamples,
  type MemoryScanRun,
  type ScanSettings,
} from "../../../core/memoryScan.ts";
import { memoryScanMilestones } from "../../../core/scanMilestones.ts";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { MemoryScanFlow } from "./MemoryScanFlow.tsx";
import { MemoryAssignments } from "./MemoryAssignments.tsx";
import { ScanFilterSettings } from "./ScanFilterSettings.tsx";
import { ScanStats } from "./ScanStats.tsx";
import { useScanSettings } from "./useScanSettings.ts";

const examples = [
  { value: "four", label: "More scan partitions" },
  { value: "three", label: "Uneven scan partitions" },
  { value: "split", label: "Splitting RecordBatches" },
];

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
          <h3>
            FilterExec · {filter.keepPercent}%{" "}
            {filter.unit === "percent" ? "assumed" : "kept"} per scan batch
          </h3>
          <DataTable
            columns={
              filter.unit === "percent"
                ? ["Partition", "From", "Step", "Modeled fill", "Rows"]
                : ["Partition", "From", "Step", "Rows"]
            }
            rows={filter.partitions.flatMap((part, p) =>
              part.batches.map((b) => ({
                Partition: `P${p}`,
                From: b.from.join(", "),
                Step: b.at,
                "Modeled fill":
                  b.fillPercent === undefined ? undefined : `${b.fillPercent}%`,
                Rows: b.rows ?? "Unknown",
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
  const {
    run,
    config,
    onDefault,
    settings: { draft, onChange, error },
  } = useScanSettings(
    DEFAULT_MEMORY_SCAN,
    ({ filter, keepPercent, ...rest }) => ({
      ...rest,
      filterEnabled: filter,
      keepPercent: String(keepPercent),
    }),
    ({ filterEnabled, keepPercent, ...rest }) => ({
      ...rest,
      filter: filterEnabled,
      keepPercent: keepPercent === "" ? NaN : Number(keepPercent),
    }),
    scanLesson,
  );
  const { example, information } = config;
  const filter = run.initial.filter;
  const plan = memoryScanExamples[example];
  const known = information === "data";
  const planOnly = draft.information === "plan";
  return (
    <OperatorFrame
      picker={picker}
      navigation={navigation}
      operator="DataSourceExec"
      title="In-memory scans"
      subtitle="How does DataFusion organize in-memory batches into scan partitions?"
      modelNote="DataFusion 56 memory plans · modeled polls and timing · one output stream per scan partition, not necessarily one worker"
      run={run}
      milestones={memoryScanMilestones(run.events)}
      onDefault={onDefault}
      settings={
        <>
          <form onSubmit={(event) => event.preventDefault()} noValidate>
            <SelectSetting
              label="Scan example"
              options={
                planOnly
                  ? [
                      { value: "four", label: "Four scan partitions" },
                      { value: "three", label: "Uneven scan partitions" },
                    ]
                  : examples
              }
              value={
                planOnly && draft.example === "split" ? "four" : draft.example
              }
              onChange={(v) =>
                onChange({ ...draft, example: v as ScanSettings["example"] })
              }
            />
            <SelectSetting
              label="Input information"
              value={draft.information}
              options={[
                { value: "data", label: "Physical plan and input data" },
                { value: "plan", label: "Physical plan only" },
              ]}
              onChange={(v) =>
                onChange({
                  ...draft,
                  information: v as ScanSettings["information"],
                })
              }
            />
            <ScanFilterSettings
              stage={planOnly ? "plan" : "after"}
              draft={draft}
              onChange={(change) => onChange({ ...draft, ...change })}
            />
          </form>
          {error && (
            <p role="alert" className="error">
              {error}. Showing the last valid settings.
            </p>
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
            operator. Blue and amber bands identify the original partition. We
            checked the assignments using ride IDs in DataFusion 56. The target
            partition count is a request, not a guarantee. Each scan partition
            produces an output stream. That does not imply a dedicated worker.
          </p>
          <p>
            Choose Physical plan only. Labels such as P0·1 identify planned
            slots only. A gray band means the original partition is unknown. Row
            counts and batch size are also unknown. We model one return per
            slot. Both four-partition examples have the same scan plan.
          </p>
          <p>
            In the split example the session batch size is 512. B1.1 and B1.2
            are two returns from B1. The plan still counts B1 once.
          </p>
          <p>
            Filter after scan adds a separate FilterExec. Rows kept (%) defaults
            to 30% in every scan example. With input data, we select a predicate
            that keeps that fraction of each return, rounded down to whole rows.
            At 50% it keeps even ride IDs. File scans instead model filtering
            inside the reader.
          </p>
          <p>
            With the physical plan only, the filter always tests for even ride
            IDs. The percentage is an assumption about how many IDs match. We
            model each scan return as one full batch. At 30%, four returns could
            fill one batch and 20% of a second. The plan alone cannot tell us
            the actual output batch or row counts.
          </p>
          <p>
            When more than half a batch matches, FilterExec returns it directly.
            Otherwise it combines matches in the same partition until a batch
            fills, returning any remainder at end of stream. An input can
            contribute to two outputs. No matches means no output batch.
          </p>
          <p>
            Select a dashed buffer to see where its rows came from. At 30% in
            the default example, B1–B3 contribute 921 rows. B4 fills the first
            batch and leaves 204 rows for the next one.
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
                    FilterExec: {filter.predicate}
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
                      <strong>Filter after scan:</strong> {filter.keepPercent}%
                      · {filter.keptPerBatch.toLocaleString("en-US")} rows kept
                      per scan batch.{" "}
                      {filter.keepPercent === 0
                        ? "No batches returned."
                        : filter.keepPercent > 50
                          ? "Each filtered batch returns directly."
                          : "Matches combine within each partition."}
                    </>
                  )}
                </>
              ) : (
                <>
                  <strong>Physical plan only:</strong> We know the{" "}
                  {plan.partitions} scan partitions and their assigned batch
                  counts. Input partitions, row counts and session settings are
                  unknown. We model one return per assigned batch.
                  {filter && (
                    <>
                      <br />
                      <strong>Simulation assumption:</strong> Each scan batch is
                      full and {filter.keepPercent}% of its ride IDs are even.
                    </>
                  )}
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
                <strong>FilterExec:</strong>{" "}
                {state.filter.rows === undefined
                  ? `${state.filter.returned} modeled batches · Actual batch and row counts unknown`
                  : `${state.filter.returned} batches returned · ${state.filter.rows.toLocaleString("en-US")} rows returned`}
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
