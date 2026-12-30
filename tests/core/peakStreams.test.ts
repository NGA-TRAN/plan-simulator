import assert from "node:assert/strict";
import test from "node:test";
import { prepareProjection } from "../../src/core/projectionPlan.ts";
import { prepareRepartition } from "../../src/core/repartitionPlan.ts";
import {
  peakGroupKey,
  simulateHourlyPeak,
  type PeakEvent,
} from "../../src/core/fullPlans/hourlyPeak.ts";
import { peakPlayback } from "../../src/core/fullPlans/peakPlayback.ts";

// Reuse the Basic Operators with the lesson's actual input and clock. Keep
// the detailed lineage trace in tests, not in the animated workspace.
type Value = NonNullable<PeakEvent["input"]>["values"][number];

for (const [layout, pressure] of [
  ["original", false],
  ["original", true],
  ["ranges", false],
] as const) {
  test(`${layout} (pressure: ${pressure}): projection and exchange returns agree with Basic Operators`, () => {
    const run = peakPlayback(simulateHourlyPeak(layout, { pressure }));
    const partitions = run.scan.length;
    for (const node of run.nodes) {
      if (node.op !== "ProjectionExec" && node.op !== "RepartitionExec")
        continue;
      const streams = run.scan.map((_, p) =>
        run.events.filter((e) => e.node === node.id && e.partition === p),
      );
      const endAt = streams.map((events) => events.find((e) => e.ended)!.at);
      if (node.op === "ProjectionExec") {
        const hourly = node.id === "trips";
        const source = hourly ? "count" : "max";
        const alias: string = node.alias;
        const prepared = prepareProjection(
          {
            partitions,
            inputColumns: hourly
              ? ["station_id", "start_hour", source]
              : ["station_id", source],
            expressions: [
              { kind: "column", input: "station_id", output: "station_id" },
              { kind: "column", input: source, output: alias },
            ],
          },
          {
            endAt,
            batches: streams.map((events) =>
              events.flatMap(({ input, start, at }) =>
                input
                  ? [
                      {
                        id: input.id,
                        start,
                        at,
                        rows: input.values.map((row, i) => ({
                          id: `${input.id}:${i}`,
                          cells: {
                            station_id: row.station,
                            ...(hourly ? { start_hour: row.hour! } : {}),
                            [source]: row.trips,
                          },
                        })),
                      },
                    ]
                  : [],
              ),
            ),
          },
        );
        for (const [p, work] of prepared.run!.work.entries()) {
          assert.deepEqual(
            work.map(({ input, output }) => [
              input.at,
              output.rows.map((r) => r.cells),
            ]),
            streams[p]
              .filter((e) => e.output)
              .map((e): [number, Record<string, number>[]] => [
                e.at,
                e.output!.values.map((row) => ({
                  station_id: row.station,
                  [alias]: row.trips,
                })),
              ]),
          );
        }
        continue;
      }

      const destinations = new Map<string, number>();
      const values = new Map<string, Value>();
      const batches = streams.map((events) =>
        events.flatMap(({ input, start, at }) => {
          if (!input) return [];
          const rows = input.values.map((row, i) => {
            const id = `${input.id}:${i}`;
            const key = peakGroupKey(row);
            values.set(id, row);
            destinations.set(
              key,
              (row.station + (node.id === "hash-count" ? row.hour! : 0)) %
                partitions,
            );
            return { id, key };
          });
          return [{ id: input.id, start, at, rows }];
        }),
      );
      const prepared = prepareRepartition(
        {
          mode: "hash",
          keys: node.keys,
          inputs: partitions,
          outputs: partitions,
        },
        { batches, endAt, destinations, outputBatchSize: run.batchSize },
      );
      for (const [p, events] of streams.entries()) {
        assert.deepEqual(
          prepared
            .run!.events.filter((e) => e.kind === "output" && e.output === p)
            .map((e) => [e.at, e.rows!.map((row) => values.get(row.id))]),
          events.filter((e) => e.output).map((e) => [e.at, e.output!.values]),
        );
      }
    }
  });
}
