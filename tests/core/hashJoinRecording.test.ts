import test from "node:test";
import assert from "node:assert/strict";
import { runLesson } from "../../src/core/lessonTrace.ts";
import {
  DEFAULT_JOIN,
  HashJoinMachine,
  JOIN_TYPES,
} from "../../src/core/hashJoin.ts";
import type { JoinConfig } from "../../src/core/hashJoin.ts";
import { hashJoinRunFromDataFusion } from "../../src/core/hashJoinRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("both lesson timelines share one unpruned multi-partition DataFusion recording", () => {
  for (const mode of ["collect-left", "partitioned"] as const) {
    let calls = 0;
    const run = hashJoinRunFromDataFusion(
      (sql, options) => {
        calls++;
        assert.equal(options?.targetPartitions, 2);
        assert.equal(options?.batchSize, 4);
        return runDataFusion(sql, options);
      },
      { ...DEFAULT_JOIN, mode, extraProbeRows: true, dynamicFilter: "in-list" },
    );
    assert.equal(calls, 1);
    const { plan, join } = run;
    assert.equal(
      join.hashJoin?.mode,
      mode === "collect-left" ? "CollectLeft" : "Partitioned",
    );
    assert.equal(join.partitions, 2);
    assert.equal(plan.resultRows.length, 7);
    const batch = plan.flights.find(
      (f) => f.from === join.node && f.rows.length,
    )!;
    assert.deepEqual(Object.keys(batch.rows[0]).sort(), [
      "lid",
      "lkey",
      "lvalue",
      "rid",
      "rkey",
      "rvalue",
    ]);
    assert.equal(
      plan.flights.filter((f) => f.from === join.node).flatMap((f) => f.rows)
        .length,
      7,
    );
    assert.equal(run.right.flat().length, 8);
    assert.equal(run.events.at(-1)!.state.probed.flat().length, 4);
  }
});

test("the native join still coalesces small probe results with session coalesce_batches disabled", () => {
  for (const enabled of ["true", "false"]) {
    const { plan, join } = hashJoinRunFromDataFusion(
      (sql, options) =>
        runDataFusion(sql, {
          ...options,
          config: {
            ...options?.config,
            "datafusion.execution.coalesce_batches": enabled,
          },
        }),
      {
        ...DEFAULT_JOIN,
        partitions: 1,
        mode: "collect-left",
        outputBatchSize: 4,
      },
    );
    assert.deepEqual(
      plan.flights
        .filter((f) => f.from === join.node)
        .map((f) => f.rows.length),
      [4, 3],
    );
  }
});

test("WASM supplies payloads while the lesson explains indexing and upstream pruning", () => {
  for (const dynamicFilter of ["in-list", "hash-lookup"] as const) {
    const run = hashJoinRunFromDataFusion(runDataFusion, {
      ...DEFAULT_JOIN,
      dynamicFilter,
    });
    const publish = run.events.find((event) => event.kind === "filter-publish");
    assert.ok(publish);
    assert.ok(publish.state.buildReady.every(Boolean));
    assert.deepEqual(publish.state.indexes[0][0].ids, ["L1", "L2"]);
    const final = run.events.at(-1)!.state;
    assert.deepEqual(
      final.dynamicFilter.removed.flat().map((r) => r.id),
      ["R5"],
    );
    assert.equal(final.outputs.flat().length, 7);
    assert.deepEqual(
      final.outputs.flat().find((r) => r.id === "L2|R1"),
      {
        id: "L2|R1",
        left: { id: "L2", key: "A", value: 20 },
        right: { id: "R1", key: "A", value: 100 },
      },
    );
  }
});

