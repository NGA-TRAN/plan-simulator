import { useState } from "react";
import type { ReactNode } from "react";
import { PartitionedScanLesson } from "../partitionedScan/PartitionedScanLesson.tsx";
import { MemoryScanLesson } from "./MemoryScanLesson.tsx";
import { ParallelScanLesson } from "./ParallelScanLesson.tsx";

const EXAMPLES = [
  ["parallel", "Parallel file scans"],
  ["partitioned", "File partitioning & order"],
  ["memory", "In-memory scans"],
] as const;

export const SourceLesson = ({ picker }: { picker?: ReactNode }) => {
  const [view, setView] = useState<(typeof EXAMPLES)[number][0]>("parallel");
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
  if (view === "memory")
    return <MemoryScanLesson picker={picker} navigation={navigation} />;
  return view === "partitioned" ? (
    <PartitionedScanLesson picker={picker} navigation={navigation} />
  ) : (
    <ParallelScanLesson picker={picker} navigation={navigation} />
  );
};
