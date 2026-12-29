import {
  completedPolls,
  type DataFusion,
  type DataFusionOptions,
  type RecordedRow,
} from "./datafusionRecording.ts";
import {
  choice,
  integer,
  type LessonEvent,
  type LessonState,
} from "./lessonTrace.ts";

export type LimitConfig = {
  kind: "local" | "global";
  partitions: number;
  skip: number;
  fetch: number | null;
};
export const DEFAULT_LOCAL_LIMIT: LimitConfig = {
  kind: "local",
  partitions: 3,
  skip: 0,
  fetch: 2,
};
export const DEFAULT_GLOBAL_LIMIT: LimitConfig = {
  kind: "global",
  partitions: 1,
  skip: 1,
  fetch: 3,
};

export function limitQuery({ kind, partitions, skip, fetch }: LimitConfig) {
  choice(kind, ["local", "global"], "limit kind");
  integer(partitions, "Partitions", 1, kind === "local" ? 4 : 1);
  integer(skip, "Skip", 0, kind === "local" ? 0 : 24);
  if (fetch !== null) integer(fetch, "Fetch", 0, 24);
  else if (kind === "local") throw new Error("LocalLimitExec requires a fetch");

  const supplied = [
    [
      [7, 3, 5],
      [9, 1, 8],
      [4, 6],
    ],
    [[11], [12, 13, 14]],
    [[21, 22, 23, 24]],
    [],
  ].slice(0, partitions);
  // The SQL describes the child only. A SQL LIMIT may be optimized into
  // another operator, so the recorder constructs this physical node directly.
  const options: DataFusionOptions = {
    limitLesson: { kind, skip, fetch },
    targetPartitions: partitions,
    batchSize: 4,
    tables: {
      t: {
        columns: [
          { name: "id", type: "int32", nullable: false },
          { name: "amount", type: "int32", nullable: false },
        ],
        partitions: supplied.map((lane) =>
          lane.map((ids) => ids.map((id) => ({ id, amount: id * 10 }))),
        ),
      },
    },
  };
  return { sql: "SELECT id, amount FROM t", options, supplied };
}

export type LimitBatch = { at: number; number: number; ids: string[] };
type RowStatus = "Read" | "Skipped" | "Selected" | "Excluded" | "Returned";
export type LimitLane = {
  read: number;
  returned: number;
  skip: number;
  remaining: number | null;
  inputEnded: boolean;
  ended: boolean;
  rows: Partial<Record<string, RowStatus>>;
};
type LimitState = LessonState & { lanes: LimitLane[] };

function checkRows(rows: RecordedRow[] | undefined, ids: string[]) {
  if (
    !ids.length ||
    rows?.length !== ids.length ||
    rows.some(
      (row, i) =>
        row.id !== ids[i] ||
        row.amount !== String(Number(ids[i]) * 10) ||
        Object.keys(row).length !== 2,
    )
  )
    throw new Error("Unexpected limit batch contents or boundary");
}

