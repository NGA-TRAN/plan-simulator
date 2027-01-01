import type { PhysicalRun } from "./playback.ts";
import { transfer, type Stage } from "./types.ts";

function firstBatch(stage: Stage, requireRows = false) {
  return stage.batches.reduce((first, lane) => {
    const batch = requireRows ? lane.find((b) => b.rows.length) : lane[0];
    return batch ? Math.min(first, batch.at) : first;
  }, Infinity);
}

/** One choice per seekable stop. The menu identifies a selection by step,
 * so separate choices for simultaneous events would select the wrong label. */
export function physicalMilestones(run: PhysicalRun) {
  const steps = new Map(run.stops.map((at, i) => [at, i]));
  const labels = new Map<number, string[]>();
  let firstPressure = Infinity;
  function add(label: string, at?: number) {
    if (at === undefined || !Number.isFinite(at) || at >= run.duration) return;
    const step = steps.get(at);
    if (step === undefined) return;
    const simultaneous = labels.get(step);
    if (simultaneous) simultaneous.push(label);
    else labels.set(step, [label]);
    return step;
  }

  const counts = new Map<string, number>();
  for (const {
    node: { op },
  } of run.stages)
    counts.set(op.operator, (counts.get(op.operator) ?? 0) + 1);
  for (const [index, stage] of run.stages.entries()) {
    const { node, updates, readyAt } = stage;
    const op = node.op.operator;
    const suffix = counts.get(op) === 1 ? "" : ` · node ${index + 1}`;
    const first = firstBatch(stage);
    // Updates are ordered by commit time; output lanes are ordered by return.
    if (op === "DataSourceExec") add("First scan batch" + suffix, first);
    if (op === "CoalescePartitionsExec")
      add("First gathered batch" + suffix, first);
    if (op === "SortExec") {
      add("First sort input" + suffix, updates.find((u) => u.input)?.at);
      if (node.partitions > 1)
        add(
          "First shared cutoff" + suffix,
          updates.find((u) => u.publishedCutoff)?.at,
        );
      add(
        "First partition sorted" + suffix,
        updates.find((u) => u.phase === "Sort" && u.retained)?.at,
      );
      add("First sort output" + suffix, first);
    }
    if (op === "SortPreservingMergeExec") {
      add(
        "First merge picks" + suffix,
        updates.find((u) => u.mergePositions)?.at,
      );
      add("First merged batch" + suffix, first);
    }
    if (op === "LocalLimitExec" || op === "GlobalLimitExec") {
      add("First rows skipped" + suffix, updates.find((u) => u.skipped)?.at);
      add("First limit output" + suffix, firstBatch(stage, true));
    }
    if (op === "HashJoinExec" || op === "FilterExec") {
      const join = op === "HashJoinExec";
      const what = join ? "join" : "filter";
      if (join && readyAt?.length === node.partitions) {
        const lastReady = Math.max(...readyAt);
        add(
          (Math.min(...readyAt) === lastReady
            ? "Build ready"
            : "All build partitions ready") + suffix,
          lastReady,
        );
      }
      // Match counts are cumulative, including on updates that only drain.
      const match = updates.find((u) => u.input && (u.matched ?? 0) > 0)?.at;
      if (match === first)
        add(`First ${what} match and output` + suffix, first);
      else {
        add(`First ${what} match` + suffix, match);
        add(`First ${what} output` + suffix, first);
      }
      if (join) {
        // A return at or after probe EOF can just drain a backlog of full
        // batches. There is no recorded join tail-flush event.
        const last = stage.batches.reduce(
          (last, lane) => Math.max(last, lane.at(-1)?.at ?? -Infinity),
          -Infinity,
        );
        if (last > first) add("Last join output" + suffix, last);
      }
    }
    if (node.op.operator === "AggregateExec") {
      if (node.op.keys.length)
        add("First group" + suffix, updates.find((u) => u.groups?.length)?.at);
      else
        add(
          "First accumulator update" + suffix,
          updates.find((u) => u.input?.rows.length)?.at,
        );
      const pressure = updates.find((u) => u.phase === "Pressure flush")?.at;
      const flush = add("Pressure flush" + suffix, pressure);
      if (flush !== undefined) firstPressure = Math.min(firstPressure, flush);
      if (first !== pressure) add("First aggregate output" + suffix, first);
    }
    if (op === "RepartitionExec") {
      // A route is visible from start, not from commit. Across senders the
      // first to start need not be the first to commit.
      const start = updates.reduce(
        (first, u) =>
          u.routes?.some((r) => r.rows.length)
            ? Math.min(first, u.start)
            : first,
        Infinity,
      );
      add("First routing" + suffix, start);
    }
    if (op === "FilterExec" || op === "RepartitionExec")
      add(
        `Final ${op.replace("Exec", "")} flush` + suffix,
        updates.filter((u) => u.phase === "Flush tail").at(-1)?.at,
      );
  }
  const firstResult = add(
    "First result",
    firstBatch(run.root, true) + transfer,
  );
  const { endAt } = run.root;
  if (Math.min(...endAt) < Math.max(...endAt))
    add("First partition finished", Math.min(...endAt));
  const end = steps.get(run.duration);
  if (end !== undefined) labels.set(end, ["All results"]);
  return Array.from(labels, ([step, events]) => ({
    step,
    label: events.join("; "),
    firstResult: step === firstResult,
    pressureFlush: step === firstPressure,
  })).sort((a, b) => a.step - b.step);
}
