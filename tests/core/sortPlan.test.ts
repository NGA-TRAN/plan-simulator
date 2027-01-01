import assert from "node:assert/strict";
import test from "node:test";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { prepareSort, sortFrame } from "../../src/core/sortPlan.ts";
import {
  prepareSortPreservingMerge,
  sortPreservingMergeFrame,
} from "../../src/core/sortPreservingMergePlan.ts";
import {
  buildSortRun,
  DEFAULT_SORT_LESSON,
} from "../../src/core/sortRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

const order = { partitions: 2, column: "score", direction: "asc" } as const;
const sort = { ...order, preservePartitioning: true };
const row = (id: string, score: number | null) => ({
  id,
  cells: { score, label: `item ${id}` },
  lineage: [`source:${id}`],
});
const stream = () => ({
  outputBatchSize: 2,
  batches: [
    [
      { id: "A", start: 1, at: 2, rows: [row("a", null), row("b", 3)] },
      { id: "B", at: 5, rows: [row("c", 1), row("d", 3)] },
    ],
    [{ id: "C", at: 3, rows: [row("e", 4), row("f", 2)] }],
  ],
  endAt: [7, 4],
});

test("plan-only orderings have no execution; reject unsupported physical options", () => {
  const s = sortFrame(prepareSort(sort), 10);
  const m = sortPreservingMergeFrame(prepareSortPreservingMerge(order), 10);
  for (const frame of [s, m]) {
    assert.equal(frame.snapshot, undefined);
    assert.equal(frame.working, undefined);
  }
  assert.deepEqual(s.plan, sort);
  assert.deepEqual(m.plan, order);
  assert.throws(
    () => prepareSort({ ...sort, preservePartitioning: false }),
    /single/i,
  );
  assert.throws(
    () => prepareSortPreservingMerge({ ...order, partitions: 1 }),
    /partition/i,
  );
  assert.throws(() => prepareSort({ ...sort, fetch: 0 }), /fetch/i);
  assert.throws(
    () => prepareSort({ ...sort, direction: "bad" as never }),
    /direction/i,
  );
  assert.throws(
    () => prepareSortPreservingMerge({ ...order, column: "" }),
    /column/i,
  );
  const ordered = { ...sort, inputOrdered: true };
  assert.equal(sortFrame(prepareSort(ordered), 2).snapshot, undefined);
  assert.throws(
    () => prepareSort({ ...sort, inputOrdered: 1 as never }),
    /inputOrdered/,
  );
  const offset = { ...order, skip: 1 };
  assert.throws(() => prepareSortPreservingMerge(offset), /skip/);
  assert.throws(() => sortFrame(prepareSort(sort), NaN), /time/i);
  assert.throws(
    () => sortPreservingMergeFrame(prepareSortPreservingMerge(order), -1),
    /time/i,
  );
});

test("sort holds rows until local EOF; no global barrier or implicit merge", () => {
  const input = stream();
  const prepared = prepareSort(sort, input);
  input.batches[0][0].rows[0].cells.score = -1;
  const at = (time: number) => sortFrame(prepared, time);
  assert.deepEqual(
    at(1).working!.map((w) => w.batch.id),
    ["A"],
  );
  assert.deepEqual(at(1).snapshot!.buffered, [[], []]);
  const middle = at(4).snapshot!;
  assert.deepEqual(middle.buffered, [[row("a", null), row("b", 3)], []]);
  assert.deepEqual(middle.ended, [false, true]);
  assert.deepEqual(middle.outputs[0], []);
  assert.deepEqual(middle.outputs[1][0].rows, [row("f", 2), row("e", 4)]);
  const final = at(7).snapshot!;
  assert.equal(final.done, true);
  assert.deepEqual(final.buffered, [[], []]);
  assert.deepEqual(
    final.outputs[0].map((b) => b.rows.map((r) => r.cells.score)),
    [
      [1, 3],
      [3, null],
    ],
  );
  assert.deepEqual(at(4).snapshot, middle);
});

test("TopK uses the supplied batch order to share a strict cutoff, not partition index", () => {
  const input = stream();
  input.batches[0][0].at = 4;
  const prepared = prepareSort({ ...sort, fetch: 2 }, input);
  assert.deepEqual(sortFrame(prepared, 4).snapshot!.buffered[0], [row("b", 3)]);
  assert.deepEqual(sortFrame(prepared, 7).snapshot!.outputs[0][0].rows, [
    row("c", 1),
    row("b", 3),
  ]);
  input.batches[0][0].at = 3;
  assert.throws(() => prepareSort({ ...sort, fetch: 2 }, input), /order/i);
  const descending = prepareSort(
    { ...sort, direction: "desc", fetch: 1 },
    stream(),
  );
  assert.deepEqual(sortFrame(descending, 7).snapshot!.outputs[1], []);
});

