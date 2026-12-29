import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ProjectionConfig } from "../../src/core/projection.ts";
import type { JoinConfig } from "../../src/core/hashJoin.ts";
import {
  ProjectionMachine,
  DEFAULT_PROJECTION,
  dateBin,
  projectionFixture,
} from "../../src/core/projection.ts";
import { BufferMachine, DEFAULT_BUFFER } from "../../src/core/buffer.ts";
import {
  HashJoinMachine,
  DEFAULT_JOIN,
  joinFixture,
} from "../../src/core/hashJoin.ts";

type NativeReference = {
  commit: string;
  projection: (Omit<
    ProjectionConfig,
    "rowsPerBatch" | "batchesPerPartition"
  > & {
    batchesPerPartition?: number;
    inputBatchesAtOutput?: { partition: number; batches: number }[];
    outputArraySources?: (string | null)[];
    outputs: {
      partition: number;
      columns: string[];
      rows: Record<string, unknown>[];
    }[];
  })[];
  join: (Pick<JoinConfig, "mode" | "type" | "nullsEqual" | "partitions"> & {
    output: string[];
  })[];
  buffer: {
    capacity: number;
    batchBytes: number;
    sourceBatchesBeforeFirstPoll: number;
    output: number[];
  }[];
};
const native: NativeReference = JSON.parse(
  readFileSync(
    new URL("../../fixtures/operators/datafusion-55.2.json", import.meta.url),
    "utf8",
  ),
);
test("projection matches 36 pinned native expression and schema configurations", () => {
  assert.equal(native.commit, "500744d5c25499055e3b2ca46b022bc425989203");
  assert.equal(native.projection.length, 36);
  for (const c of native.projection) {
    const m = new ProjectionMachine({
      ...DEFAULT_PROJECTION,
      ...c,
      rowsPerBatch: 2,
    });
    m.advanceTo(Infinity);
    if (c.preset === "arithmetic" || c.preset === "date-bin") {
      assert.ok(
        c.outputArraySources,
        "Native fixture must record output-array identity",
      );
      assert.deepEqual(
        c.outputArraySources,
        m.expressions.map((expression) =>
          expression.kind === "column" ? expression.input : null,
        ),
      );
    }
    if (c.inputBatchesAtOutput)
      assert.deepEqual(
        c.inputBatchesAtOutput,
        m.inputs.flatMap((_, partition) =>
          m.events
            .filter(
              (event) =>
                event.kind === "output" && event.partition === partition,
            )
            .map((event) => ({
              partition,
              batches: event.state.consumed[partition] / 2,
            })),
        ),
      );
    assert.deepEqual(
      m.state.outputs.flatMap((batches, partition) =>
        batches.map((b) => ({
          partition,
          columns: b.columns,
          rows: b.rows.map((r) => r.cells),
        })),
      ),
      c.outputs,
      JSON.stringify(c),
    );
  }
});
test("joins match 96 native mode/type/null/partition configurations as multisets", () => {
  assert.equal(native.join.length, 96);
  for (const c of native.join) {
    const m = new HashJoinMachine({ ...DEFAULT_JOIN, ...c, nulls: true });
    m.advanceTo(Infinity);
    assert.deepEqual(
      m.state.outputs
        .flat()
        .map((r) => `${r.left?.id ?? "-"}|${r.right?.id ?? "-"}`)
        .sort(),
      c.output,
      JSON.stringify(c),
    );
  }
});
test("native Buffer preserves FIFO and permits one fetched batch outside its queue", () => {
  assert.equal(native.buffer.length, 3);
  for (const c of native.buffer) {
    const m = new BufferMachine({
      ...DEFAULT_BUFFER,
      capacity: c.capacity,
      batchBytes: c.batchBytes,
      consumerStart: 10,
    });
    m.advanceTo(7);
    assert.equal(
      m.state.produced[0],
      c.sourceBatchesBeforeFirstPoll,
      JSON.stringify(c),
    );
    m.advanceTo(Infinity);
    assert.deepEqual(
      m.state.outputs[0].map((b) => Number(b.id.split("B")[1])),
      c.output,
    );
  }
});

