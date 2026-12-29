import { eventCountAt, snapshotAfter } from "../../../core/source.ts";
import type { Comparison } from "../../../core/source.ts";
import { ParallelScanRunCard } from "./ParallelScanRunCard.tsx";
import type { prepareSourcePresentation } from "./sourcePresentation.ts";

/** One run card per partition count, then a note on the model's assumptions. */
export const ParallelScanScene = ({
  comparison,
  presentation,
  reducedMotion,
  time,
  onSelect,
}: {
  comparison: Comparison;
  presentation: ReturnType<typeof prepareSourcePresentation>;
  reducedMotion: boolean;
  time: number;
  onSelect: (runId: string, partition: number) => void;
}) => {
  const count = time === 0 ? 0 : eventCountAt(comparison, time);
  const states = snapshotAfter(comparison, count);
  return (
    <>
      <section
        className="comparison-grid"
        aria-label="Parallel scan comparison"
      >
        {comparison.runs.map((run, index) => (
          <ParallelScanRunCard
            key={run.id}
            comparison={comparison}
            run={run}
            state={states[index]}
            time={time}
            eventCount={count}
            reducedMotion={reducedMotion}
            batchHistory={presentation.runs.get(run.id)!}
            onSelect={(partition) => onSelect(run.id, partition)}
          />
        ))}
      </section>
      <p className="model-note">
        Inside: last consumed read → batch · illustrative timing · equal-cost
        files ·{" "}
        {comparison.input.filterEnabled
          ? `keep ${comparison.input.keepPercent}% of rows · scan work stays the same`
          : `${comparison.input.batchesPerFile} ${comparison.input.batchesPerFile === 1 ? "batch" : "batches"} per file`}
      </p>
    </>
  );
};
