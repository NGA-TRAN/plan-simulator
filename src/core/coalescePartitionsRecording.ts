import {
  completedPolls,
  type DataFusion,
  type DataFusionOptions,
  type RecordedRow,
} from "./datafusionRecording.ts";
import { integer, type LessonEvent, type LessonState } from "./lessonTrace.ts";

export type CoalesceConfig = { partitions: number; fetch: null | 4 | 5 };
export const DEFAULT_COALESCE: CoalesceConfig = { partitions: 3, fetch: null };
type Row = { id: number; amount: number };
export type CoalesceBatch = {
  at: number;
  source: number;
  number: number;
  rows: Row[];
  ids: string[];
};
export type CoalesceState = LessonState & {
  lanes: { received: number; ended: boolean }[];
  current?: CoalesceBatch;
  returned: number;
  notReturned: Row[];
};

// The window needs one stream without requiring an ordering. Stop the
// explanation at the gather, before the window adds its own column.
export function coalesceQuery({ partitions, fetch }: CoalesceConfig) {
  integer(partitions, "Partitions", 2, 4);
  if (fetch !== null && fetch !== 4 && fetch !== 5)
    throw new Error("Unsupported coalesce fetch");
  const sql =
    fetch === null
      ? "SELECT id, amount, row_number() OVER () AS r FROM t"
      : `SELECT id, amount FROM t LIMIT ${fetch}`;
  const batch = (...ids: number[]) =>
    ids.map((id) => ({ id, amount: id * 10 }));
  const inputs = [
    [batch(1, 2, 3), batch(4, 5)],
    [batch(6, 7), batch(8, 9, 10)],
    [batch(11)],
    [],
  ].slice(0, partitions);
  const options: DataFusionOptions = {
    targetPartitions: partitions,
    batchSize: 4,
    tables: {
      t: {
        columns: [
          { name: "id", type: "int32", nullable: false },
          { name: "amount", type: "int32", nullable: false },
        ],
        partitions: inputs,
      },
    },
  };
  return { sql, options, inputs };
}

function checkBatch(actual: RecordedRow[] | undefined, expected: Row[]) {
  if (
    !expected.length ||
    actual?.length !== expected.length ||
    expected.some(
      ({ id, amount }, i) =>
        actual[i].id !== String(id) ||
        actual[i].amount !== String(amount) ||
        Object.keys(actual[i]).length !== 2,
    )
  )
    throw new Error("Unexpected coalesce batch contents or boundary");
}

/** WASM select_all forwards one ready batch at a time. Native senders can
 * read ahead independently; this adapter is only for the browser recording. */
export function buildCoalesceRun(engine: DataFusion, config: CoalesceConfig) {
  const { partitions, fetch } = config;
  const { sql, options, inputs: supplied } = coalesceQuery(config);
  const recording = engine(sql, options);
  const names = ["DataSourceExec", "CoalescePartitionsExec"];
  if (fetch === null) names.push("BoundedWindowAggExec", "ProjectionExec");
  if (
    recording.engineVersion !== "56.0.0" ||
    recording.nodes.length !== names.length ||
    recording.nodes.some(
      (node, i) =>
        node.node !== i ||
        node.name !== names[i] ||
        node.partitions !== (i === 0 ? partitions : 1) ||
        node.children.length !== (i === 0 ? 0 : 1) ||
        (i > 0 && node.children[0] !== i - 1),
    )
  )
    throw new Error(
      `Expected a DataFusion 56.0.0 partition gather:\n${recording.plan}`,
    );

  const [source, gather] = recording.nodes;
  const state: CoalesceState = {
    status: "running",
    lanes: supplied.map(() => ({ received: 0, ended: false })),
    returned: 0,
    notReturned: [],
  };
  const initial = structuredClone(state);
  const inputs = supplied.map((): CoalesceBatch[] => []);
  const outputs: CoalesceBatch[] = [];
  const events: LessonEvent<CoalesceState>[] = [];
  let ticks = 0;
  const record = (kind: string, partition: number, batch?: CoalesceBatch) => {
    events.push({
      kind,
      partition,
      at: ticks / 10,
      sequence: events.length + 1,
      ids: batch?.ids ?? [],
      state: structuredClone(state),
    });
  };

  for (const poll of completedPolls(recording)) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    if (!recording.nodes[poll.node]) throw new Error("Unknown coalesce node");
    if (poll.node > gather.node) continue;
    // Integer tenths make every event reachable on the playback slider.
    ticks += poll.result === "batch" ? 10 : 4;
    const p = poll.partition;
    const lane = state.lanes[p];
    if (
      state.status !== "running" ||
      !lane ||
      (poll.node === gather.node && p !== 0)
    )
      throw new Error("Invalid coalesce poll");
    if (poll.node === source.node) {
      const next = inputs[p].length;
      if (lane.ended || state.current || state.notReturned.length)
        throw new Error(`Unexpected coalesce read in P${p}`);
      if (poll.result === "end") {
        if (next !== supplied[p].length)
          throw new Error(`Premature end in P${p}`);
        lane.ended = true;
        record("input end", p);
        continue;
      }
      const rows = supplied[p][next];
      if (!rows) throw new Error(`Extra batch in P${p}`);
      checkBatch(poll.rows, rows);
      lane.received += rows.length;
      const batch = {
        at: ticks / 10,
        source: p,
        number: next + 1,
        rows,
        ids: rows.map((r) => String(r.id)),
      };
      inputs[p].push(batch);
      // ObservedStream polls its child before checking an already met
      // fetch. An exact boundary can therefore have one extra input read.
      if (state.returned === fetch) {
        state.notReturned = rows;
        record("read after fetch", p, batch);
      } else {
        state.current = batch;
        record("input", p, batch);
      }
    } else if (poll.result === "end") {
      if (
        state.current ||
        (fetch === null
          ? !state.lanes.every((l) => l.ended)
          : state.returned !== fetch)
      )
        throw new Error("Premature coalesce output end");
      state.status = "complete";
      record("output end", 0);
    } else {
      const batch = state.current;
      if (!batch) throw new Error("Coalesce output without input");
      const rows =
        fetch === null
          ? batch.rows
          : batch.rows.slice(0, fetch - state.returned);
      checkBatch(poll.rows, rows);
      state.returned += rows.length;
      state.notReturned = batch.rows.slice(rows.length);
      delete state.current;
      const output = {
        ...batch,
        at: ticks / 10,
        rows,
        ids: batch.ids.slice(0, rows.length),
      };
      outputs.push(output);
      record(`output from P${batch.source}`, 0, output);
    }
  }
  if (state.status !== "complete")
    throw new Error("Incomplete coalesce recording");
  return {
    config,
    version: recording.engineVersion,
    sql,
    initial,
    events,
    inputs,
    outputs,
    time: ticks / 10,
  };
}

export type CoalesceRun = ReturnType<typeof buildCoalesceRun>;
