import assert from "node:assert/strict";
import test from "node:test";
import { buildFilterRun, DEFAULT_FILTER } from "../../src/core/filter.ts";
import { filterMilestones } from "../../src/core/filterMilestones.ts";
import { prepareFilter } from "../../src/core/filterPlan.ts";
import { runDataFusion } from "./dataFusion.ts";

test("Filter stops at evaluation, readiness, return and the last actual tail flush", () => {
  const run = buildFilterRun(runDataFusion, DEFAULT_FILTER);
  assert.deepEqual(
    filterMilestones(run.events).map(({ id, at }) => [id, at]),
    [
      ["first-match", 2],
      ["full-batch", 2],
      ["first-output", 4],
      ["final-flush", 9],
      ["complete", 12],
    ],
  );
  const shifted = run.events.map((e) => ({ ...e, at: e.at + 0.25 }));
  assert.deepEqual(
    filterMilestones(shifted),
    filterMilestones(run.events).map((m) => ({ ...m, at: m.at + 0.25 })),
  );
});

test("Filter omits unavailable milestones and never counts a bypass as a flush", () => {
  const milestones = (threshold: number) =>
    filterMilestones(
      buildFilterRun(runDataFusion, {
        ...DEFAULT_FILTER,
        partitions: 1,
        threshold,
      }).events,
    );
  assert.deepEqual(
    milestones(60).map((m) => m.id),
    ["complete"],
  );
  assert.deepEqual(
    milestones(0).map((m) => [m.id, m.at]),
    [
      ["first-match", 2],
      ["first-output", 4],
      ["full-batch", 12],
      ["complete", 22],
    ],
  );
  const single = milestones(20);
  assert.equal(single.find((m) => m.id === "full-batch")?.at, 8);
  assert.equal(single.find((m) => m.id === "first-output")?.at, 10);
  assert.deepEqual(filterMilestones([]), []);
});

test("Filter plan milestones use the supplied edge clock, not standalone stops", () => {
  const plan = {
    partitions: 2,
    column: "n",
    comparison: ">" as const,
    threshold: 0,
  };
  assert.deepEqual(filterMilestones(prepareFilter(plan)), []);
  const batch = (id: string, at: number) => ({
    id,
    at,
    rows: [{ id, cells: { n: 1 } }],
  });
  const input = {
    batches: [[batch("a", 3.5)], [batch("b", 0), batch("c", 2)]],
    outputBatchSize: 2,
    endAt: [5, 10],
  };
  assert.deepEqual(
    filterMilestones(prepareFilter(plan, input)).map((m) => [m.id, m.at]),
    [
      ["first-match", 0],
      ["full-batch", 2],
      ["first-output", 2],
      ["final-flush", 5],
      ["complete", 10],
    ],
  );
});
