import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSortRun,
  DEFAULT_SORT_LESSON,
} from "../../src/core/sortRecording.ts";
import {
  buildMergeRun,
  DEFAULT_MERGE,
} from "../../src/core/sortPreservingMergeRecording.ts";
import {
  mergeMilestones,
  sortMilestones,
} from "../../src/core/orderingMilestones.ts";
import { runDataFusion } from "./dataFusion.ts";

test("Sort follows each lane's recorded input and output, even when another lane is still reading", () => {
  const run = buildSortRun(runDataFusion, DEFAULT_SORT_LESSON);
  const stops = sortMilestones(run);
  assert.deepEqual(
    stops.map(({ id, at }) => [id, at]),
    [
      ["first-input", 2],
      ["input-end", 3],
      ["first-output", 4],
      ["complete", 7.1],
    ],
  );
  const ordered = sortMilestones(
    buildSortRun(runDataFusion, {
      ...DEFAULT_SORT_LESSON,
      inputOrdered: true,
      fetch: 1,
    }),
  );
  assert.deepEqual(
    ordered.map((m) => m.id),
    ["first-input", "first-output", "complete"],
  );
  assert.equal(ordered[0].at, ordered[1].at);
});

test("TopK candidate milestones describe inferred decisions only when present", () => {
  const run = buildSortRun(runDataFusion, { ...DEFAULT_SORT_LESSON, fetch: 3 });
  const stops = sortMilestones(run);
  const decisions = run.lanes.flatMap((lane) => lane.decisions);
  assert.equal(
    stops.find((s) => s.id === "cutoff")?.at,
    decisions.find((d) => d.cutoff !== undefined)?.at,
  );
  assert.equal(
    stops.find((s) => s.id === "eviction")?.at,
    decisions.find((d) => d.evicted)?.at,
  );
  assert.equal(
    stops.find((s) => s.id === "rejection")?.at,
    decisions.find((d) => d.rejected)?.at,
  );
  assert.ok(stops.every((m) => run.events.some((e) => e.at === m.at)));
  const large = sortMilestones(
    buildSortRun(runDataFusion, { ...DEFAULT_SORT_LESSON, fetch: 20 }),
  );
  assert.ok(
    !large.some((s) => ["cutoff", "eviction", "rejection"].includes(s.id)),
  );
});

test("Merge distinguishes inferred picks from merge and limit returns, including a fully skipped stream", () => {
  for (const skip of [0, 1, 16]) {
    const run = buildMergeRun(runDataFusion, { ...DEFAULT_MERGE, skip });
    const stops = mergeMilestones(run);
    const at = (id: string) => stops.find((m) => m.id === id)?.at;
    assert.equal(at("first-pick"), run.events.find((e) => e.state.pick)?.at);
    assert.equal(
      at("first-tie"),
      run.events.find((e) => e.state.pick?.tie)?.at,
    );
    assert.equal(at("first-output"), run.outputs[0].at);
    assert.equal(at("limit-output"), run.limitOutputs[0]?.at);
    assert.equal(at("complete"), run.time);
    assert.ok(stops.every((s, i) => !i || s.at >= stops[i - 1].at));
  }
});
