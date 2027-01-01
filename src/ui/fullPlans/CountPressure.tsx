import type { PeakPlayback } from "../../core/fullPlans/peakPlayback.ts";
import type { pipelineSnapshot } from "../../core/fullPlans/hourlyPeak.ts";
import { number } from "./PeakDiagram.tsx";

type Counts = ReturnType<typeof pipelineSnapshot>["nodes"];
const openGroups = (partitions: Counts[string]) =>
  number(partitions.reduce((total, p) => total + p.open.length, 0));

export const CountGroups = ({ nodes }: { nodes: Counts }) => (
  <span className="fp-open-groups">
    Open COUNT groups:{" "}
    <strong>
      {nodes["partial-count"]
        ? `${openGroups(nodes["partial-count"])} Partial · ${openGroups(nodes.count)} Final`
        : openGroups(nodes.count)}
    </strong>
  </span>
);

export const PressureSetting = ({
  pressure,
  onChange,
}: {
  pressure: boolean;
  onChange: (enabled: boolean) => void;
}) => (
  <details className="fp-what-if" open={pressure || undefined}>
    <summary>What if?{pressure && " · Pressure on"}</summary>
    <label className="fp-follow fp-pressure">
      <input
        type="checkbox"
        checked={pressure}
        onChange={(e) => onChange(e.target.checked)}
      />
      Simulate memory pressure
    </label>
    <p>
      When a Partial hash aggregate can’t grow its memory reservation,
      DataFusion can emit partial states early. Here we assume this happens
      after every input batch for Partial COUNT. This is a teaching exercise,
      not an observed event or a Query Engine setting. Changing it resets only
      this plan.
    </p>
  </details>
);

export const PressureJumps = ({
  run,
  seek,
  explanation,
}: {
  run: Pick<PeakPlayback, "pressure" | "batchSize" | "events" | "times">;
  seek: (time: number) => void;
  explanation: string;
}) => {
  if (!run.pressure) return null;
  return (
    <div className="fp-exercise fp-jumps">
      <span>{explanation}</span>
      <button
        onClick={() => {
          // Show the cleared table with the outgoing batch already in motion.
          const flush = run.events.find((e) => e.pressureFlush)!;
          seek((flush.at + run.times[flush.step + 1]) / 2);
        }}
      >
        First flush
      </button>
      <button
        onClick={() => {
          const first = run.events.find(
            (e) => e.node === "hash-count" && e.output?.rows === run.batchSize,
          )!;
          seek((first.at + first.until) / 2);
        }}
      >
        First full batch
      </button>
    </div>
  );
};

export const pressureNote =
  "Simulated memory pressure affects only Partial COUNT in this lesson. It is not a Query Engine setting or a measured memory limit.";
