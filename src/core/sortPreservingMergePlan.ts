import {
  checkTime,
  workingAt,
  type PlanBatch,
  type PlanRow,
} from "./planStream.ts";
import {
  checkSortOrder,
  checkSortStream,
  type SortOrder,
  type SortStream,
} from "./sortOrder.ts";

export type SortPreservingMergePlan = SortOrder;
export type SortPreservingMergeStream = SortStream;

/** Merge supplied ordered partitions, never sort or repartition them. Eager demand:
 * a pick is possible at the latest of the required heads and input ends. */
export function prepareSortPreservingMerge(
  supplied: SortPreservingMergePlan,
  stream?: SortPreservingMergeStream,
) {
  const plan = structuredClone(supplied);
  checkSortOrder(plan, "merge");
  if (plan.partitions < 2)
    throw new Error("The merge model requires at least two input partitions");
  if (!stream) return { plan };
  const input = structuredClone(stream);
  const compare = checkSortStream(plan, input);
  const lanes = input.batches.map((part, p) => {
    const rows = part.flatMap(({ at, rows }) =>
      rows.map((row) => ({ at, row })),
    );
    for (let i = 1; i < rows.length; i++) {
      if (compare(rows[i - 1].row, rows[i].row) > 0)
        throw new Error(`Expected ordered merge input in P${p}`);
    }
    return rows;
  });
  const cursors = lanes.map(() => 0);
  const endedAt = lanes.map((): number | undefined => undefined);
  const picks: { at: number; partition: number; row: PlanRow }[] = [];
  const outputs: PlanBatch[] = [];
  let building: PlanRow[] = [];
  let at = 0;
  const flush = () => {
    if (building.length)
      outputs.push({ at, id: `P0-B${outputs.length + 1}`, rows: building });
    building = [];
  };
  // Representative tie order for teaching: balance picks within an equal
  // key, then use the lower index. Not a reconstruction of the loser tree.
  const counts = lanes.map(() => 0);
  while (plan.fetch == null || picks.length < plan.fetch) {
    let winner = -1;
    let best: PlanRow | undefined;
    for (const [p, lane] of lanes.entries()) {
      const head = lane[cursors[p]];
      if (!head) {
        endedAt[p] ??= Math.max(input.endAt[p], picks.at(-1)?.at ?? 0);
        at = Math.max(at, input.endAt[p]);
        continue;
      }
      at = Math.max(at, head.at);
      const cmp = best ? compare(head.row, best) : -1;
      if (cmp < 0 || (cmp === 0 && counts[p] < counts[winner])) {
        winner = p;
        best = head.row;
      }
    }
    if (!best) break;
    cursors[winner]++;
    const next = lanes[winner][cursors[winner]];
    counts[winner] =
      next && compare(next.row, best) === 0 ? counts[winner] + 1 : 0;
    picks.push({ at, partition: winner, row: best });
    building.push(best);
    if (building.length === input.outputBatchSize) flush();
  }
  flush();
  return { plan, run: { input, lanes, picks, outputs, endedAt, duration: at } };
}

export type PreparedSortPreservingMerge = ReturnType<
  typeof prepareSortPreservingMerge
>;

export function sortPreservingMergeFrame(
  { plan, run }: PreparedSortPreservingMerge,
  time: number,
) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const done = time >= run.duration;
  const inputEnded = run.endedAt.map((at) => at !== undefined && at <= time);
  const positions = run.lanes.map(() => 0);
  const picks = run.picks.filter((pick) => pick.at <= time);
  for (const { partition } of picks) positions[partition]++;
  const heads = run.lanes.map((lane, p) => {
    const head = lane[positions[p]];
    return !done && head?.at <= time ? head.row : undefined;
  });
  const returned = run.outputs.filter((batch) => batch.at <= time);
  const count = returned.reduce((n, batch) => n + batch.rows.length, 0);
  const building = picks.slice(count).map((pick) => pick.row);
  return {
    plan,
    time,
    working: done ? [] : workingAt(run.input, time),
    snapshot: {
      done,
      ended: [done],
      inputEnded,
      heads,
      building,
      outputs: [returned],
    },
  };
}
