import assert from "node:assert/strict";
import test from "node:test";
import {
  completedPolls,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";
import {
  SORT_MERGE_JOIN_TYPES,
  sortMergeJoinQuery,
} from "../../src/core/sortMergeJoinRecording.ts";
import {
  prepareSortMergeJoin,
  sortMergeJoinFrame,
  type SortMergeJoinPlan,
  type SortMergeJoinStream,
} from "../../src/core/sortMergeJoinPlan.ts";
import { runDataFusion } from "./dataFusion.ts";

const plan: SortMergeJoinPlan = {
  partitions: 2,
  type: "Inner",
  nullsEqual: false,
  left: { key: "lk", columns: ["lk", "lv"] },
  right: { key: "rk", columns: ["rk", "rv"] },
};

const leftRow = (id: string, lk: number | null, lv = id) => ({
  id,
  cells: { lk, lv },
  lineage: [`L:${id}`],
});

const rightRow = (id: string, rk: number | null, rv = id) => ({
  id,
  cells: { rk, rv },
});

const baseStream = (): SortMergeJoinStream => ({
  outputBatchSize: 3,
  left: {
    batches: [
      [
        {
          id: "L0-1",
          start: 0,
          at: 1,
          rows: [leftRow("Ln", null), leftRow("L1", 1), leftRow("L7", 7)],
        },
      ],
      [
        {
          id: "L1-1",
          start: 1,
          at: 2,
          rows: [leftRow("L2a", 2), leftRow("L2b", 2), leftRow("L4", 4)],
        },
        { id: "L1-2", start: 4, at: 5, rows: [leftRow("L5", 5)] },
      ],
    ],
    endAt: [2, 6],
  },
  right: {
    batches: [
      [
        {
          id: "R0-1",
          start: 0,
          at: 1,
          rows: [rightRow("Rn", null), rightRow("R6", 6), rightRow("R7", 7)],
        },
      ],
      [
        {
          id: "R1-1",
          start: 1,
          at: 2,
          rows: [rightRow("R2a", 2), rightRow("R2b", 2), rightRow("R3", 3)],
        },
        { id: "R1-2", start: 3, at: 4, rows: [rightRow("R4", 4)] },
      ],
    ],
    endAt: [2, 5],
  },
});

test("SortMergeJoin plan exposes schema without execution and rejects unsupported options", () => {
  const frame = sortMergeJoinFrame(prepareSortMergeJoin(plan), 10);
  assert.deepEqual(frame.plan, plan);
  assert.deepEqual(frame.columns, ["lk", "lv", "rk", "rv"]);
  assert.equal(frame.working, undefined);
  assert.equal(frame.snapshot, undefined);

  assert.deepEqual(
    prepareSortMergeJoin({ ...plan, type: "LeftSemi" }).columns,
    ["lk", "lv"],
  );
  assert.deepEqual(
    prepareSortMergeJoin({ ...plan, type: "LeftAnti" }).columns,
    ["lk", "lv"],
  );

  for (const change of [
    { partitions: 0 },
    { type: "RightSemi" },
    { nullsEqual: undefined },
    { direction: "up" },
    { nullsFirst: "yes" },
    { keyType: "int64" },
    { joinFilter: "lv <> rv" },
    { fetch: 2 },
    { spill: true },
    { left: { key: "missing", columns: ["lk"] } },
    { right: { key: "rk", columns: ["rk", "rk"] } },
    { right: { key: "lk", columns: ["lk"] } },
  ]) {
    assert.throws(() =>
      prepareSortMergeJoin({ ...plan, ...change } as SortMergeJoinPlan),
    );
  }
  assert.throws(
    () => sortMergeJoinFrame(prepareSortMergeJoin(plan), -1),
    /time/i,
  );
});

test("SortMergeJoin projection addresses physical columns including same-name keys", () => {
  const sameKey: SortMergeJoinPlan = {
    ...plan,
    left: { key: "id", columns: ["id", "name"] },
    right: { key: "id", columns: ["id", "hour"] },
    projection: [3, 0, 1],
  };
  const prepared = prepareSortMergeJoin(sameKey);
  assert.deepEqual(prepared.columns, ["hour", "id", "name"]);
  assert.deepEqual(
    prepareSortMergeJoin({ ...sameKey, type: "LeftSemi", projection: [1] })
      .columns,
    ["name"],
  );
  for (const projection of [[0, 2], [1, 1], [-1], [4], [1.5]]) {
    assert.throws(() => prepareSortMergeJoin({ ...sameKey, projection }));
  }
});

test("SortMergeJoin emits incrementally, buffers duplicate key groups, and rewinds cleanly", () => {
  const prepared = prepareSortMergeJoin(plan, baseStream());

  const t0 = sortMergeJoinFrame(prepared, 0);
  assert.equal(t0.working!.left.length, 1);
  assert.equal(t0.working!.right.length, 1);
  assert.deepEqual(t0.snapshot!.outputs, [[], []]);
  assert.equal(t0.snapshot!.done, false);

  // At t=2, P0 has ended and emitted L7xR7; P1 has emitted its first 3-row batch
  // from key 2 (2x2 = 4 pairs: 3 returned + 1 building) before L1-2 or R1-2 arrive.
  const t2 = sortMergeJoinFrame(prepared, 2);
  assert.deepEqual(t2.snapshot!.ended, [true, false]);
  assert.equal(t2.snapshot!.outputs[0].length, 1);
  assert.deepEqual(
    t2.snapshot!.outputs[0][0].rows.map((r) => [r.cells.lv, r.cells.rv]),
    [["L7", "R7"]],
  );
  assert.equal(t2.snapshot!.outputs[1].length, 1);
  assert.equal(t2.snapshot!.outputs[1][0].rows.length, 3);
  assert.equal(t2.snapshot!.building[1].length, 1);

  // At t=5, right P1 has ended (endAt=5) so Inner join on P1 finishes without waiting for L endAt=6.
  const t5 = sortMergeJoinFrame(prepared, 5);
  assert.deepEqual(t5.snapshot!.ended, [true, true]);
  assert.equal(t5.snapshot!.done, true);
  const p1Rows = t5.snapshot!.outputs[1].flatMap((b) =>
    b.rows.map((r) => [r.cells.lv, r.cells.rv]),
  );
  assert.deepEqual(p1Rows, [
    ["L2a", "R2a"],
    ["L2a", "R2b"],
    ["L2b", "R2a"],
    ["L2b", "R2b"],
    ["L4", "R4"],
  ]);

  // Rewind back to t=1 never leaks future matches.
  const t1 = sortMergeJoinFrame(prepared, 1);
  assert.deepEqual(t1.snapshot!.ended, [false, false]);
  assert.deepEqual(t1.snapshot!.outputs, [[], []]);
  assert.equal(t1.snapshot!.building[0].length, 1);
});

test("SortMergeJoin rejects unsorted streams, cross-partition key conflicts, and bad cells", () => {
  const unsortedLeft = baseStream();
  unsortedLeft.left.batches[0][0].rows = [leftRow("L7", 7), leftRow("L1", 1)];
  assert.throws(
    () => prepareSortMergeJoin(plan, unsortedLeft),
    /ordered left/i,
  );

  const unsortedRight = baseStream();
  unsortedRight.right.batches[1][0].rows = [
    rightRow("R3", 3),
    rightRow("R2a", 2),
  ];
  assert.throws(
    () => prepareSortMergeJoin(plan, unsortedRight),
    /ordered right/i,
  );

  const splitKey = baseStream();
  splitKey.left.batches[0][0].rows = [leftRow("L2-wrong", 2)];
  assert.throws(() => prepareSortMergeJoin(plan, splitKey), /same partition/i);

  const wrongType = baseStream();
  wrongType.left.batches[0][0].rows = [
    { id: "bad", cells: { lk: "two", lv: "bad" } },
  ];
  assert.throws(() => prepareSortMergeJoin(plan, wrongType), /Int32/i);

  assert.throws(
    () => prepareSortMergeJoin(plan, { ...baseStream(), outputBatchSize: 0 }),
    /Output batch size/i,
  );
});

test("all 6 join types and both NULL policies match DataFusion 56 SortMergeJoinExec multisets", () => {
  const parseCells = (
    row: Record<string, string | null>,
  ): Record<string, number | string | null> =>
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [
        k,
        (k === "lk" || k === "rk") && v !== null ? Number(v) : v,
      ]),
    );

  for (const type of SORT_MERGE_JOIN_TYPES) {
    for (const nullsEqual of [false, true]) {
      const { sql, options } = sortMergeJoinQuery({
        joinType: type,
        nullsEqual,
        partitions: 2,
      });
      const recorded = runDataFusion(sql, options);
      const smjId = nodeNamed(recorded, "SortMergeJoinExec");
      const smjNode = recorded.nodes.find((n) => n.node === smjId)!;
      assert.equal(smjNode.children.length, 2);
      const [leftId, rightId] = smjNode.children;
      const polls = completedPolls(recorded);

      const toEdge = (nodeId: number, prefix: string) => {
        const batches = Array.from(
          { length: 2 },
          () =>
            [] as {
              id: string;
              at: number;
              rows: {
                id: string;
                cells: Record<string, number | string | null>;
              }[];
            }[],
        );
        const endAt = [0, 0];
        const ended = [false, false];
        let step = 0;
        let rowSeq = 0;
        for (const poll of polls.filter((p) => p.node === nodeId)) {
          step++;
          if (poll.result === "batch") {
            batches[poll.partition].push({
              id: `${prefix}-P${poll.partition}-B${batches[poll.partition].length + 1}`,
              at: step,
              rows: (poll.rows ?? []).map((cells) => ({
                id: `${prefix}-R${++rowSeq}`,
                cells: parseCells(cells),
              })),
            });
          } else if (poll.result === "end") {
            endAt[poll.partition] = step;
            ended[poll.partition] = true;
          }
        }
        for (let p = 0; p < 2; p++) {
          if (!ended[p]) {
            endAt[p] = (batches[p].at(-1)?.at ?? 0) + 1;
          }
        }
        return { batches, endAt };
      };

      const leftEdge = toEdge(leftId, "L");
      const rightEdge = toEdge(rightId, "R");
      const semiOrAnti = type === "LeftSemi" || type === "LeftAnti";
      const rightCols = semiOrAnti ? ["rk"] : ["rk", "rv"];
      const prepared = prepareSortMergeJoin(
        {
          partitions: 2,
          type,
          nullsEqual,
          left: { key: "lk", columns: ["lk", "lv"] },
          right: { key: "rk", columns: rightCols },
        },
        { left: leftEdge, right: rightEdge, outputBatchSize: 3 },
      );

      const finalFrame = sortMergeJoinFrame(prepared, prepared.run!.duration);
      const modelRows = finalFrame
        .snapshot!.outputs.flatMap((part) =>
          part.flatMap((b) => b.rows.map((r) => JSON.stringify(r.cells))),
        )
        .sort();
      const dfRows = polls
        .filter((p) => p.node === smjId && p.result === "batch")
        .flatMap((p) =>
          (p.rows ?? []).map((r) => JSON.stringify(parseCells(r))),
        )
        .sort();

      assert.deepEqual(
        modelRows,
        dfRows,
        `Mismatch for ${type} nullsEqual=${nullsEqual}`,
      );
    }
  }
});
