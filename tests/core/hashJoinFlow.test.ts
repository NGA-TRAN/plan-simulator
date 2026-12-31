import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_JOIN,
  HashJoinMachine,
  JOIN_TYPES,
} from "../../src/core/hashJoin.ts";
import { runLesson } from "../../src/core/lessonTrace.ts";
import {
  joinOutputColumns,
  joinOutputValues,
} from "../../src/ui/lessons/hashJoin/hashJoinDisplay.ts";

test("CollectLeft shares its build but buffers each output independently and flushes at local EOF", () => {
  const run = runLesson(
    new HashJoinMachine({ ...DEFAULT_JOIN, mode: "collect-left" }),
  );
  const ready = run.events.find((e) => e.kind === "build-ready")!;
  assert.equal(ready.at, 7);
  const probes = run.events.filter(
    (e) => e.kind === "probe" && e.partition === 0,
  );
  assert.deepEqual(
    probes.map((e) => e.at),
    [8, 10, 12],
  );
  const first = run.events.find(
    (e) => e.kind === "output" && e.partition === 0,
  )!;
  const buffered = run.events.filter((e) => e.at === 9).at(-1)!.state;
  assert.deepEqual(buffered.outputs, [[], []]);
  assert.deepEqual(
    buffered.buffered.map((part) => part.map((r) => r.id)),
    [
      ["L1|R1", "L2|R1"],
      ["L1|R2", "L2|R2"],
    ],
  );
  assert.equal(first.at, probes[1].at + 1);
  assert.deepEqual(first.ids, ["L1|R1", "L2|R1", "L1|R3", "L2|R3"]);
  const tail = run.events.find(
    (e) => e.kind === "output" && e.partition === 1,
  )!;
  assert.deepEqual(tail.state.probeEnded, [false, true]);
  assert.deepEqual(tail.ids, ["L1|R2", "L2|R2", "L3|R4"]);
  assert.deepEqual(run.state.buffered, [[], []]);
  const miss = probes[2].state.lookups[0]!;
  assert.equal(miss.row.key, "D");
  assert.deepEqual(miss.buildIds, []);
  assert.equal(
    run.state.outputs.flat().some((r) => r.right?.id === miss.row.id),
    false,
  );
  assert.equal(run.state.outputs.flat().length, 7);
});

test("partitioned and dynamically filtered joins buffer matches, bypass large chunks and clear on stop", () => {
  for (const dynamicFilter of [undefined, "in-list"] as const) {
    const config = {
      ...DEFAULT_JOIN,
      dynamicFilter,
      extraProbeRows: !!dynamicFilter,
    };
    const run = runLesson(new HashJoinMachine(config));
    const first = run.events.find(
      (e) => e.kind === "buffer" && e.partition === 0,
    )!;
    assert.equal(first.state.buffered[0].length, 2);
    assert.equal(first.state.outputs[0].length, 0);
    assert.deepEqual(
      run.events
        .filter((e) => e.kind === "output" && e.partition === 0)
        .map((e) => e.ids.length),
      [4, 2],
    );
    const small = runLesson(
      new HashJoinMachine({ ...config, outputBatchSize: 2 }),
    );
    assert.equal(
      small.events.find((e) => e.kind === "output" && e.partition === 0)!.at,
      first.at,
    );
    assert.deepEqual(small.state.outputs, run.state.outputs);
    const stopped = new HashJoinMachine(config);
    stopped.advanceTo(first.at);
    stopped.cancel();
    assert.deepEqual(stopped.state.buffered, [[], []]);
  }
  assert.throws(
    () => new HashJoinMachine({ ...DEFAULT_JOIN, outputBatchSize: 0 }),
    /batch/i,
  );
});

