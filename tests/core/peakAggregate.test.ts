import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateFrame,
  prepareAggregate,
} from "../../src/core/aggregatePlan.ts";
import {
  peakAggregateInput,
  simulateHourlyPeak,
} from "../../src/core/fullPlans/hourlyPeak.ts";
import { peakPlayback } from "../../src/core/fullPlans/peakPlayback.ts";

// Cross-check the compact Full Plans events against the Basic Operator with
// full lineage here, without building a second trace in the browser.
for (const [layout, pressure] of [
  ["original", false],
  ["original", true],
  ["ranges", false],
] as const) {
  test(`${layout} (pressure: ${pressure}): shared AggregateExec agrees at every return and group update`, () => {
    const run = peakPlayback(simulateHourlyPeak(layout, { pressure }));
    for (const node of run.nodes) {
      if (node.op !== "AggregateExec") continue;
      const streams = run.scan.map((_, p) =>
        run.events.filter((e) => e.node === node.id && e.partition === p),
      );
      const prepared = prepareAggregate(
        {
          mode: node.mode,
          fn: node.fn,
          keys: node.keys,
          partitions: streams.length,
          order: node.clustering === "Full" ? "clustered" : "unordered",
        },
        {
          outputBatchSize: run.batchSize,
          endAt: streams.map((events) => events.find((e) => e.ended)!.at),
          batches: streams.map((events) =>
            events.flatMap(({ partition, input, start, at }, i) => {
              if (!input) return [];
              const next = events[i + 1];
              return [
                {
                  partition,
                  id: input.id,
                  start,
                  at,
                  pressureAt: next?.pressureFlush ? next.at : undefined,
                  rows: input.values.map((_, index) =>
                    peakAggregateInput(node, input, index),
                  ),
                },
              ];
            }),
          ),
        },
      );
      for (const [p, events] of streams.entries()) {
        let delivered = 0;
        for (const event of events) {
          const frame = aggregateFrame(prepared, event.at).snapshot!;
          assert.equal(frame.ended[p], event.ended);
          const output = frame.outputs[p].slice(delivered);
          delivered += output.length;
          const values = (rows: typeof event.open) =>
            (rows ?? []).map(({ station, hour, trips }) => [
              hour === undefined
                ? String(station)
                : `${station}@${String(hour).padStart(2, "0")}`,
              trips,
            ]);
          assert.deepEqual(
            frame.groups[p].map((g) => [g.key, g.max ?? g.count]),
            values(event.open),
          );
          assert.deepEqual(
            output.map((row) => {
              if (row.kind === "value") return [row.key, row.value];
              assert.equal(row.kind, "state");
              assert.ok(row.fn === "MAX" || row.fn === "COUNT");
              return [row.key, row.fn === "MAX" ? row.max : row.count];
            }),
            values(event.output?.values),
          );
        }
      }
    }
  });
}
