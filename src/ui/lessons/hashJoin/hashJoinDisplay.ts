import type { JoinedRow, JoinState, JoinType } from "../../../core/hashJoin.ts";

/** Keep the most recent lookup separate from the lane's cumulative total. */
export function probeResult(state: JoinState, p: number, type: JoinType) {
  const lookup = state.lookups[p];
  const ended = state.probeEnded[p];
  const rows = state.outputs[p];
  const remainder = ended ? rows.filter((row) => !row.right) : [];
  if (remainder.length)
    return {
      lane: "Build remainder",
      caption: "After probe EOF",
      value: `${remainder.length} build ${remainder.length === 1 ? "row" : "rows"}`,
      remainder,
    };
  if (!lookup)
    return {
      lane: ended ? "No probe rows" : "Waiting",
      caption: "Returned output",
      value: "No output yet",
      remainder,
    };
  const { row, outputCount } = lookup;
  const caption = `Output for ${row.id}`;
  if (!ended && (type === "left-semi" || type === "left-anti"))
    return {
      lane: "Decide at EOF",
      caption,
      value: "Decide at EOF",
      remainder,
    };
  if (!outputCount)
    return {
      lane: `${row.id} · no output`,
      caption,
      value: "0 rows",
      remainder,
    };
  const returned = rows.at(-1)?.right?.id === row.id;
  const count = `${outputCount} ${outputCount === 1 ? "row" : "rows"}`;
  return {
    lane: `${row.id} · ${returned ? `+${count}` : "looking up"}`,
    caption,
    value: `${count} ${returned ? "returned" : "to return"}`,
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
