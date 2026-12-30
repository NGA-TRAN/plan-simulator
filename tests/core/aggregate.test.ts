import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  AggregateMachine,
  createAggregateComparison,
  DEFAULT_AGGREGATE,
  aggregateSnapshot,
  aggregateLessonFixture,
} from "../../src/core/aggregate.ts";
import type {
  AggregateConfig,
  AggregateRow,
} from "../../src/core/aggregate.ts";

// Native fixtures explicitly pin AVG and two-row batches independently of UI defaults.
const REFERENCE_CONFIG: AggregateConfig = {
  ...DEFAULT_AGGREGATE,
  fn: "AVG",
  rowsPerBatch: 2,
};
const complete = (config: Partial<AggregateConfig> = {}) =>
  createAggregateComparison({ ...REFERENCE_CONFIG, ...config });
const raw = (key: string, value: number, id: string): AggregateRow => ({
  kind: "raw",
  key,
  value,
  id,
  lineage: [id],
});

test("clustered groups complete in encounter order and never reopen", () => {
  const rows = [
    raw("C", 5, "1"),
    raw("C", 7, "2"),
    raw("A", 10, "3"),
    raw("A", 30, "4"),
    raw("B", 20, "5"),
  ];
  for (const mode of ["single", "partial", "final"] as const) {
    const input: AggregateRow[] =
      mode === "final"
        ? rows.map((r) => ({
            id: r.id,
            key: r.key,
            lineage: r.lineage,
            kind: "state",
            fn: "AVG",
            sum: r.kind === "raw" ? r.value : 0,
            count: 1,
          }))
        : rows;
    const m = new AggregateMachine({ ...REFERENCE_CONFIG, mode }, "clustered", [
      input,
    ]);
    m.start();
    m.advanceTo(Infinity);
    assert.equal(m.status, "complete");
    const outputs = m.events.filter((e) => e.kind === "output");
    assert.deepEqual(
      outputs.flatMap((e) => e.rows!.map((r) => r.key)),
      ["C", "A", "B"],
    );
    assert.equal(outputs[0].reason, "boundary");
    for (const at of m.inputs[0].map((b) => b.at)) {
      const run = {
        config: m.config,
        order: m.order,
        inputs: m.inputs,
        events: m.events,
        duration: 8,
      };
      assert.ok(aggregateSnapshot(run, at).groups[0].length <= 1);
    }
  }
  assert.throws(
    () =>
      new AggregateMachine(REFERENCE_CONFIG, "clustered", [
        [raw("C", 1, "a"), raw("A", 2, "b"), raw("C", 3, "c")],
      ]),
    /contiguous|cluster/i,
  );
});

test("lesson partitions contain several disjoint groups; Partial shares group keys", () => {
  for (const mode of ["single", "partial", "final"] as const)
    for (const partitions of [1, 2, 3]) {
      const config = { ...REFERENCE_CONFIG, mode, partitions };
      const fixture = aggregateLessonFixture(config);
      assert.equal(fixture.length, partitions);
      for (const rows of fixture)
        assert.equal(new Set(rows.map((r) => r.key)).size, 3);
      const owners = new Map<string, Set<number>>();
      fixture.forEach((rows, p) =>
        rows.forEach((r) => {
          if (!owners.has(r.key)) owners.set(r.key, new Set());
          owners.get(r.key)!.add(p);
          assert.equal(r.kind, mode === "final" ? "state" : "raw");
        }),
      );
      for (const ps of owners.values())
        assert.equal(ps.size, mode === "partial" ? partitions : 1);
      const comparison = createAggregateComparison(config, fixture);
      assert.deepEqual(
        comparison.runs.map((r) => r.order),
        ["unordered", "sorted", "clustered"],
      );
      const canonical = (rows: AggregateRow[]) =>
        rows
          .map((r) => [
            r.key,
            r.kind === "state"
              ? "sum" in r
                ? r.sum
                : assert.fail("Expected SUM/AVG state")
              : r.value,
            r.kind === "state" && r.fn === "AVG" ? r.count : null,
          ])
          .sort();
      const reference = canonical(
        aggregateSnapshot(comparison.runs[0], Infinity).outputs.flat(),
      );
      for (const run of comparison.runs) {
        assert.deepEqual(
          canonical(aggregateSnapshot(run, Infinity).outputs.flat()),
          reference,
        );
        assert.deepEqual(
          run.inputs
            .flatMap((bs) => bs.flatMap((b) => b.rows.map((r) => r.id)))
            .sort(),
          fixture
            .flat()
            .map((r) => r.id)
            .sort(),
        );
      }
      if (mode !== "partial") {
        for (const row of aggregateSnapshot(
          comparison.runs[0],
          Infinity,
        ).outputs.flat()) {
          assert.equal(
            row.kind === "value" && row.value,
            (mode === "final" ? [25, 20, 6] : [310 / 13, 20, 6])[
              (row.key.charCodeAt(0) - 65) % 3
            ],
          );
        }
      }
    }
});

