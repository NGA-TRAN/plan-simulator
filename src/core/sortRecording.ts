import { completedPolls, nodeNamed } from "./datafusionRecording.ts";
import type {
  DataFusion,
  DataFusionOptions,
  DataFusionRecording,
  RecordedRow,
} from "./datafusionRecording.ts";
import { choice, integer, type LessonEvent } from "./lessonTrace.ts";
import { planRunFromTimeline, type PlanStep } from "./recordingRun.ts";
import { recordingTimes } from "./recordingTimeline.ts";
import {
  compareSortKeys,
  DEFAULT_SORT,
  MAX_SORT_INPUT_BATCHES,
  MAX_SORT_ROWS_PER_BATCH,
  SORT_DIRECTIONS,
  sortFixture,
} from "./sort.ts";
import type { SortConfig, SortMachine, SortRow, SortState } from "./sort.ts";
import { compareRecordedKeys, inferTopK, TOP_K_ROW_TICKS } from "./topK.ts";

/** Single-partition oracle used to check the pinned native fixtures. */
export type SortRun = Pick<
  SortMachine,
  "config" | "inputs" | "initial" | "events" | "time"
>;

export type SortLessonConfig = SortConfig & {
  partitions: number;
  fetch?: number | null;
  inputOrdered?: boolean;
};
export const DEFAULT_SORT_LESSON: SortLessonConfig = {
  ...DEFAULT_SORT,
  partitions: 2,
};
export const MAX_SORT_PARTITIONS = 4;

/** The SQL the lesson runs over table `t` (columns k, v) for these settings. */
export const sortQuery = (config: SortConfig) =>
  `SELECT k, v FROM t ORDER BY k ${config.direction.toUpperCase()}`;

type InputConfig = SortConfig & { partitions?: number; inputOrdered?: boolean };

/** Same rows per partition in both examples. B labels identify the actual
 * source batches, so assign them after packing the ordered fixture. */
function sortInputs(config: InputConfig) {
  const { partitions = 1 } = config;
  integer(partitions, "Partitions", 1, MAX_SORT_PARTITIONS);
  choice(config.direction, SORT_DIRECTIONS, "sort direction");
  const batches = sortFixture(config.inputBatches, config.rowsPerBatch);
  return Array.from({ length: partitions }, (_, p) => {
    const local = batches.filter((_, b) => b % partitions === p);
    if (!config.inputOrdered) return local;
    const rows = local
      .flat()
      .sort((a, b) => compareSortKeys(a.k, b.k, config.direction));
    return local.map((batch, b) =>
      batch.map(({ inputBatch }, i) => ({
        ...rows[b * config.rowsPerBatch + i],
        inputBatch,
      })),
    );
  });
}

/** The lesson's input as DataFusion options: table `t` and its batch size. */
export const sortRecordingOptions = (
  config: InputConfig,
  inputs = sortInputs(config),
): DataFusionOptions => {
  return {
    targetPartitions: inputs.length,
    batchSize: config.rowsPerBatch,
    ...(config.inputOrdered && { drainSort: true, orderedSortInput: true }),
    tables: {
      t: {
        columns: [
          { name: "k", type: "int32" },
          { name: "v", type: "utf8", nullable: false },
        ],
        partitions: inputs.map((part) =>
          part.map((batch) => batch.map(({ k, v }) => ({ k, v }))),
        ),
      },
    },
  };
};

/** Teaching spacing: an input batch takes 2 units, the end of input (and the
 * sort) 1, each sorted batch 1, the end of output 0.1. Other events take no time.
 */
const sortSpacing =
  (source: number, sort: number) =>
  (event: DataFusionRecording["events"][number]) => {
    if (event.event !== "poll" || event.result === "pending") return 0;
    if (event.node === source) return event.result === "batch" ? 2 : 1;
    if (event.node === sort) return event.result === "batch" ? 1 : 0.1;
    return 0;
  };

/** Full sorts have independent teaching clocks. TopK shares a filter between
 * partitions, so keep the recorded order and leave room for row decisions. */
