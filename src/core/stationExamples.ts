import { prepareAggregate } from "./aggregatePlan.ts";
import type { AggregateOrder } from "./aggregate.ts";
import { prepareHashJoin } from "./hashJoinPlan.ts";
import type { PlanRow } from "./planStream.ts";

/** Independent synthetic inputs and illustrative schedules, not a connected plan. */
export function stationJoin(
  partitions: 1 | 2,
  outputBatchSize: number,
  project: boolean,
) {
  const batch = (id: string, at: number, cells: PlanRow["cells"][]) => ({
    id,
    at,
    rows: cells.map((cells, i) => ({ id: `${id}.${i + 1}`, cells })),
  });
  const prepared = prepareHashJoin(
    {
      partitions,
      mode: "partitioned",
      type: "inner",
      nullsEqual: false,
      keyType: "int32",
      build: { key: "station", columns: ["station", "name"] },
      probe: { key: "ref", columns: ["ref", "hour"] },
      projection: project ? [3, 1] : undefined,
    },
    {
      outputBatchSize,
      build: {
        batches: [
          [
            batch("B1", 1, [
              { station: 1, name: "Park" },
              { station: 2, name: "Pier" },
            ]),
          ],
          [
            batch("B2", 2, [{ station: 3, name: "Lake" }]),
            batch("B3", 5, [{ station: 4, name: "Hill" }]),
          ],
        ].slice(0, partitions),
        endAt: [2, 6].slice(0, partitions),
      },
      buildReadyAt: [3, 7].slice(0, partitions),
      probeTiming: "availability",
      probe: {
        batches: [
          [
            batch("R1", 2, [
              { ref: 1, hour: 9 },
              { ref: 2, hour: 9 },
            ]),
            batch("R2", 5, [
              { ref: 1, hour: 10 },
              { ref: 1, hour: 11 },
            ]),
            batch("R3", 7, [{ ref: 9, hour: 12 }]),
            batch("R4", 9, [{ ref: 2, hour: 13 }]),
          ],
          [
            batch("R5", 3, [
              { ref: 3, hour: 9 },
              { ref: 4, hour: 10 },
            ]),
            batch("R6", 9, [{ ref: 3, hour: 11 }]),
            batch("R7", 11, [{ ref: 4, hour: 12 }]),
          ],
        ].slice(0, partitions),
        endAt: [11, 13].slice(0, partitions),
      },
    },
  );
  return { ...prepared, run: prepared.run! };
}

export const RIDE_GROUP_KEYS = ["stationID", "time"] as const;

// Fixture-only tuple encoding. For stations 1–9 the opaque keys compare in
// numeric (station, hour) order, including the transition from 09 to 10.
export function stationHour(key: string): [number, number] {
  const [station, hour] = JSON.parse(key);
  return [station, Number(hour)];
}
export const stationHourKey = (station: number, hour: number) =>
  JSON.stringify([station, String(hour).padStart(2, "0")]);

const rides = [
  [
    [1, 9],
    [1, 10],
    [1, 9],
  ],
  [
    [1, 11],
    [1, 10],
  ],
  [
    [2, 9],
    [2, 8],
  ],
  [
    [2, 8],
    [3, 10],
    [3, 9],
  ],
] as const;

/** Reorder only the supplied fixture. AggregateExec never sorts its input. */
export function stationCounts(
  partitions: number,
  outputBatchSize: number,
  order: AggregateOrder | "partially-clustered" = "partially-clustered",
) {
  if (!Number.isInteger(partitions) || partitions < 1 || partitions > 3)
    throw new Error("Expected one to three station partitions");
  const batches = Array.from({ length: partitions }, (_, partition) => {
    const rows = rides.flatMap((batch, i) =>
      batch.map(([base, hour], j) => {
        const station = base + 3 * partition;
        const id = `P${partition}-B${i + 1}.${j + 1}`;
        return {
          id,
          key: stationHourKey(station, hour),
          clusterKey: String(station),
          kind: "raw" as const,
          value: 1,
          lineage: [id],
        };
      }),
    );
    // In the fully clustered case (2, 08:00) stays together but station 2
    // returns at 09:00 after station 3. Only the complete pair is contiguous.
    const ordered =
      order === "unordered"
        ? [0, 5, 8, 1, 6, 2, 9, 3, 4, 7].map((i) => rows[i])
        : order === "clustered"
          ? [6, 7, 8, 5, 9, 0, 2, 1, 4, 3].map((i) => rows[i])
          : order === "sorted"
            ? rows.sort((a, b) => a.key.localeCompare(b.key))
            : rows;
    let start = 0;
    return rides.map((batch, i) => {
      const slice = ordered.slice(start, start + batch.length);
      start += batch.length;
      return {
        id: `P${partition}-B${i + 1}`,
        partition,
        at: 2 * (i + 1) + partition,
        rows: slice,
      };
    });
  });
  const prepared = prepareAggregate(
    {
      partitions,
      mode: partitions === 1 ? "Single" : "SinglePartitioned",
      fn: "COUNT",
      keys: RIDE_GROUP_KEYS,
      order: order === "partially-clustered" ? "clustered" : order,
      groupClusteringMode:
        order === "partially-clustered" ? "Partial([0])" : undefined,
    },
    {
      outputBatchSize,
      batches,
      endAt: batches.map((_, p) => 10 + p),
    },
  );
  return { ...prepared, run: prepared.run! };
}