export function buildLimitRun(engine: DataFusion, config: LimitConfig) {
  const { sql, options, supplied } = limitQuery(config);
  const recording = engine(sql, options);
  const { kind, partitions, skip, fetch } = config;
  const operator = kind === "local" ? "LocalLimitExec" : "GlobalLimitExec";
  const [source, limit] = recording.nodes;
  if (
    recording.engineVersion !== "56.0.0" ||
    recording.nodes.length !== 2 ||
    source.node !== 0 ||
    source.name !== "DataSourceExec" ||
    source.children.length ||
    source.partitions !== partitions ||
    limit.node !== 1 ||
    limit.name !== operator ||
    limit.partitions !== partitions ||
    limit.children.length !== 1 ||
    limit.children[0] !== source.node ||
    limit.limit?.skip !== skip ||
    limit.limit.fetch !== fetch
  )
    throw new Error(
      `Expected DataFusion 56 ${operator} over DataSourceExec:\n${recording.plan}`,
    );

  const polls = completedPolls(recording);
  for (const poll of polls) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    integer(poll.partition, "Limit partition", 0, partitions - 1);
    integer(poll.node, "Limit node", 0, 1);
  }
  const inputs = supplied.map((): LimitBatch[] => []);
  const outputs = supplied.map((): LimitBatch[] => []);
  const initial: LimitState = {
    status: "running",
    lanes: supplied.map(() => ({
      read: 0,
      returned: 0,
      skip,
      remaining: fetch,
      inputEnded: false,
      ended: false,
      rows: {},
    })),
  };
  // Preserve completed polls within each lane. Stagger the independent
  // teaching clocks slightly so each decision is reachable with Next event.
  const steps: Omit<LessonEvent<LimitLane>, "sequence">[] = [];
  for (const [p, batches] of supplied.entries()) {
    const lane = structuredClone(initial.lanes[p]);
    let ticks = p;
    const record = (duration: number, kind: string, ids: string[] = []) => {
      ticks += duration;
      steps.push({
        at: ticks / 10,
        kind,
        partition: p,
        ids,
        state: { ...lane, rows: { ...lane.rows } },
      });
      return ticks / 10;
    };
    let pending: string[] = [];
    let stopped = false;
    for (const poll of polls.filter((e) => e.partition === p)) {
      if (lane.ended) throw new Error("Limit poll after output end");
      if (poll.node === source.node) {
        if (pending.length || stopped || lane.inputEnded)
          throw new Error("Unexpected limit input read");
        if (poll.result === "end") {
          if (lane.read !== batches.length)
            throw new Error("Premature limit input end");
          lane.inputEnded = true;
          record(4, "input end");
          continue;
        }
        const ids = batches[lane.read]?.map(String);
        if (!ids) throw new Error("Extra limit input batch");
        checkRows(poll.rows, ids);
        lane.read++;
        for (const id of ids) lane.rows[id] = "Read";
        inputs[p].push({ ids, number: lane.read, at: record(12, "read", ids) });

        // Inferred from LimitStream::poll_and_skip and stream_limit. Even
        // fetch=0 can poll the child before checking the remaining fetch.
        const skipped = ids.slice(0, lane.skip);
        const rest = ids.slice(skipped.length);
        lane.skip -= skipped.length;
        pending = rest.slice(0, lane.remaining ?? rest.length);
        const excluded = rest.slice(pending.length);
        for (const id of skipped) lane.rows[id] = "Skipped";
        for (const id of pending) lane.rows[id] = "Selected";
        for (const id of excluded) lane.rows[id] = "Excluded";
        stopped = rest.length > 0 && pending.length === lane.remaining;
        record(
          8,
          `skip ${skipped.length}, select ${pending.length}, exclude ${excluded.length}`,
          ids,
        );
      } else if (poll.result === "batch") {
        checkRows(poll.rows, pending);
        for (const id of pending) lane.rows[id] = "Returned";
        lane.returned += pending.length;
        if (lane.remaining !== null) lane.remaining -= pending.length;
        outputs[p].push({
          ids: pending,
          number: lane.read,
          at: record(8, "return", pending),
        });
        pending = [];
      } else {
        if (pending.length || (!lane.inputEnded && !stopped))
          throw new Error("Premature limit output end");
        lane.ended = true;
        record(4, "output end");
      }
    }
    if (!lane.ended) throw new Error(`Incomplete limit recording in P${p}`);
  }
  const lanes = [...initial.lanes];
  const events: LessonEvent<LimitState>[] = steps
    .sort((a, b) => a.at - b.at)
    .map((step, i) => {
      lanes[step.partition] = step.state;
      return {
        ...step,
        sequence: i + 1,
        state: {
          lanes: [...lanes],
          status: lanes.every((l) => l.ended) ? "complete" : "running",
        },
      };
    });
  return {
    operator,
    version: recording.engineVersion,
    config,
    initial,
    inputs,
    outputs,
    supplied,
    events,
    time: events.at(-1)!.at,
  };
}
export type LimitRun = ReturnType<typeof buildLimitRun>;
