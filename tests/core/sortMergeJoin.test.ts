import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSortMergeJoinRun,
  DEFAULT_SORT_MERGE_JOIN,
  SORT_MERGE_JOIN_TYPES,
  sortMergeJoinQuery,
  type SortMergeJoinConfig,
  type SortMergeJoinOutputRow,
} from "../../src/core/sortMergeJoinRecording.ts";
import { lessonSnapshot } from "../../src/core/lessonTrace.ts";
import { runDataFusion } from "./dataFusion.ts";

function oracleJoin(
  left: { k: number | null; v: string | null }[],
  right: { k: number | null; v: string | null }[],
  joinType: SortMergeJoinConfig["joinType"],
  nullsEqual: boolean,
): SortMergeJoinOutputRow[] {
  const eq = (a: number | null, b: number | null) =>
    a === null || b === null ? nullsEqual && a === b : a === b;
  const out: SortMergeJoinOutputRow[] = [];
  if (joinType === "LeftSemi") {
    for (const l of left) {
      if (right.some((r) => eq(l.k, r.k)))
        out.push({ lk: l.k, lv: l.v, rk: null, rv: null });
    }
    return out;
  }
  if (joinType === "LeftAnti") {
    for (const l of left) {
      if (!right.some((r) => eq(l.k, r.k)))
        out.push({ lk: l.k, lv: l.v, rk: null, rv: null });
    }
    return out;
  }
  const matchedRight = new Set<number>();
  for (const l of left) {
    let matched = false;
    right.forEach((r, ri) => {
      if (eq(l.k, r.k)) {
        matched = true;
        matchedRight.add(ri);
        out.push({ lk: l.k, lv: l.v, rk: r.k, rv: r.v });
      }
    });
    if (!matched && (joinType === "Left" || joinType === "Full"))
      out.push({ lk: l.k, lv: l.v, rk: null, rv: null });
  }
  if (joinType === "Right" || joinType === "Full") {
    right.forEach((r, ri) => {
      if (!matchedRight.has(ri))
        out.push({ lk: null, lv: null, rk: r.k, rv: r.v });
    });
  }
  return out;
}

const rowSignature = (r: SortMergeJoinOutputRow) =>
  `${r.lk ?? "NULL"}:${r.lv ?? "∅"}|${r.rk ?? "NULL"}:${r.rv ?? "∅"}`;

test("default Inner join emits incrementally, buffers duplicate key 2, and leaves NULL unmatched", () => {
  const run = buildSortMergeJoinRun(runDataFusion, DEFAULT_SORT_MERGE_JOIN);
  assert.equal(run.version, "56.0.0");
  assert.equal(run.probeSide, "left");
  assert.equal(run.inputs.length, 2);
  assert.equal(run.outputs.length, 2);

  // Partition 1 emits its first output batch before its second right input batch arrives.
  const p1FirstOut = run.outputs[1][0];
  const p1SecondRight = run.inputs[1].right[1];
  assert.ok(p1FirstOut, "expected at least one output batch on P1");
  assert.ok(p1SecondRight, "expected two right input batches on P1");
  assert.ok(
    p1FirstOut.at < p1SecondRight.at,
    "SortMergeJoinExec should emit matched rows before draining all right batches",
  );

  // Duplicate key 2 produces 4 pairs (L2a/L2b x R2a/R2b) and buffers the right group.
  const bufferedEvents = run.events.filter(
    (e) =>
      e.partition === 1 &&
      e.state.lanes[1].bufferedGroup.length === 2 &&
      e.state.lanes[1].bufferedKey === 2,
  );
  assert.ok(
    bufferedEvents.length > 0,
    "expected duplicate key 2 to be buffered as a 2-row group on P1",
  );

  // Final output has 6 rows: 4 for key 2, 1 for key 4, 1 for key 7 (NULL unmatched).
  const final = lessonSnapshot(run, run.time);
  assert.equal(final.status, "complete");
  const allRows = run.outputs.flat().flatMap((b) => b.rows);
  assert.equal(allRows.length, 6);
  assert.equal(
    allRows.some((r) => r.lk === null || r.rk === null),
    false,
  );
  // Buffers clear once the join finishes.
  assert.deepEqual(
    final.lanes.map((l) => l.bufferedGroup.length),
    [0, 0],
  );
});

test("all 24 join type, NULL policy, and partition settings match the relational oracle", () => {
  for (const joinType of SORT_MERGE_JOIN_TYPES) {
    for (const nullsEqual of [false, true]) {
      for (const partitions of [2, 3] as const) {
        const config: SortMergeJoinConfig = {
          joinType,
          nullsEqual,
          partitions,
        };
        const run = buildSortMergeJoinRun(runDataFusion, config);
        assert.equal(run.probeSide, joinType === "Right" ? "right" : "left");

        for (let p = 0; p < partitions; p++) {
          const leftRows = run.inputs[p].left.flatMap((b) => b.rows);
          const rightRows = run.inputs[p].right.flatMap((b) => b.rows);
          const expected = oracleJoin(leftRows, rightRows, joinType, nullsEqual)
            .map(rowSignature)
            .sort();
          const actual = run.outputs[p]
            .flatMap((b) => b.rows)
            .map(rowSignature)
            .sort();
          assert.deepEqual(
            actual,
            expected,
            `${joinType} nullsEqual=${nullsEqual} tp=${partitions} P${p}`,
          );
        }
      }
    }
  }
});

