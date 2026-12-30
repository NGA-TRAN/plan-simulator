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

export type SortPlan = SortOrder & { preservePartitioning: boolean };
export type { SortStream };

type Held = { row: PlanRow; at: number; evictedAt?: number };

/** Small, bounded, unordered input. Local EOF releases all sorted chunks.
 * TopK's shared filter requires a supplied order between partition batches. */
export function prepareSort(supplied: SortPlan, stream?: SortStream) {
  const plan = structuredClone(supplied);
  checkSortOrder(plan, "sort");
  if (typeof plan.preservePartitioning !== "boolean")
    throw new Error("Expected boolean preservePartitioning");
  if (!plan.preservePartitioning && plan.partitions !== 1)
    throw new Error(
      "Sort without preservePartitioning requires a single input partition",
    );
  if (!stream) return { plan };
  const input = structuredClone(stream);
  const compare = checkSortStream(plan, input);
  const { fetch } = plan;
  const held = input.batches.map((): Held[] => []);
  const retained = input.batches.map((): Held[] => []);
  const byKey = (a: Held, b: Held) => compare(a.row, b.row);
  if (fetch == null) {
    input.batches.forEach((part, p) => {
      held[p] = part.flatMap(({ at, rows }) =>
        rows.map((row) => ({ at, row })),
      );
      retained[p] = [...held[p]].sort(byKey);
    });
  } else {
    const arrivals = input.batches
      .flatMap((part, p) =>
        part
          .filter((b) => b.rows.length)
          .map(({ at, rows }) => ({ at, rows, p })),
      )
      .sort((a, b) => a.at - b.at);
    let shared: PlanRow | undefined;
    for (const [i, { at, rows, p }] of arrivals.entries()) {
      if (arrivals[i - 1]?.at === at && arrivals[i - 1].p !== p)
        throw new Error("TopK needs a distinct batch order across partitions");
      const candidates = retained[p];
      for (const row of rows) {
        if (shared && compare(row, shared) >= 0) continue;
        const entry = { at, row };
        held[p].push(entry);
        candidates.push(entry);
      }
      // Stable truncation keeps earlier ties. Store lifetimes, not a copy of
      // the entire candidate set per batch. Publish only at the boundary.
      candidates.sort(byKey);
      for (const entry of candidates.splice(fetch)) entry.evictedAt = at;
      const cutoff = candidates[fetch - 1]?.row;
      if (cutoff && (!shared || compare(cutoff, shared) < 0)) shared = cutoff;
    }
  }
  const size = input.outputBatchSize;
  const outputs = retained.map((part, p) => {
    const batches: PlanBatch[] = [];
    for (let i = 0; i < part.length; i += size) {
      batches.push({
        id: `P${p}-B${batches.length + 1}`,
        at: input.endAt[p],
        rows: part.slice(i, i + size).map((entry) => entry.row),
      });
    }
    return batches;
  });
  const duration = input.endAt.reduce((a, b) => Math.max(a, b), 0);
  return { plan, run: { input, held, outputs, duration } };
}

export type PreparedSort = ReturnType<typeof prepareSort>;

export function sortFrame({ plan, run }: PreparedSort, time: number) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const ended = run.input.endAt.map((at) => at <= time);
  const buffered = run.held.map((part, p) =>
    ended[p]
      ? []
      : part
          .filter(
            ({ at, evictedAt }) =>
              at <= time && (evictedAt === undefined || time < evictedAt),
          )
          .map(({ row }) => row),
  );
  const outputs = run.outputs.map((part, p) => (ended[p] ? part : []));
  return {
    plan,
    time,
    working: workingAt(run.input, time),
    snapshot: { ended, done: ended.every(Boolean), buffered, outputs },
  };
}