const orderedStream = () => ({
  outputBatchSize: 3,
  batches: [
    [
      { id: "a", at: 1, rows: [row("a", 1)] },
      { id: "empty", at: 3, rows: [] },
      { id: "c", start: 4, at: 5, rows: [row("c", 3)] },
    ],
    [{ id: "b", at: 2, rows: [row("b", 2), row("d", 3), row("e", null)] }],
    [],
  ],
  endAt: [6, 8, 2],
});
const merge = { ...order, partitions: 3 };

test("ordered SortExec preserves input boundaries, validates order and stops at local fetch", () => {
  const plan = { ...sort, partitions: 3, inputOrdered: true };
  const input = orderedStream();
  const full = prepareSort(plan, input);
  const early = sortFrame(full, 3).snapshot!;
  assert.deepEqual(early.outputs[0], input.batches[0].slice(0, 2));
  assert.deepEqual(early.buffered, [[], [], []]);
  assert.deepEqual(early.ended, [false, false, true]);
  const limited = prepareSort({ ...plan, fetch: 1 }, input);
  assert.deepEqual(sortFrame(limited, 4).working, []);
  const final = sortFrame(limited, 2).snapshot!;
  assert.equal(final.done, true);
  assert.deepEqual(final.outputs[1], [{ id: "b", at: 2, rows: [row("b", 2)] }]);
  assert.deepEqual(sortFrame(limited, 0).snapshot!.outputs, [[], [], []]);
  input.batches[0][2].rows[0].cells.score = 0;
  assert.throws(() => prepareSort(plan, input), /ordered.*P0/);
});

test("merge waits for all heads or EOF and again at refill; pending never flushes a short batch", () => {
  const prepared = prepareSortPreservingMerge(merge, orderedStream());
  const at = (time: number) => sortPreservingMergeFrame(prepared, time);
  assert.deepEqual(at(1).snapshot!.building, []);
  const waiting = at(4);
  assert.deepEqual(
    waiting.working!.map((w) => w.batch.id),
    ["c"],
  );
  assert.deepEqual(waiting.snapshot!.building, [row("a", 1)]);
  assert.deepEqual(waiting.snapshot!.heads, [
    undefined,
    row("b", 2),
    undefined,
  ]);
  assert.deepEqual(waiting.snapshot!.inputEnded, [false, false, true]);
  assert.deepEqual(waiting.snapshot!.ended, [false]);
  assert.deepEqual(waiting.snapshot!.outputs, [[]]);
  assert.equal(at(5).snapshot!.outputs[0][0].at, 5);
  assert.deepEqual(
    at(7).snapshot!.building.map((r) => r.cells.score),
    [3, null],
  );
  const final = at(8).snapshot!;
  assert.ok(final.done);
  assert.deepEqual(
    final.outputs[0].map((b) => b.rows.length),
    [3, 2],
  );
  assert.deepEqual(
    final.outputs[0].flatMap((b) => b.rows.map((r) => r.id)).sort(),
    ["a", "b", "c", "d", "e"],
  );
  assert.deepEqual(at(4), waiting);
});

test("merge stops on fetch even inside a tied group; no future previews or invented EOF", () => {
  const prepared = prepareSortPreservingMerge(
    { ...merge, fetch: 3 },
    { ...orderedStream(), outputBatchSize: 2 },
  );
  assert.equal(prepared.run!.duration, 5);
  const final = sortPreservingMergeFrame(prepared, 50).snapshot!;
  assert.ok(final.done);
  assert.deepEqual(final.inputEnded, [false, false, true]);
  assert.deepEqual(final.ended, [true]);
  assert.deepEqual(
    final.outputs[0].map((b) => b.rows.map((r) => r.cells.score)),
    [[1, 2], [3]],
  );
  const early = prepareSortPreservingMerge(
    { ...merge, fetch: 1 },
    orderedStream(),
  );
  assert.deepEqual(sortPreservingMergeFrame(early, 4).working, []);
});

test("merge balances equal heads per key, resetting when a new group straddles a refill", () => {
  const prepared = prepareSortPreservingMerge(order, {
    batches: [
      [
        { id: "one", at: 0, rows: [row("a", 1)] },
        { id: "two", at: 1, rows: [row("b", 2), row("c", 2)] },
      ],
      [{ id: "other", at: 0, rows: [row("d", 2), row("e", 2)] }],
    ],
    endAt: [2, 2],
    outputBatchSize: 2,
  });
  // The model's deterministic tie policy, not a SQL identity guarantee.
  assert.deepEqual(
    prepared.run!.picks.map((p) => p.partition),
    [0, 0, 1, 0, 1],
  );
});

