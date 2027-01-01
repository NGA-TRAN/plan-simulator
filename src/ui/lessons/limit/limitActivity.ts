import type { LimitLane, LimitRun } from "../../../core/limitRecording.ts";

const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;
const readyCount = (lane: LimitLane) =>
  Object.values(lane.rows).filter((s) => s === "Selected").length;

export function limitPhase(lane: LimitLane) {
  if (lane.inputEnded) return lane.read ? "Input ended" : "Empty input";
  if (lane.ended || (lane.returned && lane.remaining === 0))
    return "Limit reached";
  if (lane.skip) return "Skipping";
  const ready = readyCount(lane);
  if (ready) return `${rows(ready)} ready`;
  return lane.read ? "Reading" : "Waiting for input";
}

function localDecision(lanes: LimitLane[], fetch: number, returned: number) {
  const sum =
    lanes.length > 1 ? lanes.map((l) => l.returned).join(" + ") + " = " : "";
  const total = `${sum}${rows(returned)} returned.`;
  if (fetch === 0)
    return `${total} Each stream checks Fetch 0 after polling its input.`;
  const ready = lanes.reduce((count, lane) => count + readyCount(lane), 0);
  if (ready) return `${total} ${rows(ready)} ready, not yet returned.`;
  const active = lanes.flatMap((lane, p) =>
    !lane.inputEnded && lane.remaining ? [p] : [],
  );
  if (active.length === 1 && lanes.length > 1) {
    const p = active[0];
    return `${total} P${p} still needs ${rows(fetch - lanes[p].returned)} to reach its limit.`;
  }
  if (lanes.some((l) => l.inputEnded && l.remaining))
    return `${total} A short input can end before it reaches its limit.`;
  return `${total} Each partition has its own limit of ${fetch}.`;
}

function globalDecision(run: LimitRun, lane: LimitLane) {
  const { skip, fetch } = run.config;
  const batch = run.inputs[0][lane.read - 1];
  if (lane.inputEnded && lane.skip)
    return `Input ended with ${rows(lane.skip)} left to skip. Nothing returned.`;
  if (
    lane.inputEnded ||
    lane.ended ||
    (lane.returned && lane.remaining === 0)
  ) {
    const excluded = Object.values(lane.rows).filter(
      (s) => s === "Excluded",
    ).length;
    const reason = lane.inputEnded ? "Input ended" : `Fetch ${fetch} reached`;
    return `${reason}. ${skip - lane.skip} skipped · ${lane.returned} returned · ${excluded} excluded.`;
  }
  if (lane.skip)
    return `${rows(lane.skip)} left to skip. The offset carries across batches.`;
  if (fetch === 0) return "DataFusion polls the input before checking Fetch 0.";
  if (!batch) return "No offset. Start at the first row of B1.";
  const selected = batch.ids.filter((id) => lane.rows[id] === "Selected");
  if (selected.length)
    return `B${batch.number} · ${selected.length === 1 ? "ID" : "IDs"} ${selected.join(", ")} ready. The returned count changes when this slice leaves.`;
  if (lane.rows[batch.ids[0]] === "Read")
    return `B${batch.number} read. ${lane.remaining === null ? "Keep all remaining rows." : `Up to ${rows(lane.remaining)} can still be returned.`}`;
  if (batch.ids.every((id) => lane.rows[id] === "Skipped"))
    return `B${batch.number} was skipped in full. The offset is now satisfied.`;
  return `B${batch.number} returned. ${lane.remaining === null ? "Continue to the end of input." : `${rows(lane.remaining)} left to fetch.`}`;
}

export function limitDecision(
  run: LimitRun,
  lanes: LimitLane[],
  returned: number,
) {
  return run.config.kind === "local"
    ? localDecision(lanes, run.config.fetch!, returned)
    : globalDecision(run, lanes[0]);
}
