import type { JoinedRow } from "../../../core/hashJoin.ts";
import type { HashJoinRun } from "../../../core/hashJoinRecording.ts";

/** IDs follow the table's row order, outside the SQL schema. Semi joins
 * retain one side only; show the qualifying lookups separately. */
export function joinSourceIds(
  rows: JoinedRow[],
  run: HashJoinRun,
  time: number,
) {
  if (!rows.length) return undefined;
  const ids = `Source IDs: ${rows.map((row) => row.id).join(", ")}`;
  const { type, mode } = run.config;
  if (type !== "left-semi" && type !== "right-semi") return ids;

  // In CollectLeft the matching probe need not be the partition that
  // returns the build row at EOF. Read each probe's own snapshot.
  const matches = rows.flatMap(({ left, right }) => {
    const partners = run.events.flatMap(({ kind, at, partition, state }) => {
      if (kind !== "probe" || at > time) return [];
      const lookup = state.lookups[partition];
      if (!lookup) return [];
      if (left && lookup.buildIds.includes(left.id))
        return [`${lookup.row.id} (probe P${partition})`];
      if (right?.id === lookup.row.id)
        return lookup.buildIds.map(
          (id) => `${id} (build P${mode === "collect-left" ? 0 : partition})`,
        );
      return [];
    });
    return partners.length
      ? [`${left?.id ?? right?.id} matched ${partners.join(", ")}`]
      : [];
  });
  return [ids, ...matches].join(" · ");
}
