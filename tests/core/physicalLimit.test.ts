import assert from "node:assert/strict";
import test from "node:test";
import gathers from "../../fixtures/coalescePartitions/datafusion-56.0.json" with { type: "json" };
import native from "../../fixtures/limit/datafusion-56.0.json" with { type: "json" };
import {
  physicalFrame,
  preparePhysicalPlan,
} from "../../src/core/physical/playback.ts";
import {
  transfer,
  type PhysicalNode,
  type Scan,
  type Stage,
} from "../../src/core/physical/types.ts";

const schema = [{ name: "id", type: "Int32", nullable: false }];
function scan(parts: number[][][], fetch?: number): PhysicalNode<Scan> {
  return {
    id: "scan",
    path: [],
    schema,
    partitions: parts.length,
    children: [],
    op: {
      operator: "DataSourceExec",
      table: "orders",
      fetch,
      partitions: parts.map((lane, sourcePartition) =>
        lane.map((values, sourceBatch) => ({
          sourcePartition,
          sourceBatch,
          rows: values.map((v) => ({ id: String(v), cells: [v] })),
        })),
      ),
    },
  };
}
function gather(child: PhysicalNode, fetch?: number): PhysicalNode {
  return {
    id: "gather",
    path: [],
    schema,
    partitions: 1,
    children: [child],
    op: { operator: "CoalescePartitionsExec", fetch },
  };
}
function limit(
  child: PhysicalNode,
  skip: number,
  fetch: number | null,
  local = false,
): PhysicalNode {
  return {
    id: "limit",
    path: [],
    schema,
    partitions: local ? child.partitions : 1,
    children: [child],
    op: {
      operator: local ? "LocalLimitExec" : "GlobalLimitExec",
      skip,
      fetch,
    },
  };
}
const play = (root: PhysicalNode, batchSize = 4) =>
  preparePhysicalPlan({ root, batchSize });
const contents = (stage: Stage) =>
  stage.batches.map((part) => part.map((b) => b.rows.map((r) => r.cells[0])));

test("DF56 native local and global limits: read only requested batches, preserve slices", () => {
  const parts = [
    [
      [7, 3, 5],
      [9, 1, 8],
      [4, 6],
    ],
    [[11], [12, 13, 14]],
    [[21, 22, 23, 24]],
    [],
  ];
  for (const { kind, partitions, skip, fetch, lanes } of native.limits) {
    const input = scan(parts.slice(0, partitions));
    const { root, stages } = play(limit(input, skip, fetch, kind === "local"));
    assert.deepEqual(
      contents(root),
      lanes.map((l) => l.batches),
    );
    assert.deepEqual(
      stages[1].batches.map((l) => l.length),
      lanes.map((l) => l.read),
    );
    assert.equal(root.updates.length, stages[1].batches.flat().length);
    for (const { input, start } of root.updates)
      assert.ok(input && start >= input.at + transfer);
    for (const [p, lane] of lanes.entries())
      if (lane.inputEnded)
        assert.ok(root.endAt[p] >= stages[1].endAt[p] + transfer);
  }
});

test("skip, selected and excluded rows are distinct from untouched scan assignments", () => {
  const source = scan([[[1, 2, 3, 4, 5, 6, 7, 8, 9], [10]]]);
  const run = play(limit(source, 3, 2));
  const [root, input] = run.stages;
  assert.deepEqual(contents(input), [
    [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ],
  ]);
  assert.deepEqual(
    input.updates.map((u) => u.phase),
    ["Read", "Split"],
  );
  assert.deepEqual(
    root.updates.map((u) => [u.skipped, u.excluded]),
    [
      [3, 0],
      [0, 3],
    ],
  );
  assert.deepEqual(contents(root), [[[4], [5]]]);
  assert.equal(root.batches[0][1].rows[0], source.op.partitions[0][0].rows[4]);
  const first = root.batches[0][0];
  assert.deepEqual(physicalFrame(run, first.at).results, [[]]);
  assert.deepEqual(physicalFrame(run, first.at + transfer).results, [[first]]);
  assert.deepEqual(physicalFrame(run, run.duration).ended, [true]);
  assert.equal(run.duration, root.endAt[0]);
});

test("memory fetch is per partition, before batch splitting; fetch zero returns nothing", () => {
  const parts = [
    [[1, 2, 3, 4, 5, 6], [7]],
    [[], [8, 9], [10, 11, 12, 13]],
  ];
  const { root } = play(scan(parts, 5), 3);
  assert.deepEqual(contents(root), [
    [
      [1, 2, 3],
      [4, 5],
    ],
    [[], [8, 9], [10, 11, 12]],
  ]);
  assert.deepEqual(play(scan(parts, 0)).root.updates, []);
  assert.deepEqual(contents(play(limit(scan(parts, 2), 0, 4, true)).root), [
    [[1, 2]],
    [[], [8, 9]],
  ]);
});