export function buildSortRun(engine: DataFusion, config: SortLessonConfig) {
  const {
    partitions,
    fetch = null,
    direction,
    rowsPerBatch,
    inputOrdered = false,
  } = config;
  if (fetch !== null)
    integer(
      fetch,
      "Fetch",
      1,
      MAX_SORT_INPUT_BATCHES * MAX_SORT_ROWS_PER_BATCH,
    );
  const fixture = sortInputs(config);
  const options = sortRecordingOptions(config, fixture);
  const useTopK = fetch !== null && !inputOrdered;
  // A limited merge can stop before a child's last batch or EOF. Record
  // the actual local streams to completion instead of inventing either.
  if (fetch !== null && partitions > 1) options.drainSort = true;
  const recording = engine(
    sortQuery(config) + (fetch === null ? "" : ` LIMIT ${fetch}`),
    options,
  );
  const [source, sort, merge] = recording.nodes;
  const expr = sort?.sort?.exprs[0];
  if (
    recording.engineVersion !== "56.0.0" ||
    recording.nodes.length !==
      (partitions === 1 || options.drainSort ? 2 : 3) ||
    source.name !== "DataSourceExec" ||
    source.children.length ||
    source.node !== 0 ||
    source.partitions !== partitions ||
    sort.name !== (fetch === null ? "SortExec" : "SortExec(TopK)") ||
    sort.sort?.fetch !== fetch ||
    (sort.sort.inputOrdered ?? false) !== inputOrdered ||
    sort.sort.exprs.length !== 1 ||
    expr?.index !== 0 ||
    expr.name !== "k" ||
    expr.descending !== (direction === "desc") ||
    sort.node !== 1 ||
    sort.partitions !== partitions ||
    sort.children.length !== 1 ||
    sort.children[0] !== source.node ||
    (merge &&
      (merge.name !== "SortPreservingMergeExec" ||
        merge.node !== 2 ||
        merge.partitions !== 1 ||
        merge.children.length !== 1 ||
        merge.children[0] !== sort.node))
  )
    throw new Error(
      `Expected a partition-local SortExec above DataSourceExec:\n${recording.plan}`,
    );

  const spacing = sortSpacing(source.node, sort.node);
  const failure = completedPolls(recording).find(
    (poll) => poll.result === "error",
  );
  if (failure) throw new Error(`DataFusion failed: ${failure.error}`);
  const timeline: (PlanStep & { event: { partition: number } })[] = [];
  const clocks = Array.from({ length: partitions }, () => ({
    at: 0,
    inputEnded: false,
    forwarding: false,
    returned: 0,
    ended: false,
  }));
  let ticks = 0;
  for (const event of recording.events) {
    if (!("partition" in event) || event.node === merge?.node) continue;
    const p = event.partition;
    const clock = clocks[p];
    if (!clock || (event.node !== source.node && event.node !== sort.node))
      throw new Error(`Unexpected SortExec stream in P${p}`);
    if (event.event === "execute") {
      timeline.push({ event, at: useTopK ? ticks / 10 : clock.at });
      continue;
    }
    if (event.event !== "poll" || event.result === "pending") continue;
    const expectSort =
      clock.inputEnded || clock.forwarding || clock.returned === fetch;
    if (clock.ended || event.node !== (expectSort ? sort.node : source.node))
      throw new Error(`Unexpected SortExec poll in P${p}`);
    if (inputOrdered) {
      if (event.node === source.node)
        clock.forwarding = event.result === "batch";
      else {
        if (clock.forwarding !== (event.result === "batch"))
          throw new Error(
            `Expected one ordered return per input batch in P${p}`,
          );
        clock.forwarding = false;
        clock.returned += event.rows?.length ?? 0;
      }
    }
    if (event.result === "end") {
      if (event.node === source.node) clock.inputEnded = true;
      else clock.ended = true;
    }
    if (!useTopK) {
      // A forwarded batch returns in the same poll. No sort/hold step.
      if (!inputOrdered || event.node === source.node || event.result === "end")
        clock.at += spacing(event);
    } else {
      ticks += event.node === source.node ? 10 : spacing(event) * 10;
      clock.at = ticks / 10;
      if (event.node === source.node && event.result === "batch")
        ticks += (event.rows?.length ?? 0) * TOP_K_ROW_TICKS;
    }
    timeline.push({ at: clock.at, event });
  }
  clocks.forEach(({ ended }, p) => {
    if (!ended) throw new Error(`Incomplete SortExec recording in P${p}`);
  });
  const run = planRunFromTimeline(
    { nodes: [source, sort], plan: recording.plan },
    timeline.sort(
      (a, b) => a.at - b.at || a.event.partition - b.event.partition,
    ),
  );
  const topK = useTopK ? inferTopK(run, fetch, direction) : null;
  const lanes = Array.from({ length: partitions }, (_, p) => {
    const batches = run.flights
      .filter((f) => f.partition === p)
      .map((f) => ({
        ...f,
        ids: f.rows.map((r) => {
          if (!r.v) throw new Error("Missing sort row identity");
          return r.v;
        }),
      }));
    const input = batches.filter((f) => f.to === sort.node);
    const output = batches.filter((f) => f.from === sort.node);
    const supplied = fixture[p];
    const expectedReads =
      inputOrdered && fetch !== null
        ? Math.min(supplied.length, Math.ceil(fetch / rowsPerBatch))
        : supplied.length;
    if (input.length !== expectedReads)
      throw new Error(`Missing or extra input batch in P${p}`);
    const batchByValue = new Map<string, number>();
    const byValue = new Map<string, RecordedRow>();
    input.forEach(({ rows }, b) => {
      if (rows.length !== rowsPerBatch)
        throw new Error(`Unexpected input batch size in P${p}`);
      rows.forEach((row, i) => {
        const { v, k } = supplied[b][i];
        if (row.v !== v || row.k !== (k === null ? null : String(k)))
          throw new Error(`Unexpected sort input ${row.v} in P${p}`);
        batchByValue.set(v, supplied[b][i].inputBatch + 1);
        byValue.set(v, row);
      });
    });
    const sortAt = run.events.find(
      (e) =>
        e.state.nodes[inputOrdered ? sort.node : source.node].endedPartitions[
          p
        ],
    )!.at;
    if (inputOrdered) {
      const expected = input.flatMap((b) => b.ids).slice(0, fetch ?? undefined);
      const actual = output.flatMap((b) => b.ids);
      if (
        actual.length !== expected.length ||
        actual.some((id, i) => id !== expected[i])
      )
        throw new Error(`Unexpected ordered prefix in P${p}`);
    }
    // The fixture's v is unique even for ties. Use the recorded return order,
    // never a second sort in the presenter, to place and release buffered rows.
    const sorted = new Map<string, { slot: number; emittedAt: number }>();
    let previous: RecordedRow | undefined;
    for (const batch of output) {
      if (
        !batch.rows.length ||
        batch.rows.length > rowsPerBatch ||
        (batch !== output.at(-1) && batch.rows.length !== rowsPerBatch)
      )
        throw new Error(`Unexpected sorted batch size in P${p}`);
      for (const row of batch.rows) {
        const id = row.v!;
        if (
          !byValue.has(id) ||
          byValue.get(id)?.k !== row.k ||
          sorted.has(id) ||
          (previous && compareRecordedKeys(previous, row, direction) > 0)
        )
          throw new Error(`Unexpected sorted row ${id} in P${p}`);
        sorted.set(id, { slot: sorted.size, emittedAt: batch.at });
        previous = row;
      }
    }
    if (fetch === null && sorted.size !== batchByValue.size)
      throw new Error(`Missing sorted rows in P${p}`);
    return {
      input,
      output,
      inputOrdered,
      unrequested: supplied.length - input.length,
      sortAt,
      batchByValue,
      sorted,
      decisions: topK?.decisions[p] ?? [],
    };
  });
  return {
    ...run,
    events: topK?.events ?? run.events,
    fetch,
    inputOrdered,
    lanes,
    version: recording.engineVersion,
  };
}