test("matches 36 native AggregateExec cases, including input progress at early output", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("../../fixtures/aggregate/datafusion-55.2.json", import.meta.url),
      "utf8",
    ),
  ) as {
    cases: {
      mode: AggregateConfig["mode"];
      function: AggregateConfig["fn"];
      partitions: number;
      sorted: boolean;
      outputs: {
        partition: number;
        inputBatchesConsumed: number;
        inputEnded: boolean;
        rows: { key: string; value?: number; sum?: number; count?: number }[];
      }[];
    }[];
  };
  for (const c of fixture.cases) {
    const run = complete({
      mode: c.mode,
      fn: c.function,
      partitions: c.partitions,
    }).runs[c.sorted ? 1 : 0];
    const projected = run.events
      .filter((e) => e.kind === "output")
      .flatMap((e) =>
        e.rows!.map((r) => ({
          partition: e.partition,
          inputBatchesConsumed: run.events.filter(
            (before) =>
              before.sequence < e.sequence &&
              before.partition === e.partition &&
              before.kind === "input",
          ).length,
          inputEnded: e.reason === "eof",
          row:
            r.kind === "state"
              ? {
                  key: r.key,
                  sum:
                    "sum" in r
                      ? r.sum
                      : assert.fail("Expected native SUM/AVG state"),
                  ...(r.fn === "AVG" ? { count: r.count } : {}),
                }
              : { key: r.key, value: r.kind === "value" ? r.value : null },
        })),
      );
    const native = c.outputs.flatMap((o) =>
      o.rows.map((r) => ({
        partition: o.partition,
        inputBatchesConsumed: o.inputBatchesConsumed,
        inputEnded: o.inputEnded,
        row: {
          key: r.key,
          ...(r.sum === undefined ? { value: r.value } : { sum: r.sum }),
          ...(r.count === undefined ? {} : { count: r.count }),
        },
      })),
    );
    const sorted = <T extends { partition: number; row: { key: string } }>(
      rows: T[],
    ) =>
      rows.sort(
        (a, b) =>
          a.partition - b.partition || a.row.key.localeCompare(b.row.key),
      );
    assert.deepEqual(
      sorted(projected),
      sorted(native),
      JSON.stringify({
        mode: c.mode,
        fn: c.function,
        partitions: c.partitions,
        sorted: c.sorted,
      }),
    );
  }
});

test("all batching, partition and order variants preserve SUM and weighted AVG", () => {
  for (const fn of ["AVG", "SUM"] as const)
    for (const mode of ["single", "final"] as const)
      for (const partitions of [1, 2, 3])
        for (const rowsPerBatch of [1, 2, 3, 4]) {
          const c = complete({ fn, mode, partitions, rowsPerBatch });
          for (const run of c.runs) {
            const rows = run.events
              .filter((e) => e.kind === "output")
              .flatMap((e) => e.rows!);
            assert.deepEqual(
              rows
                .map((r) => [r.key, r.kind === "value" ? r.value : null])
                .sort(),
              fn === "AVG"
                ? [
                    ["A", 25],
                    ["B", 20],
                    ["C", 6],
                  ]
                : [
                    ["A", 100],
                    ["B", 60],
                    ["C", 12],
                  ],
            );
          }
        }
});

test("unequal partial averages merge by weight, matching a native reference", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("../../fixtures/aggregate/datafusion-55.2.json", import.meta.url),
      "utf8",
    ),
  );
  const states: AggregateRow[] = fixture.weightedAverage.states.map(
    (r: { key: string; sum: number; count: number }, i: number) => ({
      ...r,
      kind: "state",
      fn: "AVG",
      id: `S${i}`,
      lineage: Array.from({ length: r.count }, (_, j) => `S${i}-R${j}`),
    }),
  );
  const machine = new AggregateMachine(
    { ...REFERENCE_CONFIG, mode: "final" },
    "sorted",
    [states],
  );
  machine.start();
  machine.advanceTo(Infinity);
  const result = machine.events
    .filter((e) => e.kind === "output")
    .flatMap((e) => e.rows!)
    .map((r) => ({ key: r.key, value: r.kind === "value" ? r.value : null }));
  assert.deepEqual(result, [{ key: "A", value: 25 }]);
  assert.deepEqual(result, fixture.weightedAverage.output);
  assert.notEqual(result[0].value, (10 + 30) / 2);
});

