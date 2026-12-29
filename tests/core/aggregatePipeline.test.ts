import test from "node:test";
import assert from "node:assert/strict";
import {
  AggregateMachine,
  aggregateSnapshot,
} from "../../src/core/aggregate.ts";
import type { AggregateBatch } from "../../src/core/aggregate.ts";
import { createAggregatePipeline } from "../../src/core/aggregatePipeline.ts";

test("three connected scenarios preserve identical data and demonstrate ordered early completion", () => {
  for (const fn of ["SUM", "AVG"] as const)
    for (const partitions of [2, 3])
      for (const rowsPerBatch of [1, 2, 3, 4]) {
        const runs = (
          ["unordered", "sorted-hash", "sorted-preserve"] as const
        ).map((scenario) =>
          createAggregatePipeline({
            fn,
            partitions,
            rowsPerBatch,
            pressure: true,
            scenario,
          }),
        );
        const results = runs.map((run) =>
          aggregateSnapshot(run.final, Infinity)
            .outputs.flat()
            .sort((a, b) => a.key.localeCompare(b.key)),
        );
        for (let i = 0; i < runs.length; i++) {
          const run = runs[i];
          const raw = run.partial.inputs
            .flatMap((p) => p.flatMap((b) => b.rows))
            .sort((a, b) => a.id.localeCompare(b.id));
          assert.deepEqual(
            raw,
            runs[0].partial.inputs
              .flatMap((p) => p.flatMap((b) => b.rows))
              .sort((a, b) => a.id.localeCompare(b.id)),
          );
          assert.equal(results[i].length, 9);
          assert.deepEqual(
            results[i].map((r) => r.kind === "value" && [r.key, r.value]),
            results[0].map((r) => r.kind === "value" && [r.key, r.value]),
          );
          assert.deepEqual(
            results[i].flatMap((r) => r.lineage).sort(),
            raw.map((r) => r.id).sort(),
          );
          assert.deepEqual(createAggregatePipeline(run.config), run);
          if (i > 0) {
            assert.equal(run.partial.order, "sorted");
            assert.equal(run.partial.config.pressure, false);
            assert.ok(
              run.partial.events.some(
                (e) => e.kind === "output" && e.reason === "boundary",
              ),
            );
          }
          assert.equal(run.final.order, i === 2 ? "sorted" : "unordered");
          if (i === 2) {
            for (const batches of run.final.inputs) {
              const keys = batches.flatMap((b) => b.rows.map((r) => r.key));
              assert.deepEqual(keys, keys.slice().sort());
            }
            assert.ok(
              run.final.events.some(
                (e) => e.kind === "output" && e.reason === "boundary",
              ),
            );
          } else
            assert.ok(
              run.final.events
                .filter((e) => e.kind === "output")
                .every((e) => e.reason === "eof"),
            );
        }
      }
  const config = {
    fn: "SUM",
    partitions: 2,
    rowsPerBatch: 4,
    pressure: false,
  } as const;
  const ordinary = createAggregatePipeline({
    ...config,
    scenario: "sorted-hash",
  });
  assert.ok(
    ordinary.final.inputs.some((batches) => {
      const keys = batches.flatMap((b) => b.rows.map((r) => r.key));
      return keys.some((key, i) => i > 0 && key < keys[i - 1]);
    }),
    "the ordinary exchange visibly interleaves sorted inputs out of order",
  );
  const ordered = createAggregatePipeline({
    ...config,
    scenario: "sorted-preserve",
  });
  const firstResult = ordered.final.events.find((e) => e.kind === "output")!;
  assert.ok(
    firstResult.at <
      Math.max(
        ...ordered.partial.events
          .filter((e) => e.kind === "end")
          .map((e) => e.at),
      ),
    "the default emits a final result while raw input is still being consumed",
  );
});

