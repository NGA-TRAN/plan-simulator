import assert from "node:assert/strict";
import test from "node:test";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import {
  memoryScan,
  memoryScanExamples,
  scanLesson,
} from "../../src/core/memoryScan.ts";
import {
  prepareMemoryScan,
  scanFrame,
} from "../../src/core/memoryScanFrame.ts";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

test("a host can supply ordered assignments and drive an uneven scan without a lesson clock", () => {
  const partitionSizes = [28, 14, 14, 10] as const;
  const ordering = {
    scope: "partition",
    ascending: ["station_id", "start_hour"],
  } as const;
  const batches = partitionSizes.map((count, p) =>
    Array.from({ length: count }, (_, i) => ({
      id: `lane-${p}-batch-${i}`,
      rows: i === count - 1 ? [109, 184, 183, 36][p] : 256,
      ...(p === 3
        ? { lineage: { partition: 7, batchId: `original-${i}` } }
        : {}),
    })),
  );
  const scan = prepareMemoryScan({
    partitions: 4,
    partitionSizes,
    ordering,
    batches,
  });
  assert.deepEqual(scan.ordering, ordering);
  assert.deepEqual(scan.batches, batches);
  assert.equal(
    scan.batches.flat().reduce((n, b) => n + b.rows!, 0),
    16384,
  );
  const schedule = partitionSizes.map((_, p) => ({
    readAt: p === 3 ? [2] : [],
    returns: p === 3 ? [{ at: 5, input: 0, id: "delayed", rows: 256 }] : [],
  }));
  const early = scanFrame(scan, schedule, 3);
  assert.equal(early.lanes[3].read, 1);
  assert.equal(early.lanes[3].outputs.length, 0);
  assert.equal(early.lanes[0].read, 0);
  assert.equal(early.lanes[0].ended, false);
  const later = scanFrame(scan, schedule, 5);
  assert.equal(later.lanes[3].outputs[0].id, "delayed");
  assert.equal(later.lanes[3].outputs[0].lineage?.batchId, "original-0");
  assert.equal(scanFrame(scan, schedule, 0).lanes[3].read, 0);
  assert.throws(
    () => scanFrame(scan, [{ readAt: [], returns: [] }], 0),
    /partition/i,
  );
});

test("external counts can be zero or unknown; contradictory assignment data is rejected", () => {
  const plan = {
    partitions: 1,
    partitionSizes: [2],
    batches: [[{ id: "zero", rows: 0 }, { id: "unknown" }]],
  };
  const run = memoryScan(plan);
  assert.equal(lessonSnapshot(run, 1).rows, 0);
  assert.equal(run.state.rows, undefined);
  assert.throws(
    () => prepareMemoryScan({ ...plan, batches: [[{ id: "a" }, { id: "a" }]] }),
    /duplicate/i,
  );
  assert.throws(
    () =>
      prepareMemoryScan({
        ...plan,
        batches: [[{ id: "a", rows: -1 }, { id: "b" }]],
      }),
    /rows/i,
  );
  const scan = prepareMemoryScan(plan);
  const returns = [{ at: 1, id: "bad", input: 0, rows: 1 }];
  assert.throws(() => scanFrame(scan, [{ readAt: [2], returns }], 0), /read/i);
  assert.throws(
    () => scanFrame(scan, [{ readAt: [1], returns }], 1),
    /more rows/i,
  );
  assert.equal(
    scanFrame(scan, [{ readAt: [], returns: [] }], 20).lanes[0].ended,
    false,
  );
});

test("the plan fixes assignments, not row counts, original lanes or polling times", () => {
  const run = memoryScan({ partitions: 4, partitionSizes: [3, 0, 2, 1] });
  assert.deepEqual(
    run.scan.batches.map((lane) => lane.length),
    [3, 0, 2, 1],
  );
  assert.equal(run.scan.batches[0][0].lineage, undefined);
  assert.equal(run.scan.batches[0][0].rows, undefined);
  assert.equal(run.initial.returned, 0);
  assert.equal(lessonSnapshot(run, 1).lanes[1].ended, true);
  assert.equal(lessonSnapshot(run, 1).returned, 3);
  assert.equal(run.state.returned, 6);
  assert.equal(run.state.rows, undefined);
  assert.ok(run.state.lanes.every((lane) => lane.ended));
  assert.equal(lessonSnapshot(run, 0).returned, 0);
});

