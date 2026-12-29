import {
  completedPolls,
  type DataFusion,
  type RecordedRow,
} from "./datafusionRecording.ts";
import { integer, type LessonEvent, type LessonState } from "./lessonTrace.ts";
import {
  compareSortKeys,
  MAX_SORT_INPUT_BATCHES,
  MAX_SORT_ROWS_PER_BATCH,
  sortFixture,
  type SortRow,
} from "./sort.ts";
import {
  DEFAULT_SORT_LESSON,
  MAX_SORT_PARTITIONS,
  sortQuery,
  sortRecordingOptions,
  type SortLessonConfig,
} from "./sortRecording.ts";

export type MergeConfig = SortLessonConfig & {
  fetch: number | null;
  skip?: number;
};
export const MAX_MERGE_ROWS = MAX_SORT_INPUT_BATCHES * MAX_SORT_ROWS_PER_BATCH;
export const DEFAULT_MERGE: MergeConfig = {
  ...DEFAULT_SORT_LESSON,
  fetch: null,
  skip: 0,
};
export type MergeBatch = { at: number; rows: SortRow[]; ids: string[] };
export type MergeLane = { rows: SortRow[]; received: number; ended: boolean };
export type MergeState = LessonState & {
  lanes: MergeLane[];
  building: SortRow[];
  returned: number;
  mergeEnded: boolean;
  sourceEnded: boolean[];
  skipped: number;
  delivered: number;
  pick?: { partition: number; tie: boolean };
};

/** Keep the WASM poll order across streams. The recorder sees batches, not
 * loser-tree decisions. Explain the recorded permutation one eligible head at
 * a time; never choose a new order for ties or predict a batch return. */
