import { useState } from "react";
import type { ReactNode } from "react";
import { PartitionedScanLesson } from "../partitionedScan/PartitionedScanLesson.tsx";
import { ParallelScanLesson } from "./ParallelScanLesson.tsx";

const EXAMPLES = [
  ["parallel", "Parallel scans"],
  ["partitioned", "Partitioning & file order"],
] as const;

/** The DataSourceExec lesson: a switch between its two scan examples. */
export const SourceLesson = ({ picker }: { picker?: ReactNode }) => {
  const [view, setView] = useState<"parallel" | "partitioned">("parallel");
  const navigation = (
    <nav className="scan-view-switch" aria-label="Scan examples">
      {EXAMPLES.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={view === id}
          onClick={() => setView(id)}
        >
          {label}
        </button>
      ))}
    </nav>
  );
  return view === "partitioned" ? (
    <PartitionedScanLesson picker={picker} navigation={navigation} />
  ) : (
    <ParallelScanLesson picker={picker} navigation={navigation} />
  );
};