test("known input history explains the plan without adding an exchange", () => {
  const run = memoryScan(memoryScanExamples.four);
  assert.deepEqual(
    run.scan.batches.map((lane) => lane[0].lineage?.partition),
    [0, 0, 1, 1],
  );
  assert.deepEqual(
    run.scan.batches.flat().map((b) => b.id),
    Array.from({ length: 16 }, (_, i) => `B${i + 1}`),
  );
  assert.equal(run.state.rows, 16384);
  assert.equal(run.state.returned, 16);
  assert.equal(lessonSnapshot(run, 1).returned, 4);
  const split = memoryScan(memoryScanExamples.split);
  assert.deepEqual(split.scan, run.scan);
  assert.equal(split.state.returned, 32);
  assert.equal(split.state.rows, 16384);
  assert.equal(lessonSnapshot(split, 1).rows, 2048);
  assert.equal(lessonSnapshot(split, 2).lanes[0].read, 1);
});

test("reject conflicting or invalid plans rather than silently balancing lanes", () => {
  assert.throws(
    () => memoryScan({ partitions: 2, partitionSizes: [4] }),
    /partition/i,
  );
  assert.throws(
    () => memoryScan({ partitions: 1, partitionSizes: [-1] }),
    /batch/i,
  );
  assert.throws(
    () =>
      memoryScan({ ...memoryScanExamples.four, partitionSizes: [5, 3, 4, 4] }),
    /assignments/i,
  );
});

test("plan-only scenarios preserve assignments without assuming input history or splits", () => {
  for (const example of ["four", "three", "split"] as const) {
    const run = scanLesson({ example, information: "plan", filter: false });
    assert.deepEqual(
      run.scan.batches.map((group) => group.length),
      memoryScanExamples[example].partitionSizes,
    );
    assert.ok(
      run.scan.batches.flat().every((b) => b.rows === undefined && !b.lineage),
    );
    assert.equal(run.state.rows, undefined);
    assert.equal(run.state.readRows, undefined);
    assert.equal(run.state.returned, 16);
    assert.equal(lessonSnapshot(run, 1).returned, run.scan.batches.length);
  }
});

test("both memory modes default to 30%, but plan-only filtering models fill, not rows", () => {
  const data = scanLesson({
    example: "four",
    information: "data",
    filter: true,
  });
  assert.equal(data.state.filter?.keepPercent, 30);
  assert.equal(data.state.filter?.rows, 4912);
  for (const example of ["four", "three", "split"] as const) {
    const run = scanLesson({ example, information: "plan", filter: true });
    const filter = run.state.filter!;
    assert.equal(filter.unit, "percent");
    assert.equal(filter.keepPercent, 30);
    assert.equal(filter.rows, undefined);
    assert.equal(run.state.rows, undefined);
    assert.equal(run.state.returned, 16);
    assert.equal(
      lessonSnapshot(run, 1).filter!.partitions[0].inFlight?.id,
      "P0·1",
    );
    assert.equal(lessonSnapshot(run, 1.7).filter!.partitions[0].held, 30);
    assert.equal(lessonSnapshot(run, 4.7).filter!.partitions[0].held, 20);
    for (const [p, part] of filter.partitions.entries()) {
      assert.equal(part.inFlight, undefined);
      assert.equal(part.held, 0);
      assert.deepEqual(part.pending, []);
      assert.ok(part.batches.every((b) => b.rows === undefined));
      assert.deepEqual(
        part.batches.map((b) => b.fillPercent),
        [100, memoryScanExamples[example].partitionSizes[p] * 30 - 100],
      );
    }
  }
});

test("changing assumed selectivity does not rewrite the plan or supply measured counts", () => {
  const run = (keepPercent: number) =>
    scanLesson({
      example: "four",
      information: "plan",
      filter: true,
      keepPercent,
    });
  const empty = run(0).state.filter!;
  assert.equal(empty.returned, 0);
  assert.equal(empty.rows, undefined);
  for (const percent of [1, 50, 75, 100]) {
    const filter = run(percent).state.filter!;
    assert.equal(filter.predicate, empty.predicate);
    assert.equal(filter.rows, undefined);
    const outputs = filter.partitions[0].batches;
    assert.equal(outputs.length, percent === 1 ? 1 : percent === 50 ? 2 : 4);
    assert.equal(
      outputs.reduce((total, b) => total + b.fillPercent!, 0),
      4 * percent,
    );
  }
  for (const invalid of [-1, 0.5, 101, NaN])
    assert.throws(() => run(invalid), /Rows kept/);
});