export function buildMergeRun(engine: DataFusion, config: MergeConfig) {
  const { partitions, direction, inputBatches, rowsPerBatch, fetch } = config;
  const { skip = 0 } = config;
  integer(partitions, "Partitions", 2, MAX_SORT_PARTITIONS);
  integer(skip, "Skip", 0, MAX_MERGE_ROWS);
  if (fetch !== null) integer(fetch, "Fetch", 1, MAX_MERGE_ROWS);
  const mergeFetch = fetch === null ? null : skip + fetch;
  const recording = engine(
    sortQuery(config) +
      (fetch === null ? "" : ` LIMIT ${fetch}`) +
      (skip ? ` OFFSET ${skip}` : ""),
    sortRecordingOptions(config),
  );
  const [source, sort, merge, root] = recording.nodes;
  const expr = sort?.sort?.exprs[0];
  if (
    recording.engineVersion !== "56.0.0" ||
    recording.nodes.length !== (skip ? 4 : 3) ||
    source.node !== 0 ||
    source.name !== "DataSourceExec" ||
    source.children.length ||
    source.partitions !== partitions ||
    sort.node !== 1 ||
    sort.name !== (fetch ? "SortExec(TopK)" : "SortExec") ||
    sort.children.length !== 1 ||
    sort.children[0] !== source.node ||
    sort.partitions !== partitions ||
    sort.sort?.exprs.length !== 1 ||
    sort.sort.fetch !== mergeFetch ||
    expr?.index !== 0 ||
    expr.name !== "k" ||
    expr.descending !== (direction === "desc") ||
    merge.node !== 2 ||
    merge.name !== "SortPreservingMergeExec" ||
    merge.children.length !== 1 ||
    merge.children[0] !== sort.node ||
    merge.partitions !== 1 ||
    merge.merge?.fetch !== mergeFetch ||
    (skip > 0 &&
      (root.node !== 3 ||
        root.name !== "GlobalLimitExec" ||
        root.children.length !== 1 ||
        root.children[0] !== merge.node ||
        root.partitions !== 1 ||
        root.limit?.skip !== skip ||
        root.limit.fetch !== fetch))
  )
    throw new Error(
      `Expected a DataFusion 56.0.0 sorted partition merge:\n${recording.plan}`,
    );
  const limit = root?.limit;

  const batches = sortFixture(inputBatches, rowsPerBatch);
  const fixture = batches.flat();
  const byValue = new Map(fixture.map((row) => [row.v, row]));
  const decode = ({ k, v }: RecordedRow) => {
    const row = byValue.get(v ?? "");
    if (!row || k !== (row.k === null ? null : String(row.k)))
      throw new Error(`Unknown merge row ${v}`);
    return row;
  };
  const expected = Math.min(mergeFetch ?? Infinity, fixture.length);
  const compare = (a: SortRow, b: SortRow) =>
    compareSortKeys(a.k, b.k, direction);
  const polls = completedPolls(recording);
  const failure = polls.find((p) => p.result === "error");
  if (failure) throw new Error(`DataFusion failed: ${failure.error}`);
  const order = polls
    .filter((p) => p.node === merge.node && p.result === "batch")
    .flatMap((p) => p.rows ?? [])
    .map(decode);
  if (order.length !== expected) throw new Error("Incomplete merge result");
  // A limited recording need not include every child's rows. Check the
  // cutoff against the supplied data too, without ordering tied values.
  if (mergeFetch && order.length === mergeFetch) {
    const selected = new Set(order);
    if (
      fixture.some(
        (r) => !selected.has(r) && compare(r, order[mergeFetch - 1]) < 0,
      )
    )
      throw new Error("Incorrect merge fetch boundary");
  }

  const state: MergeState = {
    status: "running",
    building: [],
    returned: 0,
    mergeEnded: false,
    sourceEnded: Array.from({ length: partitions }, () => false),
    skipped: 0,
    delivered: 0,
    lanes: Array.from({ length: partitions }, () => ({
      rows: [],
      received: 0,
      ended: false,
    })),
  };
  const initial = structuredClone(state);
  const events: LessonEvent<MergeState>[] = [];
  const sources = state.lanes.map((): MergeBatch[] => []);
  const inputs = state.lanes.map((): MergeBatch[] => []);
  const outputs: MergeBatch[] = [];
  const limitOutputs: MergeBatch[] = [];
  const seen = new Set<string>();
  const last: SortRow[] = [];
  let ticks = 0;
  // Integer tenths keep every step reachable by the shared slider.
  function record(
    kind: string,
    tenths: number,
    partition: number,
    rows: SortRow[] = [],
  ) {
    ticks += tenths;
    const time = ticks / 10;
    const ids = rows.map((r) => r.v);
    events.push({
      kind,
      at: time,
      partition,
      sequence: events.length + 1,
      ids,
      state: structuredClone(state),
    });
    return { at: time, ids, rows };
  }

  for (const poll of polls) {
    // Standalone playback starts at the sorted returns as before.
    if (!limit && poll.node === source.node) continue;
    const p = poll.partition;
    const lane = state.lanes[p];
    const limitPoll = poll.node === root?.node;
    if (
      state.status !== "running" ||
      !lane ||
      ((poll.node === merge.node || limitPoll) && p !== 0) ||
      (state.mergeEnded && !limitPoll)
    )
      throw new Error("Invalid merge poll");
    delete state.pick;
    if (poll.node === source.node) {
      const batch = batches[p + partitions * sources[p].length];
      if (state.sourceEnded[p])
        throw new Error(`Source already ended in P${p}`);
      if (poll.result === "end") {
        if (batch) throw new Error(`Incomplete sort source in P${p}`);
        state.sourceEnded[p] = true;
        record("source end", 4, p);
      } else {
        const rows = poll.rows?.map(decode);
        if (
          !batch ||
          !rows ||
          rows.length !== batch.length ||
          rows.some((row, i) => row !== batch[i])
        )
          throw new Error(`Unexpected sort source in P${p}`);
        sources[p].push(record("sort input", 10, p, rows));
      }
      continue;
    }

    // LimitStream consumes an entire skipped batch without returning one.
    // Otherwise its next return must be exactly the observed suffix, even on ties.
    const waiting = limit && state.returned > state.skipped + state.delivered;
    if (waiting && !limitPoll) throw new Error("Missing GlobalLimit return");
    if (limitPoll) {
      if (poll.result === "end") {
        if (
          waiting ||
          state.returned !== expected ||
          (!state.mergeEnded && state.delivered !== fetch)
        )
          throw new Error("Premature GlobalLimit end");
        state.status = "complete";
        record("limit end", 4, 0);
      } else {
        const rows = poll.rows?.map(decode);
        const start = state.skipped + state.delivered;
        if (
          !waiting ||
          !rows ||
          rows.length !== state.returned - start ||
          rows.some((row, i) => row !== order[start + i])
        )
          throw new Error("Invalid GlobalLimit batch");
        state.delivered += rows.length;
        limitOutputs.push(record("limit output", 10, 0, rows));
      }
    } else if (poll.node === sort.node) {
      if (
        (limit && !state.sourceEnded[p]) ||
        lane.ended ||
        lane.rows.length ||
        state.returned + state.building.length === mergeFetch ||
        state.building.length === rowsPerBatch
      )
        throw new Error(`Unexpected input poll in P${p}`);
      if (poll.result === "end") {
        lane.ended = true;
        record(limit ? "sort end" : "input end", 4, p);
      } else {
        if (!poll.rows) throw new Error("Missing merge input rows");
        const rows = poll.rows.map(decode);
        if (mergeFetch !== null && lane.received + rows.length > mergeFetch)
          throw new Error(`Exceeded TopK fetch in P${p}`);
        for (const row of rows) {
          if (
            seen.has(row.v) ||
            row.inputBatch % partitions !== p ||
            (last[p] && compare(last[p], row) > 0)
          )
            throw new Error(`Invalid sorted input in P${p}`);
          seen.add(row.v);
          last[p] = row;
        }
        lane.rows = [...rows];
        lane.received += rows.length;
        inputs[p].push(record(limit ? "sort output" : "input", 10, p, rows));
      }
    } else if (poll.node !== merge.node) {
      throw new Error("Unexpected merge plan node");
    } else if (poll.result === "end") {
      if (
        state.returned !== expected ||
        state.building.length ||
        (state.returned !== mergeFetch && !state.lanes.every((l) => l.ended))
      )
        throw new Error("Premature merge end");
      state.mergeEnded = true;
      if (!limit) state.status = "complete";
      record(limit ? "merge end" : "output end", 4, 0);
    } else {
      const rows = state.building;
      if (
        !rows.length ||
        rows.length !== poll.rows?.length ||
        rows.length !== Math.min(rowsPerBatch, expected - state.returned)
      )
        throw new Error("Invalid merge batch boundary");
      state.returned += rows.length;
      state.skipped = Math.min(skip, state.returned);
      state.building = [];
      outputs.push(record(limit ? "merge output" : "output", 10, 0, rows));
      // A nonempty suffix returns through GlobalLimit before another pick.
      if (limit && state.returned > skip) continue;
    }

    // Full batches and fetch return before refilling the winning cursor.
    // An empty batch is not EOF: keep waiting for a head or an explicit end.
    while (
      state.building.length < rowsPerBatch &&
      state.lanes.every((l) => l.ended || l.rows.length)
    ) {
      const next = order[state.returned + state.building.length];
      if (!next) break;
      const partition = next.inputBatch % partitions;
      const heads = state.lanes.flatMap((l) => l.rows.slice(0, 1));
      const winner = state.lanes[partition];
      if (winner.rows[0] !== next || heads.some((h) => compare(h, next) < 0))
        throw new Error(`Invalid merge winner ${next.v}`);
      state.pick = {
        partition,
        tie: heads.some((h) => h !== next && h.k === next.k),
      };
      winner.rows.shift();
      state.building.push(next);
      record("pick (inferred)", 6, partition, [next]);
    }
  }
  if (state.status !== "complete")
    throw new Error("Incomplete merge recording");
  return {
    config,
    mergeFetch,
    limit,
    version: recording.engineVersion,
    initial,
    events,
    time: ticks / 10,
    sources,
    inputs,
    outputs,
    limitOutputs,
  };
}

export type MergeRun = ReturnType<typeof buildMergeRun>;