test("projection preserves batches, row identity/order, aliases and bin boundaries", () => {
  for (const width of [30, 60, 120])
    for (const origin of [0, 15]) {
      assert.equal(dateBin(origin - 1, width, origin), origin - width);
      assert.equal(dateBin(origin + width, width, origin), origin + width);
      assert.equal(dateBin(null, width, origin), null);
      const m = new ProjectionMachine({
        ...DEFAULT_PROJECTION,
        preset: "time-bin",
        width,
        origin,
        partitions: 2,
      });
      m.advanceTo(Infinity);
      assert.equal(m.state.status, "complete");
      for (let p = 0; p < 2; p++) {
        const input = projectionFixture(2)[p];
        const output = m.state.outputs[p].flatMap((b) => b.rows);
        assert.deepEqual(
          output.map((r) => r.id),
          input.map((r) => r.id),
        );
        assert.deepEqual(
          output.map((r) => r.cells.window),
          input.map((r) => dateBin(r.timestamp, width, origin)),
        );
      }
    }
  const empty = new ProjectionMachine({
    ...DEFAULT_PROJECTION,
    preset: "empty",
  });
  empty.advanceTo(Infinity);
  assert.equal(empty.state.outputs.flat().flatMap((b) => b.rows).length, 6);
  assert.ok(empty.state.outputs.flat().every((b) => b.columns.length === 0));
  assert.throws(() => dateBin(1, 0, 0), /width/);
});
test("arithmetic projection computes the expected values including zero and negative operands", () => {
  const machine = new ProjectionMachine(DEFAULT_PROJECTION);
  machine.advanceTo(Infinity);
  assert.deepEqual(
    machine.state.outputs[0].flatMap((batch) =>
      batch.rows.map((row) => row.cells),
    ),
    [
      { a: 1, "a + b": 3, "a * b": 2 },
      { a: 2, "a + b": 6, "a * b": 8 },
      { a: 3, "a + b": 4, "a * b": 3 },
      { a: 4, "a + b": 7, "a * b": 12 },
      { a: 5, "a + b": 5, "a * b": 0 },
      { a: 6, "a + b": 4, "a * b": -12 },
      { a: 7, "a + b": 9, "a * b": 14 },
      { a: 8, "a + b": 12, "a * b": 32 },
    ],
  );
});
test("projection defaults to four input batches per partition and supports configurable counts", () => {
  assert.equal(DEFAULT_PROJECTION.batchesPerPartition, 4);
  for (const batchesPerPartition of [1, 4, 12])
    for (const partitions of [1, 2, 3])
      for (const rowsPerBatch of [1, 2, 3]) {
        const machine = new ProjectionMachine({
          ...DEFAULT_PROJECTION,
          batchesPerPartition,
          partitions,
          rowsPerBatch,
        });
        assert.ok(
          machine.inputs.every(
            (rows) => rows.length === batchesPerPartition * rowsPerBatch,
          ),
        );
        machine.advanceTo(Infinity);
        assert.equal(machine.state.status, "complete");
        const replay = new ProjectionMachine({
          ...DEFAULT_PROJECTION,
          batchesPerPartition,
          partitions,
          rowsPerBatch,
        });
        replay.advanceTo(Infinity);
        assert.deepEqual(replay.events, machine.events);
        assert.equal(
          new Set(machine.inputs.flat().map((row) => row.id)).size,
          partitions * batchesPerPartition * rowsPerBatch,
        );
        for (let p = 0; p < partitions; p++) {
          assert.deepEqual(
            machine.state.outputs[p].map((batch) => batch.rows.length),
            Array(batchesPerPartition).fill(rowsPerBatch),
          );
          assert.deepEqual(
            machine.state.outputs[p].flatMap((batch) =>
              batch.rows.map((row) => row.id),
            ),
            machine.inputs[p].map((row) => row.id),
          );
        }
      }
  for (const batchesPerPartition of [0, 13, 1.5])
    assert.throws(
      () =>
        new ProjectionMachine({ ...DEFAULT_PROJECTION, batchesPerPartition }),
      /Input batches per partition/,
    );
});
test("projection returns each batch in the same poll with no buffered batch state", () => {
  const machine = new ProjectionMachine({
    ...DEFAULT_PROJECTION,
    partitions: 3,
  });
  machine.advanceTo(1.9);
  assert.deepEqual(machine.state.consumed, [0, 0, 0]);
  machine.advanceTo(2);
  assert.deepEqual(
    machine.state.outputs.map((batches) => batches.length),
    [1, 1, 1],
  );
  assert.deepEqual(machine.state.consumed, [2, 2, 2]);
  assert.equal("active" in machine.state, false);
  const events = machine.events;
  for (let i = 0; i < events.length; i += 2) {
    assert.equal(events[i].kind, "input");
    assert.equal(events[i + 1].kind, "output");
    assert.equal(events[i + 1].at, events[i].at);
    assert.deepEqual(events[i + 1].ids, events[i].ids);
  }
  machine.cancel();
  const count = machine.events.length;
  machine.advanceTo(Infinity);
  assert.equal(machine.events.length, count);
  assert.equal(machine.state.status, "cancelled");
});
test("date-bin projection retains key/value and bins timestamps in configurable streaming batches", () => {
  const machine = new ProjectionMachine({
    ...DEFAULT_PROJECTION,
    preset: "date-bin",
  });
  machine.advanceTo(Infinity);
  assert.equal(machine.state.status, "complete");
  assert.deepEqual(
    machine.state.outputs[0].map((batch) => batch.columns),
    Array(4).fill(["key", "date_bin(timestamp)", "value"]),
  );
  assert.deepEqual(
    machine.state.outputs[0].flatMap((batch) =>
      batch.rows.map((row) => row.cells),
    ),
    [
      { key: "A", "date_bin(timestamp)": -60, value: 10 },
      { key: "B", "date_bin(timestamp)": 0, value: 20 },
      { key: "C", "date_bin(timestamp)": 0, value: 30 },
      { key: "A", "date_bin(timestamp)": 60, value: 40 },
      { key: "B", "date_bin(timestamp)": 60, value: 50 },
      { key: "C", "date_bin(timestamp)": null, value: 60 },
      { key: "A", "date_bin(timestamp)": 60, value: 70 },
      { key: "B", "date_bin(timestamp)": 120, value: 80 },
    ],
  );
  const shifted = new ProjectionMachine({
    ...DEFAULT_PROJECTION,
    preset: "date-bin",
    width: 30,
    origin: 15,
  });
  shifted.advanceTo(Infinity);
  assert.deepEqual(
    shifted.state.outputs[0].flatMap((batch) =>
      batch.rows.map((row) => row.cells["date_bin(timestamp)"]),
    ),
    [-15, -15, 45, 45, 45, null, 105, 105],
  );
  for (const partitions of [1, 2, 3])
    for (const rowsPerBatch of [1, 2, 3])
      for (const batchesPerPartition of [1, 4, 12]) {
        const config = {
          ...DEFAULT_PROJECTION,
          preset: "date-bin" as const,
          partitions,
          rowsPerBatch,
          batchesPerPartition,
        };
        const run = new ProjectionMachine(config);
        run.advanceTo(Infinity);
        for (let p = 0; p < partitions; p++) {
          assert.equal(run.state.outputs[p].length, batchesPerPartition);
          assert.ok(
            run.state.outputs[p].every(
              (batch) => batch.rows.length === rowsPerBatch,
            ),
          );
          const output = run.state.outputs[p].flatMap((batch) => batch.rows);
          assert.deepEqual(
            output.map((row) => row.id),
            run.inputs[p].map((row) => row.id),
          );
          assert.deepEqual(
            output.map((row) => [row.cells.key, row.cells.value]),
            run.inputs[p].map((row) =>
              "key" in row
                ? [row.key, row.value]
                : assert.fail("Expected key/timestamp/value input"),
            ),
          );
        }
        for (const event of run.events.filter(
          (event) => event.kind === "output",
        )) {
          const input = run.events[event.sequence - 2];
          assert.equal(input.kind, "input");
          assert.equal(input.at, event.at);
          assert.deepEqual(input.ids, event.ids);
        }
        const replay = new ProjectionMachine(config);
        replay.advanceTo(Infinity);
        assert.deepEqual(replay.events, run.events);
      }
  for (const failed of [false, true]) {
    const stopped = new ProjectionMachine({
      ...DEFAULT_PROJECTION,
      preset: "date-bin",
    });
    stopped.advanceTo(2);
    if (failed) stopped.fail("synthetic input failure");
    else stopped.cancel();
    const count = stopped.events.length;
    stopped.advanceTo(Infinity);
    assert.equal(stopped.events.length, count);
    assert.equal(stopped.state.status, failed ? "failed" : "cancelled");
  }
});
test("projection exposes column dependencies that preserve the native output schema and reused values", () => {
  for (const preset of ["arithmetic", "date-bin"] as const) {
    const machine = new ProjectionMachine({ ...DEFAULT_PROJECTION, preset });
    machine.advanceTo(Infinity);
    const expressions = machine.expressions;
    assert.equal(expressions.length, 3);
    assert.deepEqual(
      expressions.map((expression) => expression.kind),
      preset === "arithmetic"
        ? ["column", "add", "multiply"]
        : ["column", "date-bin", "column"],
    );
    for (const batch of machine.state.outputs[0]) {
      assert.deepEqual(
        batch.columns,
        expressions.map((expression) => expression.output),
      );
      for (const row of batch.rows) {
        const input = machine.inputs[0].find((input) => input.id === row.id)!;
        for (const expression of expressions) {
          if (expression.kind === "column")
            assert.equal(
              row.cells[expression.output],
              (input as Record<string, unknown>)[expression.input],
            );
          else if (expression.kind === "date-bin") {
            assert.equal(expression.input, "timestamp");
            assert.equal(expression.width, 60);
            assert.equal(expression.origin, 0);
          } else assert.deepEqual(expression.inputs, ["a", "b"]);
        }
      }
    }
  }
});
test("buffer eagerly fills, counts permits and in-flight bytes, and resumes in order", () => {
  const m = new BufferMachine(DEFAULT_BUFFER);
  m.advanceTo(4);
  assert.equal(m.state.outputs[0].length, 0);
  assert.equal(m.state.queues[0].length, 3);
  assert.equal(m.state.inFlight[0]?.bytes, 64);
  assert.equal(
    m.state.queues[0].reduce((n, b) => n + b.bytes, 0),
    192,
  );
  m.advanceTo(Infinity);
  assert.equal(m.state.status, "complete");
  assert.deepEqual(
    m.state.outputs[0].map((b) => b.id),
    ["P0-B1", "P0-B2", "P0-B3", "P0-B4", "P0-B5", "P0-B6"],
  );
  assert.ok(m.events.some((e) => e.kind === "waiting-for-room"));
});
test("oversized buffer batches pass alone; zero capacity consumes zero permits", () => {
  const big = new BufferMachine({ ...DEFAULT_BUFFER, capacity: 32 });
  big.advanceTo(4);
  assert.equal(big.state.queues[0].length, 1);
  big.advanceTo(Infinity);
  assert.equal(big.state.outputs[0].length, 6);
  const zero = new BufferMachine({ ...DEFAULT_BUFFER, capacity: 0 });
  zero.advanceTo(7);
  assert.equal(zero.state.queues[0].length, 5); // one consumer request at 6
  zero.advanceTo(Infinity);
  assert.equal(zero.state.outputs[0].length, 6);
});
test("partitioned join multiplicity and unmatched rows match a relational oracle", () => {
  for (const mode of ["partitioned", "collect-left"] as const)
    for (const type of [
      "inner",
      "left",
      "right",
      "full",
      "left-semi",
      "left-anti",
      "right-semi",
      "right-anti",
    ] as const)
      for (const nullsEqual of [false, true]) {
        const config = { ...DEFAULT_JOIN, mode, type, nulls: true, nullsEqual };
        const { left, right } = joinFixture(config);
        const matches = (l: (typeof left)[number], r: (typeof right)[number]) =>
          l.key === r.key && (l.key !== null || nullsEqual);
        const expected: string[] = [];
        if (type.endsWith("semi") || type.endsWith("anti")) {
          const source = type.startsWith("left") ? left : right;
          for (const row of source) {
            const matched = type.startsWith("left")
              ? right.some((r) => matches(row, r))
              : left.some((l) => matches(l, row));
            if (matched === type.endsWith("semi"))
              expected.push(
                type.startsWith("left") ? `${row.id}|-` : `-|${row.id}`,
              );
          }
        } else {
          for (const l of left) {
            const rs = right.filter((r) => matches(l, r));
            for (const r of rs) expected.push(`${l.id}|${r.id}`);
            if (!rs.length && (type === "left" || type === "full"))
              expected.push(`${l.id}|-`);
          }
          if (type === "right" || type === "full")
            for (const r of right)
              if (!left.some((l) => matches(l, r))) expected.push(`-|${r.id}`);
        }
        const m = new HashJoinMachine(config);
        m.advanceTo(Infinity);
        assert.equal(m.state.status, "complete");
        assert.deepEqual(
          m.state.outputs
            .flat()
            .map((r) => `${r.left?.id ?? "-"}|${r.right?.id ?? "-"}`)
            .sort(),
          expected.sort(),
          JSON.stringify(config),
        );
      }
});
test("join probing waits for its build; CollectLeft final rows wait for all probes", () => {
  const m = new HashJoinMachine({
    ...DEFAULT_JOIN,
    mode: "collect-left",
    type: "left",
  });
  m.advanceTo(Infinity);
  const ready = m.events.find((e) => e.kind === "build-ready")!.at;
  assert.ok(
    m.events.filter((e) => e.kind === "probe").every((e) => e.at > ready),
  );
  const finish = m.events.filter((e) => e.kind === "probe-end").at(-1)!.at;
  assert.ok(
    m.events
      .filter((e) => e.kind === "build-remainder")
      .every((e) => e.at >= finish),
  );
  assert.equal(m.state.tables.length, 1);
});
test("all operators stop after cancellation or errors and reject invalid configurations", () => {
  for (const make of [
    () => new ProjectionMachine(DEFAULT_PROJECTION),
    () => new BufferMachine(DEFAULT_BUFFER),
    () => new HashJoinMachine(DEFAULT_JOIN),
  ]) {
    for (const fail of [false, true]) {
      const m = make();
      m.advanceTo(2);
      if (fail) m.fail("synthetic upstream error");
      else m.cancel();
      const count = m.events.length;
      m.advanceTo(Infinity);
      assert.equal(m.events.length, count);
      assert.equal(m.state.status, fail ? "failed" : "cancelled");
    }
  }
  assert.throws(
    () => new BufferMachine({ ...DEFAULT_BUFFER, producerDelay: 0 }),
    /delay/i,
  );
  assert.throws(
    () => new HashJoinMachine({ ...DEFAULT_JOIN, mode: "auto" as never }),
    /mode/i,
  );
});
