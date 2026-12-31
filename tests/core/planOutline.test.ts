import assert from "node:assert/strict";
import test from "node:test";
import { simulateHourlyPeak } from "../../src/core/fullPlans/hourlyPeak.ts";
import { planOutline } from "../../src/core/fullPlans/planOutline.ts";

test("the navigator follows physical inputs from the root, not array order", () => {
  for (const layout of ["original", "ranges"] as const) {
    const run = simulateHourlyPeak(layout);
    const outline = planOutline([...run.nodes].reverse(), "result");
    assert.deepEqual(
      outline.map(({ node }) => node),
      [...run.nodes].reverse(),
    );
    assert.deepEqual(
      outline.map(({ depth }) => depth),
      run.nodes.map((_, i) => i),
    );
    for (const { node } of outline) {
      if (node.id === "scan") continue;
      for (const e of run.events.filter((e) => e.node === node.id && e.input)) {
        assert.ok(
          run.events.some((p) => p.node === node.input && p.output === e.input),
        );
      }
    }
  }
});

test("a join keeps its two scan identities, input roles and branch depths", () => {
  const nodes = [
    { id: "rides", input: null },
    { id: "join", input: { probe: "count", build: "stations" } },
    { id: "stations", input: null },
    { id: "count", input: "rides" },
    { id: "max", input: "join" },
  ];
  assert.deepEqual(
    planOutline(nodes, "max").map(({ node, depth, role }) => [
      node.id,
      depth,
      role,
    ]),
    [
      ["max", 0, undefined],
      ["join", 1, undefined],
      ["stations", 2, "build"],
      ["count", 2, "probe"],
      ["rides", 3, undefined],
    ],
  );
  assert.throws(() => planOutline(nodes.slice(1), "max"), /Missing/);
  assert.throws(() => planOutline(nodes, "join"), /Disconnected/);
  assert.throws(() => planOutline([...nodes, nodes[0]], "max"), /Duplicate/);
  assert.throws(() => planOutline([{ id: "x", input: "x" }], "x"), /Repeated/);
});
