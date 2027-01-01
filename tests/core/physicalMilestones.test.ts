import assert from "node:assert/strict";
import test from "node:test";
import { physicalMilestones } from "../../src/core/physical/milestones.ts";
import {
  physicalFrame,
  preparePhysicalPlan,
  type PhysicalRun,
} from "../../src/core/physical/playback.ts";
import { transfer, type PhysicalNode } from "../../src/core/physical/types.ts";

const schema = [{ name: "key", type: "Int32", nullable: false }];
function scan(id: string, lanes: number[][][]): PhysicalNode {
  return {
    id,
    path: [],
    schema,
    children: [],
    partitions: lanes.length,
    op: {
      operator: "DataSourceExec",
      table: "keys",
      partitions: lanes.map((lane, p) =>
        lane.map((values, b) => ({
          sourcePartition: p,
          sourceBatch: b,
          rows: values.map((key, r) => ({
            id: `${id}:${p}:${b}:${r}`,
            cells: [key],
          })),
        })),
      ),
    },
  };
}

function join(
  build: number[],
  probe: number[][][],
  type: "Inner" | "Left" = "Inner",
): PhysicalNode {
  return {
    id: "join",
    path: [],
    schema,
    partitions: probe.length,
    children: [scan("build", [[build]]), scan("probe", probe)],
    op: {
      operator: "HashJoinExec",
      mode: "CollectLeft",
      type,
      buildKey: 0,
      probeKey: 0,
      projection: [0],
    },
  };
}

function checkpoints(run: PhysicalRun) {
  const choices = physicalMilestones(run);
  const times = new Map(
    choices.map(({ label, step }) => [label, run.stops[step]]),
  );
  assert.equal(times.size, choices.length);
  for (const [i, { step }] of choices.entries()) {
    assert.ok(Number.isFinite(run.stops[step]));
    if (i > 0) assert.ok(step > choices[i - 1].step);
  }
  assert.equal(choices.at(-1)?.label, "All results");
  assert.equal(times.get("All results"), run.duration);
  return times;
}

test("branching plan jumps to buffered matches, returned batches, then live routing", () => {
  const root: PhysicalNode = {
    id: "exchange",
    path: [],
    schema,
    partitions: 2,
    op: { operator: "RepartitionExec", mode: "Hash", keys: [0] },
    children: [
      join(
        [1, 4, 7],
        [
          [
            [1, 2, 3],
            [4, 5, 6],
          ],
          [[7, 8]],
        ],
      ),
    ],
  };
  const run = preparePhysicalPlan({ root, batchSize: 4 });
  const stage = run.root.children[0];
  const times = checkpoints(run);
  const match = times.get("First join match")!;
  assert.deepEqual(
    stage.updates
      .filter((u) => u.at === match)
      .map((u) => [u.partition, u.buffered?.length]),
    [[1, 1]],
  );
  assert.ok(stage.batches.flat().every((b) => b.at > match));
  assert.equal(times.get("First join output"), stage.batches[1][0].at);
  assert.equal(
    times.get("First routing"),
    run.root.updates.find((u) => u.routes?.length)?.start,
  );
  const scans = [...times.keys()].filter((label) =>
    label.includes("First scan batch"),
  );
  assert.equal(scans.length, 2);
  assert.ok(scans.every((label) => !label.includes("NaN")));
});

test("a duplicate backlog can return after probe EOF without any join flush", () => {
  const run = preparePhysicalPlan({
    root: join(Array(12).fill(1), [[[1]]]),
    batchSize: 2,
  });
  const eof = run.root.updates.find((u) => u.phase === "Finish probe")!;
  const lane = run.root.batches[0];
  assert.ok(lane.at(-1)!.at > eof.at);
  const times = checkpoints(run);
  assert.equal(times.get("First join match and output"), lane[0].at);
  assert.equal(times.get("Last join output"), lane.at(-1)!.at);
  assert.ok(![...times.keys()].some((label) => /flush/i.test(label)));
});

test("a left join may have output but no match; an inner miss has neither", () => {
  for (const type of ["Left", "Inner"] as const) {
    const run = preparePhysicalPlan({
      root: join([1], [[], [[2]]], type),
      batchSize: 4,
    });
    const times = checkpoints(run);
    assert.ok(![...times.keys()].some((label) => /match/i.test(label)));
    assert.equal(times.has("First join output"), type === "Left");
    assert.equal(times.has("First result"), type === "Left");
  }
});

test("empty partitions can end before the first result; zero-row batches aren't results", () => {
  const run = preparePhysicalPlan({
    root: scan("0", [[], [[], [5]]]),
    batchSize: 4,
  });
  const times = checkpoints(run);
  const first = times.get("First result")!;
  assert.equal(first, run.root.batches[1][1].at + transfer);
  assert.equal(physicalFrame(run, first).results[1].at(-1)?.rows.length, 1);
  assert.ok(
    [...times].some(
      ([label, t]) =>
        label.includes("First partition finished") && t === run.root.endAt[0],
    ),
  );
  const empty = preparePhysicalPlan({
    root: scan("0", [[], []]),
    batchSize: 4,
  });
  assert.deepEqual([...checkpoints(empty).keys()], ["All results"]);
});

