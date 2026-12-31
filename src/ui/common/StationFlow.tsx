import { useEffect, useState } from "react";
import type { PlanRow } from "../../core/planStream.ts";
import { DataTable, type FrameRun } from "./OperatorFrame.tsx";

type Step = { at: number; partition: number; kind: string; id?: string };
export function stationTimeline(steps: Step[]): FrameRun {
  return {
    time: Math.max(...steps.map((s) => s.at)),
    initial: { status: "running" },
    events: steps
      .sort((a, b) => a.at - b.at)
      .map(({ at, partition, kind, id }, i) => ({
        at,
        partition,
        kind,
        sequence: i + 1,
        ids: id ? [id] : [],
        state: { status: i === steps.length - 1 ? "complete" : "running" },
      })),
  };
}

export const StationRows = ({
  title,
  columns,
  rows,
}: {
  title: string;
  columns: readonly string[];
  rows: readonly PlanRow[];
}) => {
  // Preserve the source row reference when the station schema itself has an id.
  const rowId = columns.includes("id") ? "row ID" : "id";
  return (
    <>
      <h3>{title}</h3>
      <DataTable
        columns={[rowId, ...columns, "source IDs"]}
        rows={rows.map((r) => ({
          [rowId]: r.id,
          ...r.cells,
          "source IDs": (r.lineage ?? [r.id]).join(", "),
        }))}
      />
    </>
  );
};

export function useReducedMotion() {
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [media]);
  return reduced;
}
