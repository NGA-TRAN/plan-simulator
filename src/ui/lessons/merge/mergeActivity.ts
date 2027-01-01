import type {
  MergeRun,
  MergeState,
} from "../../../core/sortPreservingMergeRecording.ts";

// Only the winning cursor moved. Its old head is now in the builder;
// its replacement must not participate in the explanation of this pick.
function explainPick(run: MergeRun, { pick, building, lanes }: MergeState) {
  const row = building.at(-1);
  if (!pick || !row) return "";
  const peers = lanes.flatMap((lane, p) =>
    p !== pick.partition && lane.rows.length ? [{ p, k: lane.rows[0].k }] : [],
  );
  const winner = `P${pick.partition} won with ${row.k ?? "NULL"} (${row.v})`;
  if (pick.tie) {
    const tied = peers.filter(({ k }) => k === row.k).map(({ p }) => `P${p}`);
    return `Tie on ${row.k ?? "NULL"} with ${tied.join(", ")}. P${pick.partition} won this run (${row.v}).`;
  }
  if (!peers.length) return `${winner} · only head left.`;
  if (row.k === null) return `${winner} · NULL sorts first.`;
  if (peers.every(({ k }) => k === null)) return `${winner} · NULL sorts last.`;
  return `${winner} · ${run.config.direction === "asc" ? "lowest" : "highest"} key.`;
}

export function mergeActivity(run: MergeRun, state: MergeState, time: number) {
  const {
    mergeFetch,
    limit,
    config: { rowsPerBatch },
  } = run;
  const { lanes, building, returned, skipped, delivered } = state;
  const emitted = run.outputs.filter((batch) => batch.at <= time);
  const event = run.events.filter((e) => e.at <= time).at(-1);
  const last = emitted.at(-1);
  const stopped = returned + building.length === mergeFetch;
  const drained = lanes.every((lane) => lane.ended);
  const ready =
    building.length > 0 &&
    (stopped || drained || building.length === rowsPerBatch);
  const pending = limit ? returned - skipped - delivered : 0;
  const waiting = lanes.flatMap((lane, p) =>
    !ready && !stopped && !pending && !lane.ended && !lane.rows.length
      ? [p]
      : [],
  );
  const batch = `M${emitted.length + 1}`;
  const size = `${building.length} / ${rowsPerBatch}`;
  function builderLabel() {
    if (ready) {
      const reason = stopped
        ? `Fetch ${mergeFetch}`
        : drained
          ? "Inputs ended"
          : "Batch full";
      return `Ready ${batch} · ${size} · ${reason}`;
    }
    if (building.length) return `Building ${batch} · ${size}`;
    if (state.mergeEnded) return "Output ended";
    if (last && (event?.at === last.at || stopped))
      return `M${emitted.length} returned · ${last.rows.length} ${last.rows.length === 1 ? "row" : "rows"}`;
    return drained ? "All inputs ended" : `Next batch · ${batch}`;
  }
  function decision() {
    if (limit) {
      if (state.status === "complete")
        return `GlobalLimit skipped ${skipped} and returned ${delivered}. ${state.mergeEnded ? "The merge ended." : "No merge end was observed."}`;
      if (pending)
        return `Merge returned M${emitted.length}. GlobalLimit has ${pending} ${pending === 1 ? "row" : "rows"} ready, not yet returned.`;
      if (last && event?.at === last.at)
        return `GlobalLimit skipped all of M${emitted.length}. No result batch.`;
      if (delivered === limit.fetch)
        return `GlobalLimit reached Fetch ${delivered}.`;
      if (state.mergeEnded) return "The merge ended.";
      if (!state.sourceEnded.every(Boolean))
        return "Each sort needs its own input end before it can return a batch.";
    }
    if (returned === mergeFetch)
      return `Fetch ${mergeFetch} reached. No more input needed.`;
    if (state.mergeEnded)
      return "All inputs ended. The ordered stream is complete.";
    const pick = explainPick(run, state);
    if (waiting.length) {
      const names = waiting.map((p) => `P${p}`).join(", ");
      return `${pick} Waiting for ${names}: next head or end.`.trim();
    }
    if (pick) return pick;
    if (drained) return "All inputs ended.";
    const heads = lanes.flatMap(({ rows }, p) =>
      rows.length ? [`P${p}: ${rows[0].k ?? "NULL"}`] : [],
    );
    return heads.length === 1
      ? `Only one head left · ${heads[0]}.`
      : `Compare heads · ${heads.join(" · ")}.`;
  }
  return {
    event,
    emitted,
    ready,
    stopped,
    pending,
    waiting,
    builder: builderLabel(),
    decision: decision(),
  };
}

export type MergeActivity = ReturnType<typeof mergeActivity>;