test("an exact memory skip keeps polling through empty batches before checking fetch", () => {
  const source = scan([[[1], [], [2], [], [3]]]);
  assert.deepEqual(contents(play(limit(source, 1, null)).root), [
    [[2], [], [3]],
  ]);
  assert.deepEqual(contents(play(limit(source, 1, 0)).stages[1]), [
    [[1], [], [2]],
  ]);
});

test("LIMIT 5 OFFSET 2: concurrent memory inputs, gather fetch 7, global skip once", () => {
  const parts = [8, 6, 4, 3].map((count, p) =>
    Array.from({ length: count }, (_, i) =>
      Array.from({ length: 4 }, (_, j) => 100 * p + 4 * i + j),
    ),
  );
  const plan = limit(gather(scan(parts, 7), 7), 2, 5);
  const run = play(plan);
  const [root, gathered, input] = run.stages;
  assert.deepEqual(contents(root), [
    [
      [2, 3],
      [100, 101, 102],
    ],
  ]);
  assert.deepEqual(contents(gathered), [
    [
      [0, 1, 2, 3],
      [100, 101, 102],
    ],
  ]);
  assert.deepEqual(
    gathered.updates.map((u) => u.excluded),
    [0, 1],
  );
  assert.deepEqual(
    root.updates.map((u) => [u.skipped, u.excluded]),
    [
      [2, 0],
      [0, 0],
    ],
  );
  assert.ok(
    input.batches.every((lane) => lane.length >= 1 && lane.length <= 2),
  );
  assert.ok(input.updates.every((u) => u.at <= gathered.updates.at(-1)!.at));
  assert.deepEqual(play(plan).stops, run.stops);
  assert.deepEqual(
    contents(play(limit(gather(scan(parts, 7), 7), 2, null)).root),
    contents(root),
  );
});

test("gather checks the next poll after an exact fit unless downstream already stopped", () => {
  const source = scan([[[1, 2], [3], [4]]]);
  const exact = play(gather(source, 2));
  assert.deepEqual(contents(exact.root), [[[1, 2]]]);
  assert.deepEqual(contents(exact.stages[1]), [[[1, 2], [3]]]);
  assert.deepEqual(
    exact.root.updates.map((u) => u.excluded),
    [0, 1],
  );
  assert.deepEqual(contents(play(gather(source, 0)).stages[1]), [[[1, 2]]]);
  assert.deepEqual(contents(play(gather(source, 1)).stages[1]), [[[1, 2]]]);
  for (const fetch of [2, 3, undefined]) {
    const [root, gathered, input] = play(
      limit(gather(source, fetch), 0, 2),
    ).stages;
    assert.deepEqual(contents(root), [[[1, 2]]]);
    assert.deepEqual(contents(input), contents(root));
    assert.equal(gathered.updates.length, 1);
  }
});

test("DF56 gathers: same cardinality, only ordered prefixes of each input", () => {
  const parts = [
    [
      [1, 2, 3],
      [4, 5],
    ],
    [
      [6, 7],
      [8, 9, 10],
    ],
    [[11]],
    [],
  ];
  for (const { partitions, fetch, batches } of gathers) {
    const lanes = parts.slice(0, partitions);
    const source = scan(lanes, fetch ?? undefined);
    const { root } = play(gather(source, fetch ?? undefined));
    const rows = contents(root).flat(2);
    assert.equal(rows.length, batches.flat().length);
    if (fetch === null)
      assert.deepEqual([...rows].sort(), batches.flat().sort());
    for (const part of lanes) {
      const ids = part.flat();
      const returned = rows.filter((v) => ids.includes(Number(v)));
      assert.deepEqual(returned, ids.slice(0, returned.length));
    }
  }
});

test("bounded scans and gathers honor join probe readiness", () => {
  const build = { ...scan([[[1], [2]]]), id: "build" };
  const probe = limit(gather(scan([[[1], [2]], [[3]]], 1), 1), 0, 1);
  const { root, stages } = play({
    id: "join",
    path: [],
    schema,
    partitions: 1,
    children: [build, probe],
    op: {
      operator: "HashJoinExec",
      type: "Inner",
      mode: "CollectLeft",
      buildKey: 0,
      probeKey: 0,
      projection: [0],
    },
  });
  assert.deepEqual(contents(root), [[[1]]]);
  assert.ok(stages.at(-1)!.updates.every((u) => u.start >= root.readyAt![0]));
});

test("reject invalid counts, distributions and unmodeled cancellation paths", () => {
  const source = scan([[[1]]]);
  const project: PhysicalNode = {
    ...source,
    id: "project",
    op: { operator: "ProjectionExec", slots: [0] },
    children: [source],
  };
  for (const plan of [
    limit(project, 0, 1),
    gather(project, 1),
    limit(gather(project), 0, 1),
  ])
    assert.throws(() => play(plan), /cancellation/i);
  for (const plan of [
    limit(scan([[[1]], [[2]]]), 0, 1),
    limit(source, 0, null, true),
    limit(source, 1, 1, true),
    limit(source, -1, 1),
    limit(source, 0, 1.5),
    scan([[[1]]], -1),
    gather(source, Infinity),
  ])
    assert.throws(() => play(plan));
});
