import test from "node:test";
import assert from "node:assert/strict";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("executes every output partition of a multi-partition root plan", () => {
  const recording = runDataFusion("SELECT k, v FROM t", {
    targetPartitions: 2,
    tables: {
      t: {
        columns: [
          { name: "k", type: "utf8", nullable: false },
          { name: "v", type: "int32", nullable: false },
        ],
        partitions: [[[{ k: "A", v: 1 }]], [[{ k: "B", v: 2 }]]],
      },
    },
  });
  const root = recording.nodes.at(-1)!.node;
  const rows = completedPolls(recording)
    .filter((poll) => poll.node === root && poll.result === "batch")
    .flatMap((poll) => poll.rows ?? [])
    .sort((a, b) => (a.k ?? "").localeCompare(b.k ?? ""));
  assert.deepEqual(rows, [
    { k: "A", v: "1" },
    { k: "B", v: "2" },
  ]);
});

test("executes multi-partition grouped query without dropping partitions", () => {
  const recording = runDataFusion(
    "SELECT v % 4 AS g, COUNT(*) AS n FROM generate_series(1, 20) AS t(v) GROUP BY v % 4",
    { targetPartitions: 2 },
  );
  const root = recording.nodes.at(-1)!.node;
  const rows = completedPolls(recording)
    .filter((poll) => poll.node === root && poll.result === "batch")
    .flatMap((poll) => poll.rows ?? [])
    .sort((a, b) => Number(a.g) - Number(b.g));
  assert.deepEqual(rows, [
    { g: "0", n: "5" },
    { g: "1", n: "5" },
    { g: "2", n: "5" },
    { g: "3", n: "5" },
  ]);
});

test("applies DataFusion config options from options.config", () => {
  const recording = runDataFusion("SELECT 1 AS x", {
    config: { "datafusion.execution.batch_size": "3" },
  });
  assert.ok(recording.events.length > 0);
  assert.throws(
    () =>
      runDataFusion("SELECT 1 AS x", {
        config: { "datafusion.execution.no_such_setting": "1" },
      }),
    /Config value/,
  );
});

test("records child node ids for unary and binary operators", () => {
  const recording = runDataFusion(
    "SELECT a.k, b.v FROM a INNER JOIN b ON a.k = b.k ORDER BY a.k",
    {
      targetPartitions: 1,
      tables: {
        a: {
          columns: [{ name: "k", type: "utf8", nullable: false }],
          batches: [[{ k: "A" }]],
        },
        b: {
          columns: [
            { name: "k", type: "utf8", nullable: false },
            { name: "v", type: "int32", nullable: false },
          ],
          batches: [[{ k: "A", v: 1 }]],
        },
      },
    },
  );
  const join = recording.nodes.find((n) => n.name === "HashJoinExec");
  assert.ok(join, recording.plan);
  assert.equal(join.children.length, 2);
  for (const childId of join.children) {
    assert.equal(recording.nodes[childId].name, "DataSourceExec");
  }
  const sort = recording.nodes.find((n) => n.name === "SortExec");
  assert.ok(sort, recording.plan);
  assert.equal(sort.children.length, 1);
  assert.equal(sort.partitions, 1);
});