test("NULL equality toggles whether NULL keys match across Inner, Full, Semi, and Anti joins", () => {
  const count = (
    joinType: SortMergeJoinConfig["joinType"],
    nullsEqual: boolean,
  ) =>
    buildSortMergeJoinRun(runDataFusion, {
      joinType,
      nullsEqual,
      partitions: 2,
    })
      .outputs.flat()
      .reduce((n, b) => n + b.rows.length, 0);

  assert.equal(count("Inner", false), 6);
  assert.equal(count("Inner", true), 7);
  assert.equal(count("Full", false), 12);
  assert.equal(count("Full", true), 11);
  assert.equal(count("LeftSemi", false), 4);
  assert.equal(count("LeftSemi", true), 5);
  assert.equal(count("LeftAnti", false), 3);
  assert.equal(count("LeftAnti", true), 2);
});

test("rejects invalid settings, HashJoin plans, mismatched metadata, and truncated or corrupted recordings", () => {
  assert.throws(
    () =>
      sortMergeJoinQuery({
        ...DEFAULT_SORT_MERGE_JOIN,
        partitions: 1 as 2,
      }),
    /Partitions/,
  );
  assert.throws(
    () =>
      sortMergeJoinQuery({
        ...DEFAULT_SORT_MERGE_JOIN,
        joinType: "Cross" as SortMergeJoinConfig["joinType"],
      }),
    /join type/i,
  );

  // Reject a plan that chose HashJoinExec instead of SortMergeJoinExec.
  assert.throws(
    () =>
      buildSortMergeJoinRun((sql, options) => {
        return runDataFusion(sql, {
          ...options,
          config: { "datafusion.optimizer.prefer_hash_join": "true" },
        });
      }, DEFAULT_SORT_MERGE_JOIN),
    /SortMergeJoinExec/,
  );

  // Reject wrong engine version.
  const valid = runDataFusion(
    sortMergeJoinQuery(DEFAULT_SORT_MERGE_JOIN).sql,
    sortMergeJoinQuery(DEFAULT_SORT_MERGE_JOIN).options,
  );
  assert.throws(
    () =>
      buildSortMergeJoinRun(
        () => ({ ...structuredClone(valid), engineVersion: "55.2.0" }),
        DEFAULT_SORT_MERGE_JOIN,
      ),
    /56\.0\.0/,
  );

  // Reject truncated recording (missing output end).
  const truncated = structuredClone(valid);
  const smjId = truncated.nodes.find(
    (n) => n.name === "SortMergeJoinExec",
  )!.node;
  let lastEndIndex = -1;
  for (let i = truncated.events.length - 1; i >= 0; i--) {
    const e = truncated.events[i];
    if (e.event === "poll" && e.node === smjId && e.result === "end") {
      lastEndIndex = i;
      break;
    }
  }
  assert.ok(lastEndIndex >= 0);
  truncated.events.splice(lastEndIndex, 1);
  assert.throws(
    () => buildSortMergeJoinRun(() => truncated, DEFAULT_SORT_MERGE_JOIN),
    /Incomplete|end/i,
  );

  // Reject out-of-order input batch from SortExec.
  const unsorted = structuredClone(valid);
  const leftSortId = unsorted.nodes.find((n) => n.name === "SortMergeJoinExec")!
    .children[0];
  const leftBatch = unsorted.events.find(
    (e) =>
      e.event === "poll" &&
      e.node === leftSortId &&
      e.result === "batch" &&
      (e.rows?.length ?? 0) >= 2,
  );
  if (leftBatch && leftBatch.event === "poll" && leftBatch.rows) {
    leftBatch.rows.reverse();
  }
  assert.throws(
    () => buildSortMergeJoinRun(() => unsorted, DEFAULT_SORT_MERGE_JOIN),
    /Out-of-order/,
  );

  // Reject corrupted output row.
  const corrupted = structuredClone(valid);
  const outBatch = corrupted.events.find(
    (e) => e.event === "poll" && e.node === smjId && e.result === "batch",
  );
  if (outBatch && outBatch.event === "poll" && outBatch.rows?.[0]) {
    outBatch.rows[0].lv = "TAMPERED";
  }
  assert.throws(
    () => buildSortMergeJoinRun(() => corrupted, DEFAULT_SORT_MERGE_JOIN),
    /mismatch|unexpected/i,
  );
});
