import type { MemoryScanRun } from "./memoryScan.ts";
import type { OperatorMilestone } from "./operatorMilestones.ts";
import type { Comparison, ScanEvent } from "./source.ts";

function add(
  stops: OperatorMilestone[],
  id: string,
  label: string,
  event?: { at: number },
) {
  if (event) stops.push({ id, label, at: event.at });
}

/** The two file orders read in lockstep. Compare reads, not file opens
 * (which can happen at zero), and don't require surviving rows. */
function differentRead(events: ScanEvent[]) {
  const reads = new Map<number, ScanEvent>();
  for (const e of events) {
    if (e.kind !== "read") continue;
    const other = reads.get(e.partition);
    if (
      other?.at === e.at &&
      other.runId !== e.runId &&
      other.fileId !== e.fileId
    )
      return e;
    reads.set(e.partition, e);
  }
}

export function fileScanMilestones({
  runs,
  events,
}: Comparison): OperatorMilestone[] {
  const stops: OperatorMilestone[] = [];
  add(
    stops,
    "first-filter",
    "First filter check",
    events.find((e) => e.kind === "filter"),
  );
  add(
    stops,
    "first-output",
    "First output",
    events.find((e) => e.kind === "batch" && e.rows > 0),
  );
  add(
    stops,
    "first-file-end",
    "First file ends",
    events.find((e) => e.kind === "file-end"),
  );
  if (runs.length === 2 && runs[0].groups.length === runs[1].groups.length)
    add(stops, "different-read", "File reads differ", differentRead(events));

  // A target may exceed the number of files. Name each actual stream
  // count once, and wait for its longest group, even on uneven assignments.
  const ends = events.filter((e) => e.kind === "end");
  const last = ends.at(-1);
  const counts = new Set<number>();
  for (const run of runs) {
    const count = run.groups.length;
    const ended = ends.filter((e) => e.runId === run.id);
    const end = ended.at(-1);
    if (
      !end ||
      ended.length !== count ||
      end.at === last?.at ||
      counts.has(count)
    )
      continue;
    counts.add(count);
    add(stops, `scan-end-${count}`, `${count}-stream scan ends`, end);
  }
  if (ends.length === runs.reduce((sum, run) => sum + run.groups.length, 0))
    add(stops, "complete", "All scans ended", last);
  return stops.sort((a, b) => a.at - b.at);
}

/** Scan returns and FilterExec returns are different edges. The latter
 * can happen at handoff, at stream end, or never. */
export function memoryScanMilestones(
  events: MemoryScanRun["events"],
): OperatorMilestone[] {
  const stops: OperatorMilestone[] = [];
  const first = (kind: string) => events.find((e) => e.kind === kind);
  const scan = events.filter((e) => e.kind === "Scan → batch");
  const filter = events.filter((e) => e.kind === "FilterExec → batch");
  add(stops, "ready", "Partitions ready", first("Scan partition ready"));
  add(stops, "first-scan", "First scan batch", scan[0]);
  add(
    stops,
    "second-piece",
    "Second piece",
    scan.find(({ partition, state }) => {
      const lane = state.lanes[partition];
      return lane.returned > lane.read;
    }),
  );
  add(
    stops,
    "filter-hold",
    "Filter holds matches",
    first("FilterExec → hold matches"),
  );
  add(
    stops,
    "no-matches",
    "No matches in batch",
    first("FilterExec → no matches"),
  );
  add(stops, "first-filter-output", "First filter output", filter[0]);
  if (scan.at(-1)?.at !== scan[0]?.at)
    add(stops, "last-scan", "Last scan batch", scan.at(-1));
  if (filter.at(-1)?.at !== filter[0]?.at)
    add(stops, "last-filter-output", "Last filter output", filter.at(-1));
  const end = first("End of stream");
  const complete = events.find((e) => e.state.status === "complete");
  if (end && complete && end.at < complete.at)
    add(stops, "first-end", "First stream ends", end);
  add(stops, "complete", "All streams ended", complete);
  return stops.sort((a, b) => a.at - b.at);
}