test("simultaneous filter tail and output share a single stop", () => {
  const root: PhysicalNode = {
    id: "0",
    path: [],
    partitions: 1,
    children: [scan("1", [[[1, 2]]])],
    schema,
    op: {
      operator: "FilterExec",
      predicates: [{ slot: 0, comparison: ">", threshold: 1 }],
    },
  };
  const run = preparePhysicalPlan({ root, batchSize: 4 });
  const times = checkpoints(run);
  assert.equal(times.get("First filter match"), run.root.updates[0].at);
  const at = run.root.batches[0][0].at;
  const label = [...times].find(([, t]) => t === at)![0];
  assert.match(label, /First filter output/);
  assert.match(label, /Final Filter flush/);
});

test("global accumulator updates never create a group milestone", () => {
  const root: PhysicalNode = {
    id: "0",
    path: [],
    partitions: 1,
    children: [scan("1", [[[5]]])],
    schema: [{ name: "count", type: "Int64", nullable: false }],
    op: {
      operator: "AggregateExec",
      mode: "Single",
      keys: [],
      clustering: "None",
      measures: [{ fn: "COUNT", slot: null, states: [] }],
    },
  };
  const run = preparePhysicalPlan({ root, batchSize: 4 });
  const times = checkpoints(run);
  assert.ok(![...times.keys()].some((label) => label.includes("group")));
  assert.equal(times.get("First accumulator update"), run.root.updates[0].at);
});

test("pressure requires an exact aggregate event and an existing stop", () => {
  const root: PhysicalNode = {
    id: "0",
    path: [],
    partitions: 1,
    children: [scan("1", [[[1], [2]]])],
    schema: [...schema, { name: "count", type: "Int64", nullable: false }],
    op: {
      operator: "AggregateExec",
      mode: "Partial",
      keys: [0],
      clustering: "None",
      measures: [{ fn: "COUNT", slot: null, states: [1] }],
    },
  };
  const run = preparePhysicalPlan({ root, batchSize: 4 });
  const hasPressure = () =>
    [...checkpoints(run).keys()].some((label) =>
      label.includes("Pressure flush"),
    );
  const flush = run.root.updates.at(-1)!;
  assert.equal(flush.at, run.root.batches[0][0].at);
  run.root.children[0].updates[0].phase = "Pressure flush";
  flush.phase = "Pressure flush pending";
  assert.equal(hasPressure(), false);
  flush.phase = "Pressure flush";
  assert.equal(checkpoints(run).get("Pressure flush"), flush.at);
  run.stops = run.stops.filter((t) => t !== flush.at);
  assert.equal(hasPressure(), false);
});

test("sort and merge milestones point to real commits, not initial input arrival", () => {
  const keys = [{ slot: 0, descending: false, nullsFirst: false }];
  const sorted: PhysicalNode = {
    id: "1",
    path: [0],
    partitions: 2,
    schema,
    children: [scan("2", [[[4, 1]], [[3, 2]]])],
    op: {
      operator: "SortExec",
      keys,
      preservePartitioning: true,
      inputOrdered: false,
    },
  };
  const root: PhysicalNode = {
    id: "0",
    path: [],
    partitions: 1,
    schema,
    children: [sorted],
    op: { operator: "SortPreservingMergeExec", keys },
  };
  const run = preparePhysicalPlan({ root, batchSize: 2 });
  const time = (name: string) =>
    [...checkpoints(run)].find(([label]) => label.includes(name))?.[1];
  assert.equal(
    time("First partition sorted"),
    run.stages[1].updates.find((u) => u.phase === "Sort")!.at,
  );
  assert.equal(time("First merge picks"), run.root.updates[0].at);
  assert.equal(time("First merged batch"), run.root.batches[0][0].at);
  assert.equal(time("First result"), run.root.batches[0][0].at + transfer);
});

test("shared cutoff and gather milestones require a publication or a return", () => {
  const child = scan("source", [[[4, 1, 3]], [[7, 6, 5]]]);
  const root: PhysicalNode = {
    id: "sort",
    path: [],
    partitions: 2,
    schema,
    children: [child],
    op: {
      operator: "SortExec",
      keys: [{ slot: 0, descending: false, nullsFirst: false }],
      preservePartitioning: true,
      inputOrdered: false,
      fetch: 3,
    },
  };
  const run = preparePhysicalPlan({ root, batchSize: 2 });
  const first = run.root.updates.find((u) => u.publishedCutoff)!;
  assert.equal(checkpoints(run).get("First shared cutoff"), first.at);
  const gather: PhysicalNode = {
    ...root,
    id: "gather",
    partitions: 1,
    op: { operator: "CoalescePartitionsExec", fetch: 5 },
  };
  const gathered = preparePhysicalPlan({ root: gather, batchSize: 2 });
  assert.equal(
    checkpoints(gathered).get("First gathered batch"),
    gathered.root.batches[0][0].at,
  );
  const empty = preparePhysicalPlan({
    root: { ...gather, children: [scan("empty", [[], []])] },
    batchSize: 2,
  });
  assert.equal(checkpoints(empty).has("First gathered batch"), false);
});
