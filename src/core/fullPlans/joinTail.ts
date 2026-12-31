import { prepareAggregate } from "../aggregatePlan.ts";
import { checkTime, type PlanBatch, type PlanRow } from "../planStream.ts";
import { prepareProjection } from "../projectionPlan.ts";
import { transfer, type TimedPeakEvent } from "./peakPlayback.ts";

type Peak = { station: number; name: string; trips: number };
type NamedBatch = { id: string; rows: number; values: Peak[] };

// Illustrative work intervals matching peakPlayback, not measured latency.
const maxWork = 0.875;
const projectionWork = 0.75;
const maxColumn = "max(h.trips)";
const alias = "busiest_hour_trips";

function value(cells: PlanRow["cells"], column: string): Peak {
  const { id, name } = cells;
  const trips = cells[column];
  if (
    typeof id !== "number" ||
    typeof name !== "string" ||
    typeof trips !== "number"
  )
    throw new Error(`Expected id, name and ${column} from the join plan`);
  return { station: Number(id), name, trips };
}

/** Each pinned join stream returns one nonempty remainder at local EOF.
 * Consume it on arrival, then poll EOF separately to flush remaining groups. */
export function joinTail(
  layout: "original" | "ranges",
  outputs: readonly (readonly PlanBatch[])[],
  batchSize: number,
) {
  const clustered = layout === "ranges";
  const keys = new Map<string, Pick<Peak, "station" | "name">>();
  const inputs: NamedBatch[] = [];
  const batches = outputs.map((part, partition) => {
    if (part.length !== 1 || !part[0].rows.length)
      throw new Error("Expected one nonempty join batch per partition");
    const [batch] = part;
    checkTime(batch.at);
    const start = batch.at + transfer;
    const values = batch.rows.map(({ cells }) => value(cells, "trips"));
    inputs.push({ id: batch.id, rows: values.length, values });
    const rows = values.map(({ station, name, trips }, i) => {
      const key = JSON.stringify([station, name]);
      keys.set(key, { station, name });
      return {
        id: batch.rows[i].id,
        lineage: [batch.id],
        kind: "raw" as const,
        key,
        clusterKey: clustered ? String(station) : undefined,
        value: trips,
      };
    });
    return [{ id: batch.id, partition, start, at: start + maxWork, rows }];
  });
  const { run } = prepareAggregate(
    {
      mode: "SinglePartitioned",
      fn: "MAX",
      keys: ["id", "name"],
      partitions: outputs.length,
      order: clustered ? "clustered" : "unordered",
      groupClusteringMode: clustered ? "Partial([0])" : undefined,
    },
    {
      batches,
      endAt: batches.map(([batch]) => batch.at + maxWork),
      outputBatchSize: batchSize,
    },
  );
  if (!run) throw new Error("Missing MAX execution");

  // Compact each Basic poll, keeping its last group snapshot (after flush)
  // and the exact batch it returned. Neither layout splits a single flush.
  const events: TimedPeakEvent[] = [];
  const producers = new Map<string, TimedPeakEvent>();
  const projections = outputs.map((): PlanBatch[] => []);
  for (const event of run.events) {
    const { at, partition: p, kind } = event;
    if (kind === "input" || kind === "input-end") {
      const [batch] = batches[p];
      events.push({
        node: "max",
        partition: p,
        step: 0,
        sequence: 0,
        start: kind === "input" ? batch.start : batch.at,
        at,
        until: at + transfer,
        input: kind === "input" ? inputs[p] : undefined,
        ended: kind === "input-end",
      });
    }
    const poll = events.at(-1)!;
    if (kind === "groups")
      poll.open = event.groups!.map(({ key, max }) => ({
        ...keys.get(key)!,
        trips: max!,
      }));
    if (kind !== "output") continue;
    if (poll.output) throw new Error("Unsupported split MAX flush");
    const values = event.rows!.map((row) => {
      if (row.kind !== "value" || row.fn !== "MAX")
        throw new Error("Expected final MAX values");
      return { ...keys.get(row.key)!, trips: row.value };
    });
    const id = `max:${event.batchId}`;
    poll.output = { id, rows: values.length, values };
    poll.sequence = projections[p].length + 1;
    producers.set(id, poll);
    projections[p].push({
      id,
      start: poll.until,
      at: poll.until + projectionWork,
      rows: values.map(({ station, name, trips }, i) => ({
        id: event.rows![i].id,
        cells: { id: station, name, [maxColumn]: trips },
      })),
    });
  }

  const projection = prepareProjection(
    {
      partitions: outputs.length,
      inputColumns: ["id", "name", maxColumn],
      expressions: [
        { kind: "column", input: "id", output: "id" },
        { kind: "column", input: "name", output: "name" },
        { kind: "column", input: maxColumn, output: alias },
      ],
    },
    { batches: projections, endAt: projections.map((part) => part.at(-1)!.at) },
  );
  if (!projection.run) throw new Error("Missing result projection");
  const results: Peak[] = [];
  const work = projection.run.work
    .flat()
    .sort((a, b) => a.input.at - b.input.at);
  for (const { partition, input, output } of work) {
    const { at } = input;
    const producer = producers.get(input.id)!;
    const values = output.rows.map(({ cells }) => value(cells, alias));
    results.push(...values);
    events.push({
      node: "result",
      partition,
      step: 0,
      input: producer.output,
      sequence: producer.sequence,
      start: producer.until,
      at,
      until: at + transfer,
      output: { id: `result:${output.id}`, rows: values.length, values },
      ended: at === projection.run.endAt[partition],
    });
  }
  events.sort((a, b) => a.at - b.at);
  return { events, results };
}
