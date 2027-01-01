import type { HashJoinMachine } from "./hashJoin.ts";
import type { PreparedHashJoin } from "./hashJoinPlan.ts";
import type { OperatorMilestone } from "./operatorMilestones.ts";

/** Use committed lookups and returned batches, independent of join selection. */
export function hashJoinMilestones(
  join: Pick<HashJoinMachine, "events"> | PreparedHashJoin,
): OperatorMilestone[] {
  let ready: number | undefined;
  let published: number | undefined;
  let match: number | undefined;
  let output: number | undefined;
  let flush: number | undefined;

  if ("events" in join) {
    for (const [i, event] of join.events.entries()) {
      const { kind, at, partition: p, state, ids } = event;
      if (kind === "build-ready") ready ??= at;
      if (kind === "filter-publish") published ??= at;
      if (kind === "probe" && state.lookups[p]?.buildIds.length) match ??= at;
      if ((kind === "output" || kind === "build-remainder") && ids.length) {
        output ??= at;
        // A build remainder can bypass the buffer at EOF. Only count a
        // return of the actual pending rows, including mixed probe/build tails.
        const pending = join.events[i - 1]?.state.buffered[p];
        if (
          state.probeEnded[p] &&
          pending?.length === ids.length &&
          pending.every((row, j) => row.id === ids[j])
        )
          flush = at;
      }
    }
  } else if (join.run) {
    const { parts, probe } = join.run;
    for (const [p, part] of parts.entries()) {
      ready = Math.min(ready ?? Infinity, part.ready);
      const i = part.lookups.findIndex(({ matches }) =>
        matches.some(({ buildIds }) => buildIds.length),
      );
      if (i >= 0) match = Math.min(match ?? Infinity, probe.batches[p][i].at);
      if (part.outputs.length)
        output = Math.min(output ?? Infinity, part.outputs[0].at);
      // Host timestamps alone cannot distinguish a bypass from a flush
      // when another chunk was produced at the same instant as EOF.
      const last = part.pending?.produced.at(-1);
      if (
        last &&
        last.at < part.endAt &&
        part.outputs.at(-1)?.at === part.endAt
      )
        flush = Math.max(flush ?? part.endAt, part.endAt);
    }
  }

  const milestones: OperatorMilestone[] = [];
  function add(id: string, label: string, at: number | undefined) {
    if (at !== undefined) milestones.push({ id, label, at });
  }
  add("first-build-ready", "First build ready", ready);
  add("filter-published", "Filter published", published);
  add("first-match", "First match", match);
  add("first-output", "First output", output);
  add("final-flush", "Final flush", flush);
  return milestones.sort((a, b) => a.at - b.at);
}