test("sorted groups emit before EOF but retain the open group across batches", () => {
  const { runs } = complete();
  const sorted = runs.find((r) => r.order === "sorted")!;
  const unordered = runs.find((r) => r.order === "unordered")!;
  assert.equal(aggregateSnapshot(sorted, 4).outputs.flat().length, 0);
  assert.equal(aggregateSnapshot(sorted, 4).groups[0][0].count, 4);
  const firstOutput = sorted.events.find((e) => e.kind === "output")!;
  assert.ok(
    firstOutput.at < sorted.events.find((e) => e.kind === "input-end")!.at,
  );
  assert.equal(firstOutput.reason, "boundary");
  assert.equal(firstOutput.rows![0].key, "A");
  assert.ok(
    unordered.events
      .filter((e) => e.kind === "output")
      .every((e) => e.reason === "eof"),
  );
  assert.equal(aggregateSnapshot(sorted, Infinity).groups.flat().length, 0);
});

test("Partial pressure emits repeated keys, and merging states preserves all contributions", () => {
  const c = complete({ mode: "partial", pressure: true, partitions: 2 });
  const run = c.runs[0];
  assert.ok(run.events.some((e) => e.reason === "pressure"));
  const states = run.events
    .filter((e) => e.kind === "output")
    .flatMap((e) => e.rows!);
  assert.ok(states.filter((r) => r.key === "A").length > 1);
  const merged = new AggregateMachine(
    { ...REFERENCE_CONFIG, mode: "final", rowsPerBatch: 2 },
    "unordered",
    [states],
  );
  merged.start();
  merged.advanceTo(Infinity);
  assert.equal(merged.status, "complete");
  const result = merged.events
    .filter((e) => e.kind === "output")
    .flatMap((e) => e.rows!);
  assert.deepEqual(
    result.map((r) => [r.key, r.kind === "value" && r.value]).sort(),
    [
      ["A", 25],
      ["B", 20],
      ["C", 6],
    ],
  );
  assert.equal(new Set(result.flatMap((r) => r.lineage)).size, 9);
});

test("Partial builds visible groups before pressure flushes and then reuses its table", () => {
  const machine = new AggregateMachine(
    { ...DEFAULT_AGGREGATE, mode: "partial", pressure: true },
    "unordered",
    [
      [
        raw("A", 10, "1"),
        raw("B", 20, "2"),
        raw("A", 30, "3"),
        raw("C", 5, "4"),
        raw("A", 50, "5"),
        raw("B", 15, "6"),
        raw("C", 7, "7"),
        raw("A", 10, "8"),
      ],
    ],
  );
  machine.start();
  const snapshot = () =>
    aggregateSnapshot(
      {
        config: machine.config,
        order: machine.order,
        inputs: machine.inputs,
        events: machine.events,
        duration: 6,
      },
      Infinity,
    );
  machine.advanceTo(2.1);
  assert.deepEqual(
    snapshot().groups[0].map((g) => [g.key, g.sum]),
    [
      ["A", 40],
      ["B", 20],
      ["C", 5],
    ],
  );
  assert.equal(snapshot().outputs[0].length, 0);
  machine.advanceTo(2.9);
  assert.equal(snapshot().groups[0].length, 0);
  assert.equal(snapshot().outputs[0].length, 3);
  machine.advanceTo(4.1);
  assert.deepEqual(
    snapshot().groups[0].map((g) => [g.key, g.sum]),
    [
      ["A", 60],
      ["B", 15],
      ["C", 7],
    ],
  );
  machine.advanceTo(Infinity);
  assert.deepEqual(
    snapshot()
      .outputs[0].flatMap((r) => r.lineage)
      .sort(),
    ["1", "2", "3", "4", "5", "6", "7", "8"],
  );
  assert.equal(snapshot().outputs[0].filter((r) => r.key === "A").length, 2);
});

test("pending pressure flush respects close arrivals, EOF and cancellation", () => {
  const config = {
    ...DEFAULT_AGGREGATE,
    mode: "partial" as const,
    pressure: true,
  };
  const input = [[raw("A", 1, "a"), raw("B", 2, "b")]];
  const cancelled = new AggregateMachine(config, "unordered", input);
  cancelled.start();
  cancelled.advanceTo(2.1);
  cancelled.cancel();
  cancelled.advanceTo(Infinity);
  assert.equal(cancelled.events.filter((e) => e.kind === "output").length, 0);
  for (const gap of [0, 0.1]) {
    const m = new AggregateMachine(config, "unordered", {
      batches: [
        [
          { id: "one", partition: 0, at: 0, rows: input[0] },
          {
            id: "two",
            partition: 0,
            at: gap,
            rows: [raw("A", 3, "c"), raw("B", 4, "d")],
          },
        ],
      ],
      endAt: [gap],
    });
    m.start();
    m.advanceTo(Infinity);
    assert.equal(m.status, "complete");
    assert.ok(m.events.every((e, i) => !i || e.at >= m.events[i - 1].at));
    assert.deepEqual(
      m.events
        .filter((e) => e.kind === "output")
        .flatMap((e) => e.rows!.flatMap((r) => r.lineage))
        .sort(),
      ["a", "b", "c", "d"],
    );
    assert.equal(m.events.at(-1)?.kind, "end");
  }
});

