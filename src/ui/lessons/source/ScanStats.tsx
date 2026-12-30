import type { ReactNode } from "react";

type Counts = {
  partitions: number;
  readBatches: number;
  readRows?: number;
  outputBatches: number;
  outputRows?: number;
};

export const ScanStats = ({
  counts,
  extra,
  totalBatches,
  profile,
}: {
  counts: Counts;
  extra?: ReactNode;
  totalBatches?: number;
  profile: "parallel" | "partitioned" | "memory";
}) => (
  <div className="run-stats scan-stats" aria-label="Scan totals">
    <div>
      <strong>{counts.partitions}</strong>
      <span>scan partitions</span>
    </div>
    <div>
      <strong>{counts.readBatches}</strong>
      <span>batches read</span>
    </div>
    <div>
      <strong>{counts.readRows?.toLocaleString("en-US") ?? "Unknown"}</strong>
      <span>rows read</span>
    </div>
    {extra}
    <div>
      <strong
        data-testid={
          profile === "partitioned" ? "partition-scan-batches" : "batches"
        }
      >
        {counts.outputBatches}
        {totalBatches !== undefined && <small>/{totalBatches}</small>}
      </strong>
      <span>batches returned</span>
    </div>
    <div>
      <strong
        data-testid={
          profile === "partitioned" ? "partition-scan-rows" : "scan-rows"
        }
      >
        {counts.outputRows?.toLocaleString("en-US") ?? "Unknown"}
      </strong>
      <span>rows returned</span>
    </div>
  </div>
);