test("the planning step returns nothing; FilterExec holds matches until a full batch or EOF", () => {
  const split = scanLesson({
    example: "split",
    information: "data",
    filter: true,
  });
  assert.equal(lessonSnapshot(split, 2).readRows, 4096);
  assert.equal(lessonSnapshot(split, 2).rows, 2048);
  assert.equal(lessonSnapshot(split, 3).readRows, 4096);
  const run = scanLesson({
    example: "three",
    information: "data",
    filter: true,
    keepPercent: 50,
  });
  assert.equal(lessonSnapshot(run, 1).returned, 0);
  assert.equal(lessonSnapshot(run, 2).rows, 3072);
  assert.equal(lessonSnapshot(run, 2).filter?.rows, 0);
  const first = lessonSnapshot(run, 2).filter!.partitions[1];
  assert.equal(first.inFlight?.id, "B7");
  assert.equal(first.held, 0);
  const consumed = lessonSnapshot(run, first.inFlight!.consumeAt).filter!
    .partitions[1];
  assert.equal(consumed.inFlight, undefined);
  assert.equal(consumed.held, 512);
  assert.equal(lessonSnapshot(run, 3).filter?.rows, 0);
  assert.equal(lessonSnapshot(run, 3.7).filter?.rows, 3072);
  assert.equal(lessonSnapshot(run, 6.7).filter?.partitions[1].held, 512);
  assert.equal(lessonSnapshot(run, 7).filter?.partitions[1].held, 0);
  assert.equal(run.state.rows, 16384);
  assert.equal(run.state.filter?.rows, 8192);
  assert.equal(run.state.filter?.returned, 9);
  assert.equal(lessonSnapshot(run, 0).filter?.rows, 0);
});

test("FilterExec splits a contribution across outputs and never emits empty batches", () => {
  const run = (keepPercent: number) =>
    scanLesson({
      example: "four",
      information: "data",
      filter: true,
      keepPercent,
    });
  const thirty = run(30);
  const part = lessonSnapshot(thirty, 5.7).filter!.partitions[0];
  assert.equal(part.held, 204);
  assert.deepEqual(part.pending, ["B4"]);
  assert.deepEqual(thirty.state.filter!.partitions[0].batches, [
    { at: 5.7, rows: 1024, from: ["B1", "B2", "B3", "B4"] },
    { at: 6, rows: 204, from: ["B4"] },
  ]);
  assert.equal(run(0).state.filter!.returned, 0);
  assert.equal(run(100).state.filter!.rows, 16384);
  for (const invalid of [-1, 0.5, 101, NaN])
    assert.throws(() => run(invalid), /Rows kept/);
});

const partitions = Array.from({ length: 2 }, (_, p) =>
  Array.from({ length: 8 }, (_, b) =>
    Array.from({ length: 1024 }, (_, i) => ({
      ride_id: 8192 * p + 1024 * b + i,
    })),
  ),
);
function fixture(
  plan: (typeof memoryScanExamples)[keyof typeof memoryScanExamples],
) {
  return {
    targetPartitions: plan.targetPartitions,
    batchSize: plan.batchSize,
    tables: {
      rides: {
        columns: [{ name: "ride_id", type: "int32" as const, nullable: false }],
        partitions,
      },
    },
  };
}

test("DF56 matches custom retention, including coalescing and large filtered batches", () => {
  for (const example of ["four", "three", "split"] as const) {
    const plan = memoryScanExamples[example];
    for (const keepPercent of [0, 1, 30, 49, 51, 75, 100]) {
      const threshold = Math.floor((plan.batchSize * keepPercent) / 100);
      const recorded = runDataFusion(
        `SELECT ride_id FROM rides WHERE ride_id % ${plan.batchSize} < ${threshold}`,
        fixture(plan),
      );
      const run = scanLesson({
        example,
        information: "data",
        filter: true,
        keepPercent,
      });
      const filter = run.state.filter!;
      assert.equal(
        recorded.plan.trim().split("\n")[0],
        `FilterExec: ${filter.predicate}`,
      );
      assert.equal(filter.rows, (threshold * 16384) / plan.batchSize);
      const polls = completedPolls(recorded).filter(
        (e) => e.result === "batch" && e.node === recorded.nodes[1].node,
      );
      for (const [p, part] of filter.partitions.entries()) {
        const native = polls.filter((e) => e.partition === p);
        assert.deepEqual(
          part.batches.map((b) => b.rows),
          native.map((e) => e.rows!.length),
        );
        assert.deepEqual(
          part.batches.map((b) => b.from),
          native.map((e) => [
            ...new Set(
              e.rows!.map((row) => {
                const n = Number(row.ride_id);
                const id = `B${Math.floor(n / 1024) + 1}`;
                return example === "split"
                  ? `${id}.${Math.floor((n % 1024) / 512) + 1}`
                  : id;
              }),
            ),
          ]),
        );
        assert.equal(part.held, 0);
        assert.deepEqual(part.pending, []);
      }
    }
  }
});