test("sorted Partial emits states; SUM state contains no count field", () => {
  for (const fn of ["AVG", "SUM"] as const) {
    const c = complete({ mode: "partial", fn });
    const run = c.runs[1];
    const events = run.events.filter((e) => e.kind === "output");
    assert.equal(events[0].reason, "boundary");
    for (const row of events.flatMap((e) => e.rows!)) {
      assert.equal(row.kind, "state");
      if (row.kind === "state") assert.equal("count" in row, fn === "AVG");
    }
  }
});

test("empty grouped input, one long sorted group and independent partition EOF", () => {
  const m = new AggregateMachine(REFERENCE_CONFIG, "sorted", [[]]);
  m.start();
  m.advanceTo(Infinity);
  assert.equal(m.status, "complete");
  assert.equal(m.events.filter((e) => e.kind === "output").length, 0);
  const single = new AggregateMachine(REFERENCE_CONFIG, "sorted", [
    [raw("A", 2, "1"), raw("A", 4, "2"), raw("A", 6, "3")],
  ]);
  single.start();
  single.advanceTo(Infinity);
  assert.ok(
    single.events
      .filter((e) => e.kind === "output")
      .every((e) => e.reason === "eof"),
  );
  assert.ok(
    complete({ partitions: 3 }).runs.every(
      (r) => aggregateSnapshot(r, Infinity).done,
    ),
  );
});

test("rejects false ordering, split complete groups and wrong state schemas", () => {
  assert.throws(
    () =>
      new AggregateMachine(REFERENCE_CONFIG, "sorted", [
        [raw("B", 1, "1"), raw("A", 2, "2")],
      ]),
    /sorted/i,
  );
  assert.throws(
    () =>
      new AggregateMachine(
        { ...REFERENCE_CONFIG, partitions: 2 },
        "unordered",
        [[raw("A", 1, "1")], [raw("A", 2, "2")]],
      ),
    /partition/i,
  );
  assert.throws(
    () =>
      new AggregateMachine(
        { ...REFERENCE_CONFIG, mode: "final" },
        "unordered",
        [[raw("A", 1, "1")]],
      ),
    /state/i,
  );
  assert.throws(
    () =>
      new AggregateMachine(REFERENCE_CONFIG, "unordered", [
        [raw("A", NaN, "1")],
      ]),
    /finite/i,
  );
  assert.throws(() => complete({ rowsPerBatch: 0 }), /batch/i);
});

test("cancellation and failure stop work, and seeking snapshots is deterministic", () => {
  for (const fail of [false, true]) {
    const m = new AggregateMachine(REFERENCE_CONFIG, "unordered", [
      [raw("A", 1, "1"), raw("B", 2, "2"), raw("A", 3, "3")],
    ]);
    m.start();
    m.advanceTo(2);
    if (fail) m.fail("input failed");
    else m.cancel();
    const n = m.events.length;
    m.advanceTo(Infinity);
    assert.equal(m.events.length, n);
    assert.equal(m.status, fail ? "failed" : "cancelled");
  }
  const run = complete().runs[0];
  const at = aggregateSnapshot(run, 4);
  aggregateSnapshot(run, Infinity);
  assert.deepEqual(aggregateSnapshot(run, 4), at);
});

test("lesson defaults use SUM and seven four-row batches per input", () => {
  assert.equal(DEFAULT_AGGREGATE.fn, "SUM");
  assert.equal(DEFAULT_AGGREGATE.rowsPerBatch, 4);
  for (const mode of ["single", "partial"] as const) {
    const config = { ...DEFAULT_AGGREGATE, mode, partitions: 3 };
    const fixture = aggregateLessonFixture(config);
    const comparison = createAggregateComparison(config, fixture);
    for (const run of comparison.runs) {
      assert.ok(run.inputs.every((batches) => batches.length === 7));
      assert.ok(run.inputs.flat().every((batch) => batch.rows.length === 4));
    }
    assert.equal(new Set(fixture.flat().map((row) => row.id)).size, 84);
  }
});
