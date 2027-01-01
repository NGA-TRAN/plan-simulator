import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_JOIN,
  HashJoinMachine,
  JOIN_TYPES,
  type JoinConfig,
} from "../../src/core/hashJoin.ts";
import { hashJoinMilestones } from "../../src/core/hashJoinMilestones.ts";
import { prepareHashJoin } from "../../src/core/hashJoinPlan.ts";
import { runLesson } from "../../src/core/lessonTrace.ts";
import { stationJoin } from "../../src/core/stationExamples.ts";

const letters = (settings: Partial<JoinConfig>) =>
  runLesson(new HashJoinMachine({ ...DEFAULT_JOIN, ...settings }));

test("CollectLeft separates lookup, return and local EOF flush from completion", () => {
  const run = letters({ mode: "collect-left" });
  assert.deepEqual(hashJoinMilestones(run), [
    { id: "first-build-ready", label: "First build ready", at: 7 },
    { id: "first-match", label: "First match", at: 8 },
    { id: "first-output", label: "First output", at: 11 },
    { id: "final-flush", label: "Final flush", at: 12 },
  ]);
  assert.equal(run.time, 14);
  const events = run.events.map((e) => ({ ...e, at: e.at + 0.25 }));
  assert.deepEqual(
    hashJoinMilestones({ events }),
    hashJoinMilestones(run).map((m) => ({ ...m, at: m.at + 0.25 })),
  );
});

test("Partitioned follows independent lookups and the last actual tail", () => {
  const run = letters({ mode: "partitioned" });
  assert.deepEqual(
    hashJoinMilestones(run).map(({ label, at }) => [label, at]),
    [
      ["First build ready", 2.5],
      ["First match", 3.5],
      ["First output", 7.5],
      ["Final flush", 12.5],
    ],
  );

  // With three partitions the smaller tables probe E and F before any match.
  const misses = letters({
    partitions: 3,
    extraProbeRows: true,
    buildDelay: 4,
    probeDelay: 1,
  });
  const firstProbe = misses.events.find((e) => e.kind === "probe")!;
  const match = misses.events.find((e) => e.state.matchedLeft.length)!;
  assert.ok(firstProbe.at < match.at);
  assert.equal(
    hashJoinMilestones(misses).find((m) => m.id === "first-match")?.at,
    match.at,
  );
});

test("cancellation cannot turn buffered matches into output or a flush", () => {
  const run = new HashJoinMachine(DEFAULT_JOIN);
  run.advanceTo(4.5);
  assert.ok(run.state.buffered[1].length);
  run.cancel();
  assert.deepEqual(
    hashJoinMilestones(run).map((m) => m.id),
    ["first-build-ready", "first-match"],
  );
});

test("only a published dynamic filter adds a barrier milestone", () => {
  for (const dynamicFilter of ["in-list", "hash-lookup"] as const) {
    const settings = { dynamicFilter, extraProbeRows: true };
    assert.deepEqual(
      hashJoinMilestones(letters(settings)).map(({ label, at }) => [label, at]),
      [
        ["First build ready", 2.5],
        ["Filter published", 5.5],
        ["First match", 6.5],
        ["First output", 11.5],
        ["Final flush", 14.5],
      ],
    );
    for (const run of [
      letters({ ...settings, filterConsumer: false }),
      letters({ ...settings, type: "right-anti" }),
    ])
      assert.ok(
        !hashJoinMilestones(run).some((m) => m.id === "filter-published"),
      );
  }
});

test("matches are independent of join selection; build remainders can bypass the buffer", () => {
  for (const type of JOIN_TYPES) {
    const run = letters({ mode: "collect-left", type });
    const milestones = hashJoinMilestones(run);
    const first = run.events.find((e) => e.state.outputs.some((p) => p.length));
    assert.equal(milestones.find((m) => m.id === "first-match")?.at, 8, type);
    assert.equal(
      milestones.find((m) => m.id === "first-output")?.at,
      first?.at,
      type,
    );
    // LeftSemi returns three build rows directly at EOF, not a buffered tail.
    assert.equal(
      milestones.find((m) => m.id === "final-flush")?.at,
      type === "left-semi" ? undefined : type === "inner" ? 12 : 14,
      type,
    );
  }
});

test("stations use consumed batches, retaining simultaneous milestones and a local tail", () => {
  for (const partitions of [1, 2] as const)
    for (const target of [2, 4]) {
      const join = stationJoin(partitions, target, target === 4);
      assert.deepEqual(
        hashJoinMilestones(join).map(({ label, at }) => [label, at]),
        [
          ["First build ready", 3],
          ["First match", 3],
          ["First output", target === 4 ? 5 : 3],
          ["Final flush", 11],
        ],
      );
    }
});

test("plan-only, skipped probes and unmatched direct returns cannot invent work", () => {
  const { plan } = stationJoin(1, 4, true);
  assert.deepEqual(hashJoinMilestones(prepareHashJoin(plan)), []);
  const stream = {
    build: { batches: [[]], endAt: [1] },
    probe: {
      batches: [
        [{ id: "b", at: 4, rows: [{ id: "r", cells: { ref: 9, hour: 1 } }] }],
      ],
      endAt: [4],
    },
    outputBatchSize: 1,
  };
  const ready = { id: "first-build-ready", label: "First build ready", at: 1 };
  assert.deepEqual(hashJoinMilestones(prepareHashJoin(plan, stream)), [ready]);
  const right = prepareHashJoin({ ...plan, type: "right" }, stream);
  assert.deepEqual(hashJoinMilestones(right), [
    ready,
    { id: "first-output", label: "First output", at: 4 },
  ]);
});
