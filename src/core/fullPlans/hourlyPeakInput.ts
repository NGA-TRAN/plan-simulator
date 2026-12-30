import catalog from "../../fullPlans/full-plans.manifest.json" with { type: "json" };
import type { FullPlanLayout } from "../../fullPlans/contract.ts";

export type HourCount = { station: number; hour: number; trips: number };
export type RideBatch = {
  id: string;
  source: number;
  rows: number;
  /** Contributions, not raw rows or an ordering claim for mixed batches. */
  values: HourCount[];
};

// Bike share v1's public synthetic keys, indexed from zero. Only the two
// GROUP BY columns are needed. Never build a table of rides or load a worker.
// Source: plan-query-engine v0.1.0-alpha.4, src/datasets/bikeShare.ts.
function summarize(start: number, rows: number) {
  const counts = new Map<number, HourCount>();
  for (let i = start; i < start + rows; i++) {
    const station = i % 4 === 0 ? 1 : 2 + ((5 * i) % 21);
    const hour = Math.floor(i / 5) % 24;
    const key = station * 24 + hour;
    const group = counts.get(key);
    if (group) group.trips++;
    else counts.set(key, { station, hour, trips: 1 });
  }
  return [...counts.values()];
}

/** Pair the two pinned memory scans with their supplied data. The assignment
 * counts come from the plans, not from targetPartitions or a new optimizer. */
export function hourlyPeakInput(layout: FullPlanLayout) {
  const sample = catalog.lessons.find((s) => s.id === "bike-share-hourly-peak");
  if (!sample || sample.sampleVersion !== 1 || sample.dataset.version !== "1")
    throw new Error("Expected the Bike share v1 Peak hour sample");
  const data = sample.layouts.find((l) => l.id === layout);
  if (!data || data.rangeLayout !== (layout === "ranges"))
    throw new Error(`Unsupported Peak hour layout: ${layout}`);

  // The range provider orders the same keys by station and hour. Consume
  // contiguous runs in the exact supplied batch sizes, splitting at boundaries.
  const groups = data.rangeLayout
    ? summarize(0, sample.rideCount).sort(
        (a, b) => a.station - b.station || a.hour - b.hour,
      )
    : [];
  const cuts = data.cuts ?? [];
  let groupIndex = 0;
  function takeRange(source: number, rows: number) {
    const values: HourCount[] = [];
    while (rows > 0) {
      const group = groups[groupIndex];
      if (
        !group ||
        group.station < (cuts[source - 1] ?? 1) ||
        group.station >= (cuts[source] ?? Infinity)
      )
        throw new Error("Station outside the supplied range");
      const trips = Math.min(group.trips, rows);
      values.push({ ...group, trips });
      rows -= trips;
      group.trips -= trips;
      if (group.trips === 0) groupIndex++;
    }
    return values;
  }

  const supplied: RideBatch[] = [];
  let offset = 0;
  for (const [source, count] of data.sourceBatches.entries()) {
    for (let i = 0; i < count; i++) {
      const rows =
        i + 1 === count ? data.lastBatchRows[source] : data.sourceBatchRows;
      if (
        !Number.isSafeInteger(rows) ||
        rows < 1 ||
        rows > data.sourceBatchRows
      )
        throw new Error(`Invalid batch size for input partition ${source}`);
      const values = data.rangeLayout
        ? takeRange(source, rows)
        : summarize(offset, rows);
      supplied.push({ id: `B${supplied.length + 1}`, source, rows, values });
      offset += rows;
    }
  }

  // DF56 memory source: equal-sized unordered batches remain in stable order.
  // Ranges retain their supplied ownership. Neither case is an exchange.
  let cursor = 0;
  const scan = data.scanBatches.map((count, p) => {
    const lane = supplied.slice(cursor, cursor + count);
    cursor += count;
    if (data.rangeLayout && lane.some((batch) => batch.source !== p))
      throw new Error("Range scan cannot change station ownership");
    return lane;
  });
  if (
    cursor !== supplied.length ||
    offset !== sample.rideCount ||
    groupIndex !== groups.length
  )
    throw new Error("Supplied rides do not match the scan");
  return {
    scan,
    data,
    batchSize: sample.settingsProfile.batchSize,
    engineVersion: sample.provenance.dataFusionVersion,
    sampleVersion: sample.sampleVersion,
  };
}
