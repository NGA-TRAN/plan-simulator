import assert from "node:assert/strict";
import test from "node:test";
import {
  interleaveFrame,
  prepareInterleave,
} from "../../src/core/interleavePlan.ts";
import { buildInterleaveRun } from "../../src/core/interleaveRecording.ts";
import type { PlanStream } from "../../src/core/planStream.ts";
import { runDataFusion } from "./dataFusion.ts";

const plan = { inputs: 3, partitions: 2 };
const row = (id: string, k: number) => ({
  id,
  cells: { k, total: k * 10, note: null },
  lineage: [`src:${id}`],
});

const streams = (): {
  inputs: PlanStream[];
  order: (string[] | undefined)[];
} => ({
  inputs: [
    {
      batches: [
        [
          { id: "a0-1", start: 1, at: 2, rows: [row("r1", 1), row("r2", 3)] },
          { id: "a0-2", at: 4, rows: [row("r3", 5)] },
        ],
        [{ id: "a1-1", at: 2, rows: [row("r4", 2)] }],
      ],
      endAt: [5, 3],
    },
    {
      batches: [
        [{ id: "b0-1", at: 2, rows: [row("r5", 1)] }],
        [
          { id: "b1-1", start: 1, at: 3, rows: [row("r6", 2), row("r7", 4)] },
          { id: "b1-2", at: 5, rows: [] },
        ],
      ],
      endAt: [3, 6],
    },
    {
      batches: [[], [{ id: "c1-1", at: 4, rows: [row("r8", 6)] }]],
      endAt: [1, 5],
    },
  ],
  order: [["b0-1", "a0-1", "a0-2"], undefined],
});

test("interleave plan-only has no execution; invalid configs and orders are rejected", () => {
  const frame = interleaveFrame(prepareInterleave(plan), 0);
  assert.deepEqual(frame.plan, plan);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);

  assert.throws(() => prepareInterleave({ ...plan, inputs: 0 }), /input/i);
  assert.throws(
    () => prepareInterleave({ ...plan, partitions: 0 }),
    /partition/i,
  );
  assert.throws(
    () => prepareInterleave(plan, { inputs: streams().inputs.slice(0, 2) }),
    /input/i,
  );
  assert.throws(
    () => prepareInterleave(plan, { inputs: streams().inputs }),
    /order/i,
  );

  for (const p0Order of [
    ["a0-1"],
    ["b0-1", "b0-1", "a0-1"],
    ["b0-1", "a0-2", "a0-1"],
    ["a0-1", "a0-2", "b0-1"],
    ["b0-1", "a0-1", "missing"],
  ]) {
    assert.throws(
      () =>
        prepareInterleave(plan, {
          inputs: streams().inputs,
          order: [p0Order, undefined],
        }),
      /order/i,
    );
  }

  // Duplicate batch ID or row ID across branches must fail.
  const dupBatch = streams();
  dupBatch.inputs[1].batches[0][0].id = "a0-1";
  assert.throws(() => prepareInterleave(plan, dupBatch), /duplicate.*batch/i);

  const dupRow = streams();
  dupRow.inputs[1].batches[0][0].rows = [row("r1", 1)];
  assert.throws(() => prepareInterleave(plan, dupRow), /duplicate.*row/i);

  assert.throws(() => interleaveFrame(prepareInterleave(plan), -1), /time/i);
});

test("host orders simultaneous batches per partition; partitions end independently", () => {
  const input = streams();
  const prepared = prepareInterleave(plan, input);
  // Mutating caller input after prepare must not affect snapshots.
  input.inputs[0].batches[0][0].rows[0].cells.k = 999;

  const at = (time: number) => interleaveFrame(prepared, time);

  // At t=1: a0-1 (branch 0, P0) and b1-1 (branch 1, P1) are working; branch 2 P0 has ended empty.
  const t1 = at(1);
  assert.deepEqual(
    t1.working!.map((w) => [w.input, w.partition, w.batch.id]),
    [
      [0, 0, "a0-1"],
      [1, 1, "b1-1"],
    ],
  );
  assert.deepEqual(t1.snapshot!.outputs, [[], []]);
  assert.deepEqual(t1.snapshot!.inputEnded, [
    [false, false],
    [false, false],
    [true, false],
  ]);
  assert.deepEqual(t1.snapshot!.ended, [false, false]);
  assert.equal(t1.snapshot!.done, false);

  // At t=2: P0 delivers b0-1 then a0-1 per explicit order; P1 delivers a1-1.
  const t2 = at(2).snapshot!;
  assert.deepEqual(
    t2.outputs[0].map((b) => [b.input, b.id]),
    [
      [1, "b0-1"],
      [0, "a0-1"],
    ],
  );
  assert.deepEqual(t2.outputs[0][1].rows, [row("r1", 1), row("r2", 3)]);
  assert.deepEqual(
    t2.outputs[1].map((b) => [b.input, b.id]),
    [[0, "a1-1"]],
  );

  // At t=5: P0 has ended (max endAt = 5), P1 still open (branch 1 endAt = 6) with empty batch b1-2 forwarded.
  const t5 = at(5).snapshot!;
  assert.deepEqual(t5.ended, [true, false]);
  assert.equal(t5.done, false);
  assert.deepEqual(
    t5.outputs[1].map((b) => [b.input, b.id, b.rows.length]),
    [
      [0, "a1-1", 1],
      [1, "b1-1", 2],
      [2, "c1-1", 1],
      [1, "b1-2", 0],
    ],
  );

  // At t=6: both partitions ended, run is done. Rewind to t=2 matches earlier snapshot.
  const t6 = at(6).snapshot!;
  assert.deepEqual(t6.ended, [true, true]);
  assert.equal(t6.done, true);
  assert.deepEqual(at(2).snapshot, t2);
});

test("shared playback matches recorded DataFusion 56 InterleaveExec outputs per partition", () => {
  const config = { mode: "interleave", partitions: 3, inputs: 3 } as const;
  const run = buildInterleaveRun(runDataFusion, config);

  const inputs: PlanStream[] = Array.from(
    { length: config.inputs },
    (_, b) => ({
      batches: Array.from({ length: config.partitions }, (_, p) =>
        run.inputs[p]
          .filter((batch) => batch.branch === b)
          .map((batch) => ({
            id: `b${b}-p${p}-${batch.number}`,
            at: batch.at,
            rows: batch.rows.map((r, i) => ({
              id: batch.ids[i],
              cells: { k: r.k, total: r.total },
            })),
          })),
      ),
      endAt: Array.from({ length: config.partitions }, () => run.time),
    }),
  );

  const order = Array.from({ length: config.partitions }, (_, p) =>
    run.outputs[p].map((o) => `b${o.branch}-p${p}-${o.number}`),
  );

  const prepared = prepareInterleave(
    { inputs: config.inputs, partitions: config.partitions },
    { inputs, order },
  );
  const final = interleaveFrame(prepared, prepared.run!.duration).snapshot!;
  assert.equal(final.done, true);
  assert.deepEqual(final.ended, [true, true, true]);
  for (let p = 0; p < config.partitions; p++) {
    const expected = run.outputs[p].flatMap((o) =>
      o.rows.map((r) => `${r.k}:${r.total}`),
    );
    const actual = final.outputs[p].flatMap((o) =>
      o.rows.map((r) => `${r.cells.k}:${r.cells.total}`),
    );
    assert.deepEqual(actual, expected);
  }
});