test("connected aggregation conserves raw lineage and merges weighted states across hash inputs", () => {
  for (const fn of ["AVG", "SUM"] as const)
    for (const partitions of [2, 3])
      for (const rowsPerBatch of [1, 2, 4])
        for (const pressure of [false, true]) {
          const run = createAggregatePipeline({
            fn,
            partitions,
            rowsPerBatch,
            pressure,
          });
          const raw = run.partial.inputs.flatMap((p) =>
            p.flatMap((b) => b.rows),
          );
          assert.equal(raw.length, partitions * 28);
          if (rowsPerBatch === 4)
            assert.ok(
              run.partial.inputs.every(
                (batches) =>
                  batches.length === 7 &&
                  batches.every((batch) => batch.rows.length === 4),
              ),
            );
          const partial = aggregateSnapshot(
            run.partial,
            Infinity,
          ).outputs.flat();
          const final = aggregateSnapshot(run.final, Infinity).outputs.flat();
          assert.equal(final.length, 9);
          assert.deepEqual(
            final.flatMap((r) => r.lineage).sort(),
            raw.map((r) => r.id).sort(),
          );
          for (const result of final) {
            assert.equal(result.kind, "value");
            const members = raw.filter((r) => r.key === result.key);
            const sum = members.reduce(
              (n, r) => n + (r.kind === "raw" ? r.value : 0),
              0,
            );
            assert.equal(
              result.kind === "value" && result.value,
              fn === "SUM" ? sum : sum / members.length,
            );
          }
          const transported = run.final.inputs.flatMap((p) =>
            p.flatMap((b) => b.rows),
          );
          assert.deepEqual(
            transported.slice().sort((a, b) => a.id.localeCompare(b.id)),
            partial.slice().sort((a, b) => a.id.localeCompare(b.id)),
          );
          assert.deepEqual(
            run.final.inputs.map((p) =>
              [...new Set(p.flatMap((b) => b.rows.map((r) => r.key)))].sort(),
            ),
            [
              ["A", "D", "G"],
              ["B", "E", "H"],
              ["C", "F", "I"],
            ],
          );
          assert.ok(
            run.partial.inputs.every(
              (p) =>
                new Set(p.flatMap((b) => b.rows.map((r) => r.key))).size === 9,
            ),
          );
          assert.ok(partial.every((r) => r.kind === "state" && r.fn === fn));
          if (fn === "SUM") assert.ok(partial.every((r) => !("count" in r)));
          assert.equal(aggregateSnapshot(run.final, run.duration).done, true);
        }
});

test("pipeline arrivals follow upstream emission and final waits for every contributing input", () => {
  const run = createAggregatePipeline({
    fn: "AVG",
    partitions: 3,
    rowsPerBatch: 2,
    pressure: true,
  });
  for (const link of run.partialLinks) {
    const emitted = run.partial.events.find(
      (e) => e.batchId === link.id && e.kind === "output",
    )!;
    assert.ok(link.start >= emitted.at);
    const received = run.repartition.events.find(
      (e) => e.batchId === link.id && e.kind === "input",
    )!;
    assert.equal(received.at, link.end);
  }
  for (const link of run.finalLinks) {
    const emitted = run.repartition.events.find(
      (e) => e.batchId === link.id && e.kind === "output",
    )!;
    assert.ok(
      link.start >= emitted.at + 1.2,
      "Hash routing finishes before output leaves the exchange",
    );
    const received = run.final.events.find(
      (e) => e.batchId === link.id && e.kind === "input",
    )!;
    assert.equal(received.at, link.end);
  }
  const lastInputEnd = Math.max(
    ...run.repartition.events
      .filter((e) => e.kind === "input-end")
      .map((e) => e.at),
  );
  assert.ok(
    run.repartition.events
      .filter((e) => e.kind === "output-end")
      .every((e) => e.at >= lastInputEnd),
  );
  for (let p = 0; p < 3; p++) {
    const lastArrival = Math.max(
      ...run.finalLinks.filter((l) => l.partition === p).map((l) => l.end),
    );
    assert.equal(
      aggregateSnapshot(run.final, lastArrival - 0.01).outputs[p].length,
      0,
    );
  }
  assert.ok(
    run.final.events
      .filter((e) => e.kind === "output")
      .every((e) => e.at >= lastInputEnd),
  );
  assert.equal(aggregateSnapshot(run.final, Infinity).outputs.flat().length, 9);
  assert.deepEqual(createAggregatePipeline(run.config), run);
});

test("scheduled aggregate input preserves batch boundaries and rejects premature EOF", () => {
  const config = {
    mode: "final",
    fn: "AVG",
    partitions: 1,
    rowsPerBatch: 2,
    pressure: false,
  } as const;
  const batches: AggregateBatch[][] = [
    [
      {
        id: "state-batch",
        partition: 0,
        at: 17,
        rows: [
          {
            id: "state",
            kind: "state",
            fn: "AVG",
            key: "A",
            sum: 90,
            count: 3,
            lineage: ["r1", "r2", "r3"],
          },
        ],
      },
    ],
  ];
  assert.throws(
    () =>
      new AggregateMachine(config, "unordered", {
        batches: structuredClone(batches),
        endAt: [16],
      }),
    /end|schedule/i,
  );
  const machine = new AggregateMachine(config, "unordered", {
    batches: structuredClone(batches),
    endAt: [20],
  });
  machine.start();
  machine.advanceTo(16);
  assert.equal(machine.events.length, 0);
  machine.advanceTo(18);
  assert.equal(machine.events.filter((e) => e.kind === "input").length, 1);
  assert.equal(machine.events.filter((e) => e.kind === "output").length, 0);
  machine.advanceTo(20);
  assert.equal(machine.status, "complete");
  assert.equal(
    machine.events.find((e) => e.kind === "output")!.rows![0].kind,
    "value",
  );
});