test("DF56 memory fixtures match the plan, batch lineage, split boundaries and every ride ID", () => {
  for (const key of ["four", "three", "split"] as const) {
    const plan = memoryScanExamples[key];
    const options = fixture(plan);
    const recording = runDataFusion("SELECT ride_id FROM rides", options);
    const filtered = runDataFusion(
      "SELECT ride_id FROM rides WHERE ride_id % 2 = 0",
      options,
    );
    assert.deepEqual(
      filtered.nodes.map((n) => n.name),
      ["DataSourceExec", "FilterExec"],
    );
    assert.equal(
      filtered.plan.trim(),
      `FilterExec: CAST(ride_id@0 AS Int64) % 2 = 0\n  ${recording.plan.trim()}`,
    );
    const model = scanLesson({
      example: key,
      information: "data",
      filter: true,
      keepPercent: 50,
    });
    const filterPolls = completedPolls(filtered).filter(
      (e) => e.result === "batch" && e.node === filtered.nodes[1].node,
    );
    for (const [p, part] of model.state.filter!.partitions.entries()) {
      assert.equal(part.inFlight, undefined);
      assert.equal(part.held, 0);
      assert.deepEqual(part.pending, []);
      assert.deepEqual(
        part.batches.flatMap((b) => b.from),
        model.scheduleByLane[p].returns.map((b) => b.id),
      );
      const out = filterPolls.filter((e) => e.partition === p);
      assert.deepEqual(
        part.batches.map((b) => b.rows),
        out.map((e) => e.rows!.length),
      );
      const scanBatches = completedPolls(filtered).filter(
        (e) =>
          e.result === "batch" &&
          e.node === filtered.nodes[0].node &&
          e.partition === p,
      );
      const byId = new Map(
        model.scheduleByLane[p].returns.map((batch, index) => [
          batch.id,
          scanBatches[index].rows!,
        ]),
      );
      part.batches.forEach((batch, index) => {
        const matches = batch.from
          .flatMap((id) => byId.get(id)!)
          .filter((row) => Number(row.ride_id) % 2 === 0);
        assert.deepEqual(out[index].rows, matches);
      });
    }
    assert.deepEqual(
      filterPolls
        .flatMap((e) => e.rows!.map((row) => Number(row.ride_id)))
        .sort((a, b) => a - b),
      Array.from({ length: 8192 }, (_, i) => i * 2),
    );
    assert.equal(recording.engineVersion, "56.0.0");
    assert.equal(
      recording.plan.trim(),
      `DataSourceExec: partitions=${plan.partitions}, partition_sizes=[${plan.partitionSizes.join(", ")}]`,
    );
    const run = memoryScan(plan);
    const polls = completedPolls(recording);
    const all: number[] = [];
    scanFrame(run.scan, run.scheduleByLane, run.time).lanes.forEach(
      ({ outputs: expected }, p) => {
        const lane = polls.filter((e) => e.partition === p);
        assert.equal(lane.at(-1)?.result, "end");
        const batches = lane.filter((e) => e.result === "batch");
        assert.equal(batches.length, expected.length);
        batches.forEach(({ rows }, i) => {
          assert.equal(rows?.length, expected[i].rows);
          for (const row of rows!) {
            const id = Number(row.ride_id);
            assert.equal(`B${Math.floor(id / 1024) + 1}`, expected[i].ids[0]);
            all.push(id);
          }
        });
      },
    );
    assert.deepEqual(
      all.sort((a, b) => a - b),
      Array.from({ length: 16384 }, (_, i) => i),
    );
  }
});