test("the last shared probe can return a mixed batch of probe results and final build rows", () => {
  const run = runLesson(
    new HashJoinMachine({
      ...DEFAULT_JOIN,
      mode: "collect-left",
      type: "full",
    }),
  );
  const last = run.events.find((e) => e.kind === "build-remainder")!;
  assert.deepEqual(last.ids, ["-|R5", "L4|-"]);
  assert.deepEqual(last.state.probeEnded, [true, true]);
  assert.deepEqual(run.state.buffered, [[], []]);
});

test("even the fastest probe keeps a distinct, cancellable lookup before returning rows", () => {
  const run = new HashJoinMachine({ ...DEFAULT_JOIN, probeDelay: 1 });
  run.advanceTo(3);
  assert.equal(run.events.at(-1)?.kind, "probe");
  assert.equal(run.state.lookups[1]?.outputCount, 1);
  assert.equal(run.state.outputs.flat().length, 0);
  run.cancel();
  run.advanceTo(Infinity);
  assert.equal(run.state.outputs.flat().length, 0);
  assert.equal(run.events.at(-1)?.kind, "cancelled");
});

test("publishing the filter releases all probe lanes before the first read", () => {
  const run = runLesson(
    new HashJoinMachine({ ...DEFAULT_JOIN, dynamicFilter: "in-list" }),
  );
  const publish = run.events.find((e) => e.kind === "filter-publish")!;
  assert.deepEqual(publish.state.phase, ["probing", "probing"]);
  assert.equal(publish.state.dynamicFilter.examined.flat().length, 0);
  assert.ok(
    run.events
      .filter((e) => e.kind === "probe" || e.kind === "filter-drop")
      .every((e) => e.at > publish.at),
  );
});

test("join retains build values before indexing and links duplicate keys to distinct rows", () => {
  const run = runLesson(
    new HashJoinMachine({ ...DEFAULT_JOIN, mode: "collect-left" }),
  );
  const eof = run.events.find((e) => e.kind === "build-input-end")!;
  assert.ok(eof, "collection EOF must precede index construction");
  assert.equal(eof.state.tables[0].length, 4);
  assert.deepEqual(eof.state.indexes[0], []);
  const ready = run.events.find((e) => e.kind === "build-ready")!;
  assert.deepEqual(ready.state.indexes[0].find((b) => b.key === "A")?.ids, [
    "L1",
    "L2",
  ]);
  const lookup = run.events.find(
    (e) => e.kind === "probe" && e.ids[0] === "R1",
  )!;
  assert.deepEqual(lookup.state.lookups[lookup.partition]?.buildIds, [
    "L1",
    "L2",
  ]);
  const pair = run.state.outputs.flat().find((r) => r.id === "L2|R1")!;
  assert.deepEqual(joinOutputColumns("inner"), [
    "l.key",
    "l.value",
    "r.key",
    "r.value",
  ]);
  assert.deepEqual(joinOutputValues(pair, "inner"), ["A", 20, "A", 100]);
});

test("active dynamic filtering waits for every build, then removes rows upstream of probing", () => {
  const plain = runLesson(new HashJoinMachine(DEFAULT_JOIN));
  const filtered = runLesson(
    new HashJoinMachine({ ...DEFAULT_JOIN, dynamicFilter: "in-list" }),
  );
  const earlyProbe = plain.events.find((e) => e.kind === "probe")!;
  const lastBuild = plain.events
    .filter((e) => e.kind === "build-ready")
    .at(-1)!;
  assert.ok(
    earlyProbe.at < lastBuild.at,
    "unfiltered partitions progress independently",
  );
  const publish = filtered.events.find((e) => e.kind === "filter-publish")!;
  assert.ok(publish);
  assert.ok(publish.state.buildReady.every(Boolean));
  assert.equal(
    filtered.events.filter((e) => e.kind === "filter-publish").length,
    1,
  );
  assert.ok(
    filtered.events
      .filter((e) => e.kind === "probe")
      .every((e) => e.at > publish.at),
  );
  assert.deepEqual(
    filtered.state.dynamicFilter.removed.flat().map((r) => r.key),
    ["D"],
  );
  assert.equal(filtered.state.probed.flat().length, 4);
  assert.equal(filtered.state.dynamicFilter.examined.flat().length, 5);
  assert.deepEqual(filtered.state.outputs, plain.state.outputs);
});

