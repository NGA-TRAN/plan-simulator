import type {
  Aggregate,
  Measure,
  Row,
  Stage,
  Update,
  Value,
} from "../../core/physical/types.ts";

type History = Pick<Stage, "updates" | "batches">;
const cell = (value: Value) => (value === null ? "NULL" : String(value));
// Within a fixed physical schema, quote strings so commas and literal "NULL"
// remain distinct. Never use a truncated display label as a lookup identity.
const keyName = (values: Value[]) =>
  values
    .map((v) => (typeof v === "string" ? JSON.stringify(v) : cell(v)))
    .join(", ") || "All";
const inputKey = (op: Aggregate, row: Row) =>
  keyName(op.keys.map((k) => row.cells[k]));
export const groupKey = (op: Aggregate, row: Row) =>
  keyName(row.cells.slice(0, op.keys.length));

/** Read the snapshot, including non-adjacent Partial AVG state fields. */
function value(op: Aggregate, row: Row, i: number) {
  if (op.mode !== "Partial") return cell(row.cells[op.keys.length + i]);
  const [first, second] = op.measures[i].states;
  return second === undefined
    ? cell(row.cells[first])
    : `n=${cell(row.cells[first])}, Σ=${cell(row.cells[second])}`;
}

export function groupValues(op: Aggregate, row: Row) {
  return op.measures.map(({ fn }, i) => `${fn} ${value(op, row, i)}`);
}

function operands(
  { fn, slot, states }: Measure,
  merging: boolean,
  rows: Row[],
) {
  if (fn === "COUNT" && !merging) {
    const count =
      slot === null
        ? rows.length
        : rows.filter((r) => r.cells[slot] !== null).length;
    return [String(count)];
  }
  if (merging && fn === "AVG") {
    return rows.map(
      (r) => `n=${cell(r.cells[states[0]])}, Σ=${cell(r.cells[states[1]])}`,
    );
  }
  const index = merging ? states[0] : slot!;
  return rows.map((r) => cell(r.cells[index]));
}

// Render only the operands and observed state. Do not simulate a reducer in
// the presenter (in particular, don't average averages or add JS numbers).
function describe(op: Aggregate, matching: Row[], before?: Row, after?: Row) {
  const merging = op.mode.startsWith("Final");
  const contributions: string[] = [];
  const lines = op.measures.map((measure, i) => {
    const { fn } = measure;
    const args = operands(measure, merging, matching);
    const rawCount = fn === "COUNT" && !merging;
    const list =
      args.length > 4 ? `${args.slice(0, 3).join(", ")}, …` : args.join(", ");
    contributions.push(`${fn} ${rawCount ? `+${list}` : list}`);
    const from = before ? value(op, before, i) : undefined;
    const to = after ? value(op, after, i) : undefined;
    const terms = from === undefined ? args : [from, ...args];
    // NULLs are inputs, not arithmetic operands. A partial AVG is a pair,
    // not a scalar. Keep both visible in the expanded inspection.
    if (fn === "AVG" || terms.includes("NULL") || args.length > 4) {
      const incoming =
        fn === "AVG" || args.length > 4
          ? `${matching.length} ${merging ? "state" : "row"}${matching.length === 1 ? "" : "s"}`
          : list;
      return `${fn} ${from !== undefined ? `${from} · ` : ""}${incoming}${to === undefined ? "" : ` → ${to}`}`;
    }
    const expr =
      fn === "MAX" ? `MAX(${terms.join(", ")})` : `${fn} ${terms.join(" + ")}`;
    return to === undefined ? expr : `${expr} = ${to}`;
  });
  return { lines, contribution: contributions.join(" · ") };
}

/** Group inspection is intentionally lazy. A pressure flush ends the old
 * lifetime even when the same key is immediately recreated in this lane. */
export function contributingRows(
  stage: History,
  op: Aggregate,
  p: number,
  time: number,
  key: string,
) {
  const rows: Row[] = [];
  for (const u of stage.updates) {
    if (u.at > time || u.partition !== p) continue;
    if (u.phase === "Pressure flush") rows.length = 0;
    for (const row of u.input?.rows ?? [])
      if (inputKey(op, row) === key) rows.push(row);
  }
  return rows;
}

/** Resolve a single key from one batch, through lookup and commit. During
 * lookup the visible table is still the preceding committed snapshot. */
export function aggregateExample(
  stage: History,
  op: Aggregate,
  p: number,
  time: number,
) {
  let previous: Update | undefined,
    last: Update | undefined,
    work: Update | undefined;
  for (const update of stage.updates) {
    if (update.partition !== p || update.start > time) continue;
    if (time < update.at) work = update;
    else if (update.groups) {
      previous = last;
      last = update;
    }
  }
  const pending = !!work?.input;
  const groups = last?.groups ?? [];
  let latest;
  for (const batch of stage.batches[p]) {
    if (batch.at > time) break;
    latest = batch;
  }
  // A later output slice is a return, not a fresh update to the table.
  const emitted =
    !pending && latest && last && latest.at >= last.at ? latest : undefined;
  const input = pending
    ? work?.input
    : emitted && emitted.at !== last?.at
      ? undefined
      : last?.input;
  const first = input?.rows[0];
  const key = first
    ? inputKey(op, first)
    : emitted?.rows[0] && groupKey(op, emitted.rows[0]);
  const same = (row: Row) => groupKey(op, row) === key;
  // Compare physical slots directly. Formatting a label for every input
  // row on every animation frame gets expensive on larger scans.
  const matching =
    first && input
      ? input.rows.filter((row) =>
          op.keys.every((k) => row.cells[k] === first.cells[k]),
        )
      : [];
  const match = key ? groups.find(same) : undefined;
  const returned = emitted?.rows.find(same);
  const before = pending ? match : previous?.groups?.find(same);
  const after = pending ? undefined : (match ?? returned);
  const sample = groups.slice(0, 5);
  if (match && !sample.includes(match)) sample[4] = match;
  const { lines, contribution } = matching.length
    ? describe(op, matching, before, after)
    : { lines: returned ? groupValues(op, returned) : [], contribution: "" };
  return {
    groups,
    sample,
    work,
    last,
    input,
    pending,
    key,
    matching,
    before,
    after,
    returned,
    lines,
    contribution,
  };
}