export type SortLessonRun = ReturnType<typeof buildSortRun>;

/** For TopK count candidates, never all rows of a partly processed batch.
 * After input ends use only recorded return slots, including for tied keys. */
export function sortBufferAt(
  lane: SortLessonRun["lanes"][number],
  time: number,
) {
  if (lane.inputOrdered)
    return { latest: undefined, rows: [], held: 0, peak: 0 };
  const latest = lane.decisions
    .filter((decision) => decision.at <= time)
    .at(-1);
  const rows = lane.decisions.length
    ? (latest?.candidates ?? [])
    : lane.input
        .filter((batch) => batch.at <= time)
        .flatMap((batch) => batch.rows);
  const returned = lane.output
    .filter((batch) => batch.at <= time)
    .reduce((n, batch) => n + batch.rows.length, 0);
  // Candidate counts grow until K, then replacements keep the same size.
  return { latest, rows, held: rows.length - returned, peak: rows.length };
}

/**
 * Turns a recorded `SortExec` over `DataSourceExec` run into the lesson's run.
 *
 * Measured: which input batch arrives, when the input ends, and each output
 * batch with its rows in DataFusion's order. Deduced: the buffer holds every
 * input row seen so far, and once the input ends it holds the rows in the order
 * DataFusion then returns them. Times come from `sortSpacing`.
 */
