import type { RecordedRow } from "./datafusionRecording.ts";
import type { PlanRun } from "./recordingRun.ts";
import { compareSortKeys, type SortConfig } from "./sort.ts";

export const TOP_K_ROW_TICKS = 8; // Tenths of a teaching unit.

export type TopKDecision = {
  at: number;
  incoming: RecordedRow;
  rejected: boolean;
  evicted?: RecordedRow;
  candidates: RecordedRow[];
  /** undefined = not full; null = the actual SQL NULL key. */
  cutoff?: string | null;
  /** Shared filter applied to this batch, before local comparisons. */
  sharedCutoff?: string | null;
  filtered: boolean;
};

const key = (row: RecordedRow) => (row.k === null ? null : Number(row.k));
export const compareRecordedKeys = (
  a: RecordedRow,
  b: RecordedRow,
  direction: SortConfig["direction"],
) => compareSortKeys(key(a), key(b), direction);

/** Explain DataFusion 56's single nullable key, not the heap's physical layout.
 * A full heap publishes a tighter shared filter only at a batch boundary.
 * Interpret batches in recorded order, even across different partitions. */
export function inferTopK(
  run: PlanRun,
  fetch: number,
  direction: SortConfig["direction"],
) {
  const compare = (a: RecordedRow, b: RecordedRow) =>
    compareRecordedKeys(a, b, direction);
  const lanes = Array.from(
    { length: run.nodes[run.root].partitions },
    (_, p) => {
      const winners = run.flights
        .filter((batch) => batch.from === run.root && batch.partition === p)
        .flatMap((batch) => batch.rows.map((row) => row.v));
      return {
        winners: new Set(winners),
        candidates: [] as RecordedRow[],
        decisions: [] as TopKDecision[],
      };
    },
  );
  const inputs = new Map(
    run.flights.filter((f) => f.to === run.root).map((f) => [f.id, f]),
  );
  let shared: RecordedRow | undefined;
  const events = run.events.flatMap((event) => {
    const batch = inputs.get(event.ids[0]);
    if (!batch) return [event];
    const { candidates, winners, decisions } = lanes[batch.partition];
    const boundary = () =>
      candidates.length === fetch ? candidates.at(-1) : undefined;
    const steps = batch.rows.map((incoming, i) => {
      const worst = boundary();
      const filtered = !!shared && compare(incoming, shared) >= 0;
      const rejected = filtered || (!!worst && compare(incoming, worst) >= 0);
      let evicted: RecordedRow | undefined;
      if (!rejected) {
        if (worst) {
          // A better key displaces a worst key. For tied worst keys, the
          // recording constrains which identities may leave, not the heap layout.
          const index = candidates.findIndex(
            (row) => row.k === worst.k && !winners.has(row.v),
          );
          if (index < 0)
            throw new Error(`Invalid TopK cutoff in P${batch.partition}`);
          [evicted] = candidates.splice(index, 1);
        }
        candidates.push(incoming);
        candidates.sort(compare);
      }
      const at = (Math.round(batch.at * 10) + (i + 1) * TOP_K_ROW_TICKS) / 10;
      decisions.push({
        at,
        incoming,
        rejected,
        evicted,
        filtered,
        candidates: [...candidates],
        cutoff: boundary()?.k,
        sharedCutoff: shared?.k,
      });
      const action = rejected
        ? "reject"
        : evicted
          ? `evict ${evicted.v}, keep`
          : "keep";
      return {
        ...event,
        at,
        kind: `TopK ${action} (inferred)`,
        ids: [incoming.v!],
      };
    });
    const cutoff = boundary();
    if (cutoff && (!shared || compare(cutoff, shared) < 0)) shared = cutoff;
    return [event, ...steps];
  });
  lanes.forEach(({ candidates, winners }, p) => {
    if (
      candidates.length !== winners.size ||
      candidates.some((r) => !winners.has(r.v))
    )
      throw new Error(
        `Recorded TopK winners disagree with the cutoff in P${p}`,
      );
  });
  return {
    events: events.map((event, i) => ({ ...event, sequence: i + 1 })),
    decisions: lanes.map((lane) => lane.decisions),
  };
}
