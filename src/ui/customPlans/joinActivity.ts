import type { Batch, Stage, Update, Value } from "../../core/physical/types.ts";
import { short } from "./presentation.ts";

export const previewSize = 5;
export const display = (v: Value) =>
  v === null ? "NULL" : typeof v === "string" ? JSON.stringify(v) : String(v);

// One-based, local to this build table. These are not hash bucket numbers.
// Prepare the display references once, but expose the index only when ready.
export function buildReferences(batches: Batch[], slot: number) {
  const rows = batches.flatMap((b) => b.rows);
  const refs = new Map<string, number>();
  const index = new Map<Value, string[]>();
  rows.forEach((row, i) => {
    const ref = `#${i + 1}`;
    refs.set(row.id, i);
    const key = row.cells[slot];
    if (key === null) return;
    const ids = index.get(key) ?? [];
    ids.push(ref);
    index.set(key, ids);
  });
  return { rows, refs, index };
}
type Table = ReturnType<typeof buildReferences>;

export function buildActivity(
  stage: Stage,
  table: Table,
  partition: number,
  time: number,
  slot: number,
  active: Set<number>,
) {
  let retained = 0;
  let incoming: Batch | undefined;
  let indexing = false;
  for (const u of stage.updates) {
    if (u.side !== "build" || u.partition !== partition || u.start > time)
      continue;
    if (u.at <= time) retained += u.input?.rows.length ?? 0;
    else if (u.input) incoming = u.input;
    else indexing = true;
  }
  const ready = time >= stage.readyAt![partition];
  const status = ready
    ? "Index ready"
    : indexing
      ? "Indexing"
      : incoming
        ? `Collecting ${incoming.rows.length}`
        : retained
          ? "Collected"
          : "Waiting";

  // Pin the same examples referenced by the probes even when the first
  // five retained rows are NULL or belong to other keys.
  const ordinals = new Set<number>();
  for (const i of active) {
    if (ordinals.size >= previewSize) break;
    if (i < retained) ordinals.add(i);
  }
  for (let i = 0; i < retained && ordinals.size < previewSize; i++)
    ordinals.add(i);
  const visible = [...ordinals].sort((a, b) => a - b);
  const rows = visible.map((i) => {
    const row = table.rows[i];
    const value = row.cells[slot === 0 ? 1 : 0];
    return {
      id: `#${i + 1}`,
      key: short(display(row.cells[slot]), 5),
      value: value === undefined ? "" : short(display(value), 10),
    };
  });
  const keys = new Set<Value>();
  if (ready) {
    for (const i of visible) {
      const key = table.rows[i].cells[slot];
      if (key !== null) keys.add(key);
    }
    for (const key of table.index.keys()) {
      if (keys.size >= previewSize) break;
      keys.add(key);
    }
  }
  const index = [...keys].map((key) => {
    const ids = table.index.get(key)!;
    const label = ids.length > 2 ? [ids[0], `+${ids.length - 1}`] : ids;
    return { key: short(display(key), 8), ids: label };
  });
  return {
    p: partition,
    ready,
    indexing,
    status,
    retained,
    incoming,
    rows,
    index,
    table,
    active: new Set(
      visible.filter((i) => active.has(i)).map((i) => `#${i + 1}`),
    ),
  };
}

export function probeActivity(
  stage: Stage,
  table: Table,
  p: number,
  time: number,
  slot: number,
) {
  let latest: Update | undefined;
  let current: Update | undefined;
  let committed: Update | undefined;
  let probed = 0;
  for (const u of stage.updates) {
    if (u.side !== "probe" || u.partition !== p || u.start > time) continue;
    if (u.at > time) {
      // An older completed batch may depart during the next lookup.
      if (!current?.input) current = u;
      continue;
    }
    if (u.input) {
      committed = u;
      probed += u.input.rows.length;
    }
    latest = u;
  }
  const input = current?.input ?? committed?.input;
  const probing = !!current?.input;
  const lookups = probing ? undefined : committed?.lookups;
  const matched = latest?.matched ?? 0;
  const ended = time >= stage.endAt[p];
  const ready = time >= stage.readyAt![p];
  const status = ended
    ? "Done"
    : !ready
      ? "Waiting for build"
      : probing
        ? "Probing"
        : (current?.phase ??
          (committed ? `${matched} matched` : "Index ready"));
  const active = new Set<number>();
  const keys =
    input?.rows.slice(0, 3).map((row) => display(row.cells[slot])) ?? [];
  let match = probing
    ? "Looking up…"
    : ready
      ? "Index ready"
      : "Await build index";
  // The example and the inspector both use the model's actual matches.
  // Never infer a hit from a visible key or from the projected result.
  if (input && lookups?.length) {
    const hit = lookups.findIndex((m) => m.buildIds.length > 0);
    const i = hit < 0 ? 0 : hit;
    const ids = lookups[i].buildIds;
    const key = short(display(input.rows[i].cells[slot]), 8);
    if (i >= keys.length) keys[2] = display(input.rows[i].cells[slot]);
    const ref = ids.length ? `#${table.refs.get(ids[0])! + 1}` : "miss";
    for (const id of ids.slice(0, previewSize)) active.add(table.refs.get(id)!);
    match = `${key} → ${ref}${ids.length > 1 ? ` +${ids.length - 1}` : ""}`;
    const miss = lookups.findIndex((m) => !m.buildIds.length);
    if (hit >= 0 && miss >= 0 && miss < keys.length && hit < keys.length) {
      const both = `${match} · ${keys[miss]} → miss`;
      if (both.length <= 22) match = both;
    }
  }
  const output = stage.batches[p].filter((b) => b.at <= time);
  return {
    p,
    probed,
    matched,
    input,
    probing,
    status,
    ended,
    output,
    keys,
    active,
    match,
    lookups,
    refs: table.refs,
    buffered: latest?.buffered ?? [],
    readyRows: latest?.readyRows ?? [],
    returned: output.reduce((n, b) => n + b.rows.length, 0),
  };
}
