import { useState } from "react";
import type { PeakRun } from "../../core/fullPlans/hourlyPeak.ts";

/** The mixed sample assigns contiguous runs of whole batches. Walk the
 * supplied assignment in either direction, independently of playback. */
export const ScanPlanning = ({ run }: { run: PeakRun }) => {
  const [selected, select] = useState(0);
  const ranges = run.scan.map((batches) => ({
    source: batches[0].source,
    label: `${batches[0].id}–${batches.at(-1)!.id}`,
    count: batches.length,
  }));
  const current = ranges[selected];
  return (
    <>
      <p>
        Before execution, DataFusion assigns the existing RecordBatches to scan
        partitions. Select a scan partition to trace its batches back to the
        input.
      </p>
      <div className="fp-assignments">
        {run.data.sourceBatches.map((count, source) => (
          <div key={source}>
            <strong>
              Input P{source} · {count} batches
            </strong>
            <div>
              {ranges.map(
                ({ source: origin, label, count }, p) =>
                  origin === source && (
                    <button
                      key={p}
                      aria-pressed={selected === p}
                      onClick={() => select(p)}
                    >
                      <span>{label}</span>
                      <span aria-hidden="true">↓</span>
                      <strong>Scan P{p}</strong>
                      <span>{count} batches</span>
                    </button>
                  ),
              )}
            </div>
          </div>
        ))}
      </div>
      <strong aria-live="polite">
        Input P{current.source} → Scan P{selected} · {current.label}
      </strong>
      <p>
        DataSourceExec reads these batches intact. The two RepartitionExec
        operators higher in the plan redistribute rows by key during execution.
      </p>
    </>
  );
};