test("missing, duplicate or inconsistent DataFusion rows cannot silently become teaching results", () => {
  for (const change of ["missing", "duplicate", "value"]) {
    assert.throws(
      () =>
        hashJoinRunFromDataFusion((sql, options) => {
          const recording = runDataFusion(sql, options);
          const root = recording.nodes.at(-1)!.node;
          for (const poll of recording.events) {
            if (
              poll.event !== "poll" ||
              poll.node !== root ||
              !poll.rows?.length
            )
              continue;
            if (change === "missing") poll.rows.pop();
            else if (change === "duplicate") poll.rows.push(poll.rows[0]);
            else poll.rows[0].lvalue = "999";
            break;
          }
          return recording;
        }, DEFAULT_JOIN),
      /DataFusion join mismatch/,
    );
  }
});

const outputIds = (rows: { id: string }[][]) =>
  rows.map((part) => part.map((row) => row.id).sort());

test("the pushdown example sends four of eight source rows without changing the WASM result", () => {
  for (const mode of ["partitioned", "collect-left"] as const) {
    const config = { ...DEFAULT_JOIN, mode, extraProbeRows: true };
    const plain = hashJoinRunFromDataFusion(runDataFusion, {
      ...config,
      dynamicFilter: "off",
    });
    const unfiltered = plain.events.at(-1)!.state;
    assert.equal(unfiltered.probed.flat().length, 8);
    assert.equal(unfiltered.outputs.flat().length, 7);
    for (const dynamicFilter of ["in-list", "hash-lookup"] as const) {
      const run = hashJoinRunFromDataFusion(runDataFusion, {
        ...config,
        dynamicFilter,
      });
      const state = run.events.at(-1)!.state;
      assert.deepEqual(run.right, plain.right);
      assert.deepEqual(outputIds(state.outputs), outputIds(unfiltered.outputs));
      assert.deepEqual(
        state.dynamicFilter.removed
          .flat()
          .map((row) => row.key)
          .sort(),
        ["D", "E", "F", "H"],
      );
      assert.deepEqual(
        state.probed
          .flat()
          .map((row) => row.key)
          .sort(),
        ["A", "A", "A", "B"],
      );
      for (const [p, rows] of run.right.entries()) {
        assert.deepEqual(state.dynamicFilter.examined[p], rows);
        assert.ok(state.dynamicFilter.removed[p].length > 0);
        assert.deepEqual(
          state.probed[p],
          rows.filter((row) => row.key === "A" || row.key === "B"),
        );
      }
    }
  }
});

test("DataFusion hash join runs match HashJoinMachine across modes, types and NULLs", () => {
  const cases: JoinConfig[] = [
    DEFAULT_JOIN,
    { ...DEFAULT_JOIN, mode: "collect-left", partitions: 2 },
    { ...DEFAULT_JOIN, mode: "collect-left", partitions: 3, type: "left" },
    ...JOIN_TYPES.map((type) => ({
      ...DEFAULT_JOIN,
      type,
      nulls: true,
      nullsEqual: false,
    })),
    ...JOIN_TYPES.map((type) => ({
      ...DEFAULT_JOIN,
      type,
      nulls: true,
      nullsEqual: true,
    })),
    {
      ...DEFAULT_JOIN,
      mode: "collect-left",
      type: "full",
      partitions: 2,
      duplicates: false,
      nulls: true,
      nullsEqual: true,
      buildDelay: 3,
      probeDelay: 2,
    },
  ];
  for (const config of cases) {
    const run = hashJoinRunFromDataFusion(runDataFusion, config);
    const model = runLesson(new HashJoinMachine(config));

    assert.equal(run.time, model.time, JSON.stringify(config));
    assert.deepEqual(run.left, model.left, JSON.stringify(config));
    assert.deepEqual(run.right, model.right, JSON.stringify(config));
    assert.deepEqual(
      outputIds(run.events.at(-1)!.state.outputs),
      outputIds(model.events.at(-1)!.state.outputs),
      JSON.stringify(config),
    );
    assert.deepEqual(
      run.events.map(({ at, kind, partition }) => ({ at, kind, partition })),
      model.events.map(({ at, kind, partition }) => ({ at, kind, partition })),
      JSON.stringify(config),
    );
  }
});