test("explicitly empty streams require EOF but no synthetic batch", () => {
  const input = { batches: [[], []], endAt: [1, 2], outputBatchSize: 4 };
  const sorted = sortFrame(prepareSort(sort, input), 2).snapshot!;
  assert.deepEqual(sorted.outputs, [[], []]);
  const prepared = prepareSortPreservingMerge(merge, {
    ...input,
    batches: [[], [], []],
    endAt: [0, 1, 2],
  });
  assert.equal(sortPreservingMergeFrame(prepared, 1).snapshot!.done, false);
  const final = sortPreservingMergeFrame(prepared, 2).snapshot!;
  assert.ok(final.done);
  assert.deepEqual(final.outputs, [[]]);
});

test("reject bad input, including unordered merge keys across empty batches", () => {
  const input = orderedStream();
  input.batches[0][2].rows[0].cells.score = 0;
  assert.throws(() => prepareSortPreservingMerge(merge, input), /order/i);
  assert.throws(
    () => prepareSort(sort, { ...stream(), outputBatchSize: 0 }),
    /batch/i,
  );
  const bad = stream();
  bad.batches[0][0].rows[0].cells.score = 2 ** 31;
  assert.throws(() => prepareSort(sort, bad), /score/);
  Reflect.deleteProperty(bad.batches[0][0].rows[0].cells, "score");
  assert.throws(() => prepareSort(sort, bad), /score/);
  assert.throws(
    () => prepareSort(sort, { ...stream(), endAt: [3, 4] }),
    /end/i,
  );
});

test("TopK matches DF56 local batch keys using the recorded input order", () => {
  for (const direction of ["asc", "desc"] as const) {
    for (const partitions of [1, 2, 3, 4]) {
      const config = {
        ...DEFAULT_SORT_LESSON,
        direction,
        partitions,
        fetch: 3,
      };
      const { lanes } = buildSortRun(runDataFusion, config);
      const prepared = prepareSort(
        {
          ...sort,
          direction,
          partitions,
          fetch: config.fetch,
          preservePartitioning: partitions > 1,
        },
        {
          outputBatchSize: config.rowsPerBatch,
          batches: lanes.map((lane) =>
            lane.input.map(({ id, at, rows }) => ({
              id,
              at,
              rows: rows.map(({ v, k }) =>
                row(v!, k === null ? null : Number(k)),
              ),
            })),
          ),
          endAt: lanes.map((lane) => lane.sortAt),
        },
      );
      const snapshot = sortFrame(prepared, prepared.run!.duration).snapshot!;
      assert.deepEqual(
        snapshot.outputs.map((part) =>
          part.map((b) => b.rows.map((r) => r.cells.score)),
        ),
        lanes.map((lane) =>
          lane.output.map((b) =>
            b.rows.map((r) => (r.k === null ? null : Number(r.k))),
          ),
        ),
      );
    }
  }
});

test("scheduled sort → merge matches DF56 batch keys and complete tie groups", () => {
  for (const direction of ["asc", "desc"] as const) {
    for (const nullsFirst of [true, false]) {
      for (const fetch of [null, 4]) {
        const input = stream();
        const plan = { ...order, direction, nullsFirst, fetch };
        const recorded = runDataFusion(
          `SELECT score, label FROM t ORDER BY score ${direction} NULLS ${nullsFirst ? "FIRST" : "LAST"}${fetch ? ` LIMIT ${fetch}` : ""}`,
          {
            targetPartitions: 2,
            batchSize: 2,
            tables: {
              t: {
                columns: [
                  { name: "score", type: "int32" },
                  { name: "label", type: "utf8" },
                ],
                partitions: input.batches.map((part) =>
                  part.map((b) => b.rows.map((r) => r.cells)),
                ),
              },
            },
          },
        );
        assert.equal(recorded.engineVersion, "56.0.0");
        assert.equal(recorded.nodes[2].name, "SortPreservingMergeExec");
        assert.equal(recorded.nodes[1].sort?.fetch, fetch);
        const expected = completedPolls(recorded)
          .filter((p) => p.node === 2 && p.result === "batch")
          .map((p) => p.rows!);
        const sorted = sortFrame(
          prepareSort({ ...plan, preservePartitioning: true }, input),
          7,
        ).snapshot!;
        const prepared = prepareSortPreservingMerge(plan, {
          ...input,
          batches: sorted.outputs,
        });
        const actual = sortPreservingMergeFrame(prepared, 7).snapshot!
          .outputs[0];
        assert.deepEqual(
          actual.map((b) => b.rows.map((r) => r.cells.score)),
          expected.map((batch) =>
            batch.map((r) => (r.score === null ? null : Number(r.score))),
          ),
        );
        // Only ASC NULLS FIRST LIMIT 4 cuts the two 3s.
        const cut = fetch && direction === "asc" && nullsFirst;
        assert.deepEqual(
          actual
            .flatMap((b) =>
              b.rows
                .filter((r) => !cut || r.cells.score !== 3)
                .map((r) => r.cells.label),
            )
            .sort(),
          expected
            .flat()
            .filter((r) => !cut || r.score !== "3")
            .map((r) => r.label)
            .sort(),
        );
      }
    }
  }
});
