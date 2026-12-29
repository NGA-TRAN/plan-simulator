import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  DEFAULT_REPARTITION,
  createRepartitionComparison,
  createRepartitionInputs,
  BatchAssembler,
  BatchRouter,
  DistributionChannels,
  RepartitionMachine,
  repartitionSnapshot,
} from "../../src/core/repartition.ts";
import type { Row, InputBatch } from "../../src/core/repartition.ts";

const rows = (keys: string, prefix = "r"): Row[] =>
  [...keys].map((key, i) => ({ id: `${prefix}${i}`, key, batchId: prefix }));
const batch = (input: number, keys: string, id: string): InputBatch => ({
  id,
  input,
  index: 0,
  readyAt: 2,
  rows: rows(keys, id),
});
const ids = (values: Row[]) => values.map((r) => r.id).sort();

test("routing and assembly match the executed pinned native reference fixture", () => {
  const reference = JSON.parse(
    readFileSync(
      new URL(
        "../../fixtures/repartition/datafusion-55.2.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as {
    commit: string;
    roundRobin: number[][];
    assembly: { pieces: string[]; output: string[] }[];
  };
  assert.equal(reference.commit, "500744d5c25499055e3b2ca46b022bc425989203");
  const router = new BatchRouter("round-robin", 2, 3);
  reference.roundRobin.forEach((expected, input) => {
    const actual = expected.map(
      (_, b) => router.route(batch(input, "ABCABC", `${input}-${b}`))[0].output,
    );
    assert.deepEqual(actual, expected);
  });
  for (const fixture of reference.assembly) {
    const assembler = new BatchAssembler(6);
    const actual = [
      ...fixture.pieces.flatMap((keys, i) =>
        assembler.push(rows(keys, `piece${i}`)),
      ),
      ...assembler.finish(),
    ];
    assert.deepEqual(
      actual.map((r) => r.map((v) => v.key).join("")),
      fixture.output,
    );
  }
});

test("round-robin keeps whole batches, with a distinct starting cursor per input", () => {
  const router = new BatchRouter("round-robin", 2, 3);
  const routes = [[], []] as number[][];
  for (let i = 0; i < 6; i++) {
    for (let input = 0; input < 2; input++) {
      const b = batch(input, "ABC", `${input}-${i}`);
      const [piece] = router.route(b);
      routes[input].push(piece.output);
      assert.deepEqual(piece.rows, b.rows);
    }
  }
  assert.deepEqual(routes, [
    [0, 1, 2, 0, 1, 2],
    [1, 2, 0, 1, 2, 0],
  ]);
  assert.deepEqual(router.route(batch(0, "", "empty")), []);
  assert.equal(router.route(batch(0, "A", "next"))[0].output, 0);
});

test("unequal inputs do not advance another input's round-robin cursor", () => {
  const router = new BatchRouter("round-robin", 3, 2);
  assert.equal(router.route(batch(2, "ABC", "a"))[0].output, 1);
  assert.equal(router.route(batch(2, "A", "b"))[0].output, 0);
  assert.equal(router.route(batch(0, "AB", "c"))[0].output, 0);
  assert.equal(router.route(batch(1, "ABCABC", "d"))[0].output, 0);
});

test("hash conserves row IDs, colocates keys, and allows different keys to collide", () => {
  const router = new BatchRouter("hash", 2, 2);
  const input = batch(0, "ABCCAB", "source");
  const pieces = router.route(input);
  assert.deepEqual(ids(pieces.flatMap((p) => p.rows)), ids(input.rows));
  assert.equal(pieces[0].rows.map((r) => r.key).join(""), "ACCA");
  assert.equal(pieces[1].rows.map((r) => r.key).join(""), "BB");
  assert.equal(router.route(batch(1, "C", "other"))[0].output, 0);
});

test("assembly combines small contributions and flushes the final tail", () => {
  const c = new BatchAssembler(6);
  assert.deepEqual(c.push(rows("AB", "a")), []);
  assert.deepEqual(c.push(rows("CD", "b")), []);
  assert.deepEqual(
    c.push(rows("EFG", "c")).map((r) => r.length),
    [6],
  );
  assert.deepEqual(
    c.finish().map((r) => r.map((v) => v.key).join("")),
    ["G"],
  );
  assert.deepEqual(c.finish(), []);
});

test("native half-target bypass is not a universal output size cap", () => {
  const c = new BatchAssembler(6);
  assert.deepEqual(
    c.push(rows("ABCDEFGH")).map((r) => r.length),
    [8],
  );
  c.push(rows("ABC", "a"));
  assert.deepEqual(
    c.push(rows("DEFG", "b")).map((r) => r.length),
    [6],
  );
  assert.equal(c.finish()[0].length, 1);
  const d = new BatchAssembler(6);
  d.push(rows("AB", "a"));
  d.push(rows("CD", "b"));
  assert.deepEqual(
    d.push(rows("EFGH", "c")).map((r) => r.length),
    [4, 4],
  );
});

test("the default starts with one input and distributes 36 rows to three outputs", () => {
  assert.equal(DEFAULT_REPARTITION.inputs, 1);
  const comparison = createRepartitionComparison(DEFAULT_REPARTITION);
  assert.equal(comparison.inputs.length, 1);
  assert.equal(comparison.totalRows, 36);
  for (const run of comparison.runs) {
    const state = repartitionSnapshot(run, Infinity);
    assert.equal(state.done, true);
    assert.deepEqual(
      state.outputs.map((o) => o.rows.length),
      [12, 12, 12],
    );
  }
});

test("even and skew comparisons preserve all 72 rows with the expected placement", () => {
  for (const distribution of ["even", "mostly-a"] as const) {
    const comparison = createRepartitionComparison({
      ...DEFAULT_REPARTITION,
      inputs: 2,
      distribution,
    });
    for (const run of comparison.runs) {
      const state = repartitionSnapshot(run, Infinity);
      const hotHash = distribution === "mostly-a" && run.mode === "hash";
      assert.equal(state.done, true);
      assert.equal(state.consumed, 12);
      assert.deepEqual(
        state.outputs.map((o) => o.rows.length),
        hotHash ? [54, 9, 9] : [24, 24, 24],
      );
      assert.equal(
        state.outputs.reduce((n, o) => n + o.batches, 0),
        hotHash ? 16 : 12,
      );
      assert.deepEqual(
        ids(state.outputs.flatMap((o) => o.rows)),
        ids(comparison.inputs.flat(1).flatMap((b) => b.rows)),
      );
    }
  }
});

test("one to eight outputs and varied input sizes conserve unique rows deterministically", () => {
  for (const inputs of [1, 2, 5, 8])
    for (const outputs of [1, 2, 3, 6, 8])
      for (const rowsPerBatch of [1, 5, 12]) {
        const config = {
          ...DEFAULT_REPARTITION,
          inputs,
          outputs,
          rowsPerBatch,
          batchesPerInput: 3,
          distribution: "mostly-a" as const,
        };
        const a = createRepartitionComparison(config);
        assert.deepEqual(a, createRepartitionComparison(config));
        for (const run of a.runs) {
          const state = repartitionSnapshot(run, Infinity);
          assert.equal(
            state.outputs.reduce((n, o) => n + o.rows.length, 0),
            inputs * 3 * rowsPerBatch,
          );
          assert.equal(
            state.outputs.every((o) => o.done),
            true,
          );
          assert.deepEqual(
            ids(state.outputs.flatMap((o) => o.rows)),
            ids(a.inputs.flat().flatMap((b) => b.rows)),
          );
        }
      }
});

test("empty batches and empty inputs complete; tails wait for every input", () => {
  const machine = new RepartitionMachine(
    [
      [batch(0, "AB", "a")],
      [batch(1, "", "empty"), { ...batch(1, "C", "b"), readyAt: 4 }],
      [],
    ],
    "hash",
    1,
    6,
  );
  machine.advanceTo(5);
  assert.equal(machine.events.length, 0, "no work without downstream demand");
  machine.start();
  machine.advanceTo(2.5);
  assert.equal(machine.events.filter((e) => e.kind === "output").length, 0);
  machine.advanceTo(Infinity);
  assert.deepEqual(
    machine.events
      .filter((e) => e.kind === "output")
      .map((e) => e.rows?.length),
    [3],
  );
  assert.equal(machine.status, "complete");
  const empty = new RepartitionMachine([[], []], "round-robin", 3, 6);
  empty.start();
  empty.advanceTo(Infinity);
  assert.equal(empty.events.filter((e) => e.kind === "output-end").length, 3);
});

test("channel gate closes only when all live queues contain data and opens on draining", () => {
  const channels = new DistributionChannels<number>(2);
  assert.equal(channels.send(0, 1), true);
  assert.equal(channels.send(0, 2), true, "one empty output leaves gate open");
  assert.equal(channels.send(1, 3), true);
  assert.equal(channels.send(0, 4), false);
  assert.deepEqual(channels.poll(0), { kind: "ready", value: 1 });
  assert.equal(channels.send(0, 4), false, "partially draining is not enough");
  assert.deepEqual(channels.poll(1), { kind: "ready", value: 3 });
  assert.equal(channels.send(0, 4), true);
  channels.close(1);
  assert.equal(
    channels.send(0, 5),
    false,
    "closed output no longer holds gate open",
  );
  channels.finish();
  assert.deepEqual(channels.poll(0), { kind: "ready", value: 2 });
  assert.deepEqual(channels.poll(0), { kind: "ready", value: 4 });
  assert.deepEqual(channels.poll(0), { kind: "end" });
});

test("cancel and failure stop future work and report every affected output", () => {
  for (const action of ["cancel", "fail"] as const) {
    const machine = new RepartitionMachine(
      createRepartitionInputs(DEFAULT_REPARTITION),
      "hash",
      3,
      6,
    );
    machine.start();
    machine.advanceTo(2);
    if (action === "cancel") machine.cancel();
    else machine.fail("upstream failed");
    const events = machine.events.slice();
    machine.advanceTo(Infinity);
    assert.deepEqual(machine.events, events);
    assert.equal(machine.status, action === "cancel" ? "cancelled" : "failed");
    assert.equal(
      events.filter(
        (e) => e.kind === (action === "cancel" ? "cancelled" : "error"),
      ).length,
      3,
    );
  }
});

test("invalid counts, settings and unsupported routing modes fail explicitly", () => {
  for (const key of [
    "inputs",
    "outputs",
    "batchesPerInput",
    "rowsPerBatch",
  ] as const) {
    for (const value of [0, -1, NaN, 1.5, 99])
      assert.throws(() =>
        createRepartitionComparison({ ...DEFAULT_REPARTITION, [key]: value }),
      );
  }
  assert.throws(() => new BatchRouter("range" as "hash", 2, 3), /Unsupported/);
  assert.throws(() => new BatchAssembler(0));
});
