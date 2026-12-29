import type { RecordedRow } from "./datafusionRecording.ts";
import { lessonSnapshot } from "./lessonTrace.ts";
import type { PlanNode, PlanRun } from "./recordingRun.ts";

/** Request repartitioning; the planner still decides which mode to run. */
export const partitionedJoinOptions = {
  "datafusion.optimizer.hash_join_single_partition_threshold": "0",
  "datafusion.optimizer.hash_join_single_partition_threshold_rows": "0",
};

export type JoinKey = (string | null)[];
type Group = { key: JoinKey; rows: RecordedRow[] };

export function queuedProbe(run: PlanRun, partition: number, time: number) {
  return run.teaching?.queues.find(
    (q) => q.partition === partition && time >= q.ready && time < q.pull,
  );
}

/** Explain equality candidates from child batches. Neither bucket contents nor
 * individual lookups are recorded events. Only the join's own polls give output. */
export function planJoinAt(run: PlanRun, node: PlanNode, time: number) {
  const state = lessonSnapshot(run, time);
  const [left, right] = node.children;
  const meta = node.hashJoin;
  const shared = meta?.mode === "CollectLeft";
  const keys = meta?.keys;
  const canCompare =
    !!keys?.length &&
    meta?.nullsEqual !== undefined &&
    (shared || meta.mode === "Partitioned");

  function stream(from: number, partition: number) {
    const batches = run.flights.filter(
      (f) => f.from === from && f.partition === partition && f.at <= time,
    );
    return {
      partition,
      rows: batches.flatMap((b) => b.rows),
      ended: state.nodes[from].endedPartitions[partition],
      latest: batches.at(-1),
    };
  }

  const builds = Array.from({ length: run.nodes[left].partitions }, (_, p) => {
    const input = stream(left, p);
    const groups = new Map<string, Group>();
    if (canCompare) {
      for (const row of input.rows) {
        const key = keys.map((k) => row[k.build]);
        const id = JSON.stringify(key);
        const group = groups.get(id) ?? { key, rows: [] };
        group.rows.push(row);
        groups.set(id, group);
      }
    }
    return { ...input, groups };
  });
  const probes = Array.from({ length: node.partitions }, (_, p) => {
    const input = stream(right, p);
    const build = builds[shared ? 0 : p];
    const lookups =
      canCompare && build?.ended
        ? input.rows.map((row) => {
            const key = keys.map((k) => row[k.probe]);
            const matchable = meta.nullsEqual || !key.includes(null);
            const buildRows = matchable
              ? (build.groups.get(JSON.stringify(key))?.rows ?? [])
              : [];
            return { key, row, buildRows };
          })
        : [];
    const output = stream(node.node, p);
    return {
      ...input,
      build,
      queued: queuedProbe(run, p, time),
      lookups,
      output: output.rows,
      latestOutput: output.latest,
      outputEnded: output.ended,
    };
  });
  // An exact membership filter is a counterfactual, not evidence of pushdown.
  const wouldSkip =
    canCompare &&
    meta.joinType === "Inner" &&
    meta.hasResidual === false &&
    builds.every((b) => b.ended)
      ? probes.flatMap((p) => p.lookups).filter((l) => !l.buildRows.length)
          .length
      : undefined;
  return { builds, probes, shared, canCompare, wouldSkip };
}
