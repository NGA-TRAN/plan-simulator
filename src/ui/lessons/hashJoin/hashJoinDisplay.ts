import type {
  JoinedRow,
  JoinState,
  JoinType,
  JoinConfig,
} from "../../../core/hashJoin.ts";

/** A lookup can complete without returning a batch, or release earlier matches. */
export function probeResult(state: JoinState, p: number, config: JoinConfig) {
  const lookup = state.lookups[p];
  const ended = state.probeEnded[p];
  const rows = state.outputs[p];
  const pending = state.buffered[p];
  const remainder = ended ? rows.filter((row) => !row.right) : [];
  const preview = () => {
    if (pending.length)
      return (
        pending
          .slice(0, 2)
          .map((r) => r.id)
          .join(" · ") + (pending.length > 2 ? ` +${pending.length - 2}` : "")
      );
    if (ended) return remainder.length ? "Build remainder" : "Drained";
    if (config.type === "left-semi" || config.type === "left-anti")
      return "Decide at EOF";
    if (!lookup) return "Waiting";
    const id = lookup.row.id;
    if (!lookup.outputCount) return `${id} · no output`;
    if (rows.at(-1)?.right?.id === id) return "Batch returned";
    return `${id} · looking up`;
  };
  return {
    caption: `Buffered · ${pending.length} / ${config.outputBatchSize}`,
    buffered: !!pending.length,
    value: preview(),
    remainder,
  };
}

export function joinOutputColumns(type: JoinType) {
  if (type.startsWith("left-")) return ["l.key", "l.value"];
  if (type.startsWith("right-")) return ["r.key", "r.value"];
  return ["l.key", "l.value", "r.key", "r.value"];
}

export const joinPredicate = (nullsEqual: boolean) =>
  nullsEqual ? "l.key IS NOT DISTINCT FROM r.key" : "l.key = r.key";

/** Equivalent SQL over the visible columns, not the recorder's ID-bearing query. */
export function joinExampleSql(type: JoinType, nullsEqual: boolean) {
  const select = `SELECT ${joinOutputColumns(type).join(", ")}`;
  const predicate = joinPredicate(nullsEqual);
  if (type.endsWith("-semi") || type.endsWith("-anti")) {
    const [kept, other] = type.startsWith("left-") ? ["l", "r"] : ["r", "l"];
    const test = type.endsWith("-anti") ? "NOT EXISTS" : "EXISTS";
    return `${select}
FROM ${kept}
WHERE ${test} (
  SELECT 1 FROM ${other}
  WHERE ${predicate}
);`;
  }
  const join = type === "full" ? "FULL OUTER" : type.toUpperCase();
  return `${select}
FROM l ${join} JOIN r
  ON ${predicate};`;
}

export function joinOutputValues(row: JoinedRow, type: JoinType) {
  const left = [row.left?.key ?? null, row.left?.value ?? null];
  const right = [row.right?.key ?? null, row.right?.value ?? null];
  if (type.startsWith("left-")) return left;
  if (type.startsWith("right-")) return right;
  return [...left, ...right];
}
export function joinOutputRecords(rows: JoinedRow[], type: JoinType) {
  const columns = joinOutputColumns(type);
  return rows.map((row) =>
    Object.fromEntries(
      columns.map((c, i) => [c, joinOutputValues(row, type)[i]]),
    ),
  );
}