test("dynamic filters preserve all join types, NULL policies and partition modes", () => {
  const ids = (run: HashJoinMachine) =>
    run.state.outputs
      .flat()
      .map((r) => r.id)
      .sort();
  for (const mode of ["collect-left", "partitioned"] as const)
    for (const type of JOIN_TYPES)
      for (const nullsEqual of [false, true])
        for (const partitions of [1, 2, 3]) {
          const config = {
            ...DEFAULT_JOIN,
            mode,
            type,
            partitions,
            nulls: true,
            nullsEqual,
          };
          const plain = runLesson(new HashJoinMachine(config));
          assert.equal(plain.state.outputs.length, plain.right.length);
          assert.equal(
            plain.state.indexes.flat().some((bucket) => bucket.key === null),
            nullsEqual,
          );
          for (const dynamicFilter of ["in-list", "hash-lookup"] as const) {
            const run = runLesson(
              new HashJoinMachine({ ...config, dynamicFilter }),
            );
            assert.deepEqual(
              ids(run),
              ids(plain),
              JSON.stringify({ ...config, dynamicFilter }),
            );
            const blocked = ["right", "full", "right-anti"].includes(type);
            assert.equal(
              run.state.dynamicFilter.status,
              blocked ? "unsupported" : "ready",
            );
            if (blocked)
              assert.equal(run.state.dynamicFilter.removed.flat().length, 0);
            if (!blocked && nullsEqual)
              assert.ok(run.state.probed.flat().some((r) => r.key === null));
            for (const event of run.events) {
              const examined = event.state.dynamicFilter.examined
                .flat()
                .map((r) => r.id)
                .sort();
              const classified = [
                ...event.state.probed.flat(),
                ...event.state.dynamicFilter.removed.flat(),
              ]
                .map((r) => r.id)
                .sort();
              assert.deepEqual(
                classified,
                examined,
                "every source row is probed or removed exactly once",
              );
            }
          }
        }
});

test("unconsumed filters add no barrier; cancellation releases tables and stops filter publication", () => {
  const plain = runLesson(new HashJoinMachine(DEFAULT_JOIN));
  const unconsumed = runLesson(
    new HashJoinMachine({
      ...DEFAULT_JOIN,
      dynamicFilter: "hash-lookup",
      filterConsumer: false,
    }),
  );
  assert.equal(unconsumed.state.dynamicFilter.status, "unconsumed");
  assert.deepEqual(
    unconsumed.events.map((e) => [e.kind, e.at]),
    plain.events.map((e) => [e.kind, e.at]),
  );
  for (const stop of ["cancel", "fail"] as const) {
    const run = new HashJoinMachine({
      ...DEFAULT_JOIN,
      dynamicFilter: "in-list",
    });
    run.advanceTo(3);
    if (stop === "cancel") run.cancel();
    else run.fail("test build failure");
    const length = run.events.length;
    run.advanceTo(Infinity);
    assert.equal(run.events.length, length);
    assert.equal(run.state.tables.flat().length, 0);
    assert.equal(run.state.indexes.flat().length, 0);
    assert.equal(
      run.events.some((e) => e.kind === "filter-publish"),
      false,
    );
  }
});

test("join output shape retains both keys, NULL padding, or only the selected semi/anti side", () => {
  const run = runLesson(new HashJoinMachine({ ...DEFAULT_JOIN, type: "full" }));
  const unmatched = run.state.outputs.flat().find((r) => r.left?.key === "C")!;
  assert.deepEqual(joinOutputValues(unmatched, "full"), ["C", 40, null, null]);
  assert.deepEqual(joinOutputColumns("left-semi"), ["l.key", "l.value"]);
  assert.deepEqual(joinOutputColumns("right-anti"), ["r.key", "r.value"]);
});
