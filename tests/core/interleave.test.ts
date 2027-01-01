import assert from "node:assert/strict";
import test from "node:test";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import {
  buildInterleaveRun,
  DEFAULT_INTERLEAVE,
  interleaveQuery,
  type InterleaveConfig,
} from "../../src/core/interleaveRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

function expectedRows(inputs: 2 | 3) {
  const rows: string[] = [];
  for (let k = 1; k <= 8; k++) rows.push(`${k}:${10 + k}`);
  for (let k = 1; k <= 8; k++) rows.push(`${k}:${100 + k}`);
  if (inputs === 3) {
    for (const k of [1, 2, 4, 6]) rows.push(`${k}:${200 + k}`);
  }
  return rows.sort();
}

test("InterleaveExec preserves hash partitioning and interleaves batches per partition", () => {
  const run = buildInterleaveRun(runDataFusion, DEFAULT_INTERLEAVE);
  assert.equal(run.operator, "InterleaveExec");
  assert.equal(run.version, "56.0.0");
  assert.equal(run.outputPartitions, 3);
  assert.equal(run.inputs.length, 3);
  assert.equal(run.outputs.length, 3);

  const keyOwner = new Map<number, number>();
  for (let p = 0; p < run.outputPartitions; p++) {
    const outBatches = run.outputs[p];
    assert.ok(
      outBatches.length >= 2,
      `P${p} should return batches from A and B`,
    );
    const branchesSeen = new Set(outBatches.map((b) => b.branch));
    assert.deepEqual([...branchesSeen].sort(), [0, 1]);
    for (const batch of outBatches) {
      for (const row of batch.rows) {
        if (keyOwner.has(row.k)) {
          assert.equal(
            keyOwner.get(row.k),
            p,
            `key ${row.k} must stay in one hash partition`,
          );
        } else {
          keyOwner.set(row.k, p);
        }
      }
    }
  }
  assert.equal(keyOwner.size, 8);

  const allOut = run.outputs
    .flat()
    .flatMap((b) => b.rows.map((r) => `${r.k}:${r.total}`))
    .sort();
  assert.deepEqual(allOut, expectedRows(2));

  for (const { at, state } of run.events) {
    assert.equal(lessonSnapshot(run, at), state);
    for (const lane of state.lanes) {
      const received = lane.branches.reduce((n, b) => n + b.received, 0);
      assert.equal(received, lane.returned + (lane.current?.rows.length ?? 0));
    }
  }

  const end = lessonSnapshot(run, run.time);
  assert.equal(end.status, "complete");
  assert.ok(
    end.lanes.every((l) => l.ended && l.branches.every((b) => b.ended)),
  );
});

test("UnionExec contrast increases output partition count and splits keys across partitions", () => {
  const run = buildInterleaveRun(runDataFusion, {
    ...DEFAULT_INTERLEAVE,
    mode: "union",
  });
  assert.equal(run.operator, "UnionExec");
  assert.equal(run.outputPartitions, 6);
  assert.equal(run.outputs.length, 6);

  const keyPartitions = new Map<number, Set<number>>();
  for (let p = 0; p < run.outputPartitions; p++) {
    const expectedBranch = Math.floor(p / 3);
    assert.ok(run.outputs[p].length > 0);
    for (const batch of run.outputs[p]) {
      assert.equal(batch.branch, expectedBranch);
      assert.equal(batch.sourcePartition, p % 3);
      for (const row of batch.rows) {
        if (!keyPartitions.has(row.k)) keyPartitions.set(row.k, new Set());
        keyPartitions.get(row.k)!.add(p);
      }
    }
  }
  for (let k = 1; k <= 8; k++) {
    assert.equal(
      keyPartitions.get(k)?.size,
      2,
      `key ${k} is split across two UnionExec output partitions`,
    );
  }
});

