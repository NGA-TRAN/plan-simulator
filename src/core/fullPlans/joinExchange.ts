import type { PlanBatch } from "../planStream.ts";
import { prepareRepartition } from "../repartitionPlan.ts";
import { transfer } from "./peakPlayback.ts";

/** The two mixed join exchanges must agree on station ownership. This
 * assignment illustrates colocation, not DataFusion's native hash buckets. */
export function stationExchange(
  key: "id" | "station_id",
  inputs: PlanBatch[],
  batchSize: number,
) {
  const rows = new Map(
    inputs.flatMap((b) => b.rows.map((r) => [r.id, r] as const)),
  );
  const destinations = new Map<string, number>();
  const batches = inputs.map((input) => {
    const start = input.at + transfer;
    return [
      {
        id: input.id,
        start,
        at: start + 1,
        rows: input.rows.map((row) => {
          const station = row.cells[key];
          if (typeof station !== "number")
            throw new Error("Expected a station ID");
          destinations.set(String(station), station % 4);
          return { id: row.id, key: String(station) };
        }),
      },
    ];
  });
  const exchange = prepareRepartition(
    { mode: "hash", inputs: inputs.length, outputs: 4, keys: [key] },
    {
      batches,
      destinations,
      outputBatchSize: batchSize,
      endAt: batches.map(([b]) => b.at),
    },
  );
  const outputs: PlanBatch[] = Array.from({ length: 4 }, (_, p) => {
    const returned = exchange.run!.events.filter(
      (e) => e.kind === "output" && e.output === p,
    );
    if (returned.length !== 1)
      throw new Error("Expected one station exchange tail per output");
    const event = returned[0];
    return {
      id: `${key}:${event.batchId}`,
      at: event.at,
      rows: event.rows!.map((r) => rows.get(r.id)!),
    };
  });
  return {
    key,
    inputs,
    outputs,
    work: exchange.work!,
    run: exchange.run!,
    batchSize,
  };
}

export type StationExchange = ReturnType<typeof stationExchange>;