export function sortRunFromRecording(
  config: SortConfig,
  recording: DataFusionRecording,
): SortRun {
  if (recording.nodes.length !== 2)
    throw new Error(
      `Expected SortExec over DataSourceExec, got:\n${recording.plan}`,
    );
  const source = nodeNamed(recording, "DataSourceExec");
  const sort = nodeNamed(recording, "SortExec");
  const inputs = sortFixture(config.inputBatches, config.rowsPerBatch);
  const rowsByValue = new Map(inputs.flat().map((row) => [row.v, row]));
  const lessonRows = (rows: RecordedRow[] = []): SortRow[] =>
    rows.map((recorded) => {
      const row = rowsByValue.get(recorded.v ?? "");
      if (!row) throw new Error(`Recorded row ${recorded.v} is not an input`);
      return row;
    });
  const polls = completedPolls(recording);
  const times = recordingTimes(recording.events, sortSpacing(source, sort));
  const timeOf = (poll: (typeof polls)[number]) =>
    times[recording.events.indexOf(poll)];
  const sortedRows = polls
    .filter((poll) => poll.node === sort && poll.result === "batch")
    .flatMap((poll) => lessonRows(poll.rows));

  const initial: SortState = {
    status: "running",
    consumedBatches: 0,
    inputEnded: false,
    bufferedRows: [],
    sorted: false,
    outputs: [],
  };
  const state = structuredClone(initial);
  const events: LessonEvent<SortState>[] = [];
  const record = (at: number, kind: string, ids: string[] = []) =>
    events.push({
      at,
      sequence: events.length + 1,
      kind,
      partition: 0,
      ids,
      state: structuredClone(state),
    });
  const ids = (rows: SortRow[]) => rows.map((row) => row.id);

  for (const poll of polls) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    if (state.status === "complete") break;
    const rows = lessonRows(poll.rows);
    if (poll.node === source && poll.result === "batch") {
      state.consumedBatches++;
      state.bufferedRows.push(...rows);
      record(timeOf(poll), "input", ids(rows));
    } else if (poll.node === source) {
      state.inputEnded = true;
      record(timeOf(poll), "input-end");
      if (!state.bufferedRows.length) {
        state.status = "complete";
        record(timeOf(poll), "complete");
        continue;
      }
      state.bufferedRows = [...sortedRows];
      state.sorted = true;
      record(timeOf(poll), "sort", ids(state.bufferedRows));
    } else if (poll.node === sort && poll.result === "batch") {
      state.bufferedRows.splice(0, rows.length);
      state.outputs.push({ id: `S${state.outputs.length + 1}`, rows });
      record(timeOf(poll), "output", ids(rows));
    } else if (poll.node === sort) {
      state.status = "complete";
      record(timeOf(poll), "complete");
    }
  }
  if (state.status !== "complete")
    throw new Error("The recording ended before SortExec finished");
  return {
    config: { ...config },
    inputs,
    initial,
    events,
    time: events.at(-1)!.at,
  };
}