test("all eight partition, input, and operator combinations conserve rows and handle empty branch C P2", () => {
  for (const partitions of [2, 3] as const) {
    for (const inputs of [2, 3] as const) {
      for (const mode of ["interleave", "union"] as const) {
        const config: InterleaveConfig = { partitions, inputs, mode };
        const run = buildInterleaveRun(runDataFusion, config);
        assert.equal(
          run.operator,
          mode === "interleave" ? "InterleaveExec" : "UnionExec",
        );
        assert.equal(
          run.outputPartitions,
          mode === "interleave" ? partitions : inputs * partitions,
        );
        const actual = run.outputs
          .flat()
          .flatMap((b) => b.rows.map((r) => `${r.k}:${r.total}`))
          .sort();
        assert.deepEqual(actual, expectedRows(inputs));

        if (mode === "interleave" && partitions === 3 && inputs === 3) {
          const end = lessonSnapshot(run, run.time);
          const cInP2 = end.lanes[2].branches[2];
          assert.deepEqual(cInP2, { received: 0, ended: true });
          assert.ok(end.lanes[2].returned > 0);
        }
      }
    }
  }
});

test("invalid configs and mismatched, corrupted, or truncated recordings fail explicitly", () => {
  assert.throws(
    () =>
      interleaveQuery({
        partitions: 4 as 3,
        inputs: 2,
        mode: "interleave",
      }),
    /Partitions/,
  );
  assert.throws(
    () =>
      interleaveQuery({
        partitions: 3,
        inputs: 1 as 2,
        mode: "interleave",
      }),
    /Inputs/,
  );
  assert.throws(
    () =>
      interleaveQuery({
        partitions: 3,
        inputs: 2,
        mode: "merge" as "interleave",
      }),
    /mode/,
  );

  const { sql, options } = interleaveQuery(DEFAULT_INTERLEAVE);
  const original = runDataFusion(sql, options);
  const rootId = original.nodes.length - 1;

  const edits: ((r: typeof original) => void)[] = [
    // Wrong engine version
    (r) => {
      r.engineVersion = undefined;
    },
    // Mismatched operator: UnionExec returned when InterleaveExec expected
    (r) => {
      r.nodes[rootId].name = "UnionExec";
    },
    // Wrong output partition count
    (r) => {
      r.nodes[rootId].partitions = 6;
    },
    // Wrong child count
    (r) => {
      r.nodes[rootId].children = r.nodes[rootId].children.slice(0, 1);
    },
    // Missing hash partitioning in child branch
    (r) => {
      for (const n of r.nodes) {
        if (n.name === "RepartitionExec")
          n.display = "RepartitionExec: partitioning=RoundRobinBatch(3)";
      }
    },
    // Poll error
    (r) => {
      const p = completedPolls(r).find((e) => e.node === rootId)!;
      p.result = "error";
      p.error = "simulated failure";
    },
    // Corrupted output row
    (r) => {
      const p = completedPolls(r).find(
        (e) => e.node === rootId && e.result === "batch",
      )!;
      p.rows![0].total = "99999";
    },
    // Output batch before input batch
    (r) => {
      const firstChildPollIdx = r.events.findIndex(
        (e) =>
          e.event === "poll" &&
          e.result === "batch" &&
          original.nodes[rootId].children.includes(e.node),
      );
      r.events.splice(firstChildPollIdx, 1);
    },
    // Premature output end
    (r) => {
      const firstChildEndIdx = r.events.findIndex(
        (e) =>
          e.event === "poll" &&
          e.result === "end" &&
          original.nodes[rootId].children.includes(e.node),
      );
      r.events.splice(firstChildEndIdx, 1);
    },
    // Truncated recording (missing root end)
    (r) => {
      let lastEndIdx = -1;
      for (let i = r.events.length - 1; i >= 0; i--) {
        const e = r.events[i];
        if (e.event === "poll" && e.node === rootId && e.result === "end") {
          lastEndIdx = i;
          break;
        }
      }
      r.events.splice(lastEndIdx, 1);
    },
  ];

  for (const edit of edits) {
    const broken = structuredClone(original);
    edit(broken);
    assert.throws(() => buildInterleaveRun(() => broken, DEFAULT_INTERLEAVE));
  }
});
