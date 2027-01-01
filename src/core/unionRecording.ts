import {
  completedPolls,
  type DataFusion,
  type DataFusionOptions,
  type DataFusionRecording,
  type DataFusionTable,
  type RecordedRow,
} from "./datafusionRecording.ts";
import { integer, type LessonEvent, type LessonState } from "./lessonTrace.ts";

export type UnionConfig = { inputA: number; inputB: number; inputC: number };
export const DEFAULT_UNION: UnionConfig = { inputA: 2, inputB: 1, inputC: 0 };

type UnionRow = { id: number; amount: number };
type UnionInputName = "A" | "B" | "C";
type UnionInputPlan = {
  index: number;
  name: UnionInputName;
  table: "a" | "b" | "c";
  partitions: number;
  outputStart: number;
};
type UnionLaneInfo = {
  outputPartition: number;
  inputIndex: number;
  inputName: UnionInputName;
  inputPartition: number;
};

export type UnionBatch = {
  at: number;
  outputPartition: number;
  inputIndex: number;
  inputName: UnionInputName;
  inputPartition: number;
  number: number;
  rows: UnionRow[];
  ids: string[];
};

export type UnionLaneState = {
  received: number;
  returned: number;
  current?: UnionBatch;
  inputEnded: boolean;
  ended: boolean;
};

export type UnionState = LessonState & { lanes: UnionLaneState[] };

const COLUMNS: DataFusionTable["columns"] = [
  { name: "id", type: "int32", nullable: false },
  { name: "amount", type: "int32", nullable: false },
];

const batch = (...ids: number[]): UnionRow[] =>
  ids.map((id) => ({ id, amount: id * 10 }));

const FIXTURE_PARTITIONS: Record<"a" | "b" | "c", UnionRow[][][]> = {
  a: [[batch(1, 2), batch(3)], [batch(4, 5)]],
  b: [[batch(10, 11, 12)], []],
  c: [[batch(20, 21)]],
};

export function unionQuery({ inputA, inputB, inputC }: UnionConfig) {
  integer(inputA, "Input A partitions", 1, 2);
  integer(inputB, "Input B partitions", 1, 2);
  integer(inputC, "Input C partitions", 0, 1);

  const selected: {
    name: UnionInputName;
    table: "a" | "b" | "c";
    count: number;
  }[] = [
    { name: "A", table: "a", count: inputA },
    { name: "B", table: "b", count: inputB },
    ...(inputC > 0
      ? [{ name: "C" as const, table: "c" as const, count: inputC }]
      : []),
  ];

  const tables: Record<string, DataFusionTable> = {};
  const inputPlans: UnionInputPlan[] = [];
  const lanes: UnionLaneInfo[] = [];
  const supplied: UnionRow[][][] = [];

  for (const [index, { name, table, count }] of selected.entries()) {
    const partitions = FIXTURE_PARTITIONS[table].slice(0, count);
    tables[table] = { columns: COLUMNS, partitions };
    inputPlans.push({
      index,
      name,
      table,
      partitions: count,
      outputStart: lanes.length,
    });
    for (let local = 0; local < count; local++) {
      lanes.push({
        outputPartition: lanes.length,
        inputIndex: index,
        inputName: name,
        inputPartition: local,
      });
      supplied.push(partitions[local]);
    }
  }

  const sql = inputPlans
    .map(({ table }) => `SELECT id, amount FROM ${table}`)
    .join(" UNION ALL ");
  const options: DataFusionOptions = {
    targetPartitions: Math.max(4, lanes.length),
    batchSize: 4,
    tables,
  };
  return { sql, options, inputPlans, lanes, supplied };
}

function checkBatch(actual: RecordedRow[] | undefined, expected: UnionRow[]) {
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
    throw new Error("Unexpected union batch contents or boundary");
}

function assertUnionPlan(
  recording: DataFusionRecording,
  inputPlans: UnionInputPlan[],
  totalPartitions: number,
) {
  const childCount = inputPlans.length;
  const unionNode = recording.nodes[childCount];
  const valid =
    recording.engineVersion === "56.0.0" &&
    recording.nodes.length === childCount + 1 &&
    inputPlans.every((plan, i) => {
      const node = recording.nodes[i];
      return (
        node?.node === i &&
        node.name === "DataSourceExec" &&
        node.children.length === 0 &&
        node.partitions === plan.partitions
      );
    }) &&
    unionNode?.node === childCount &&
    unionNode.name === "UnionExec" &&
    unionNode.partitions === totalPartitions &&
    unionNode.children.length === childCount &&
    unionNode.children.every((child, i) => child === i);
  if (!valid)
    throw new Error(
      `Expected a DataFusion 56.0.0 UnionExec over ${childCount} DataSourceExec inputs:\n${recording.plan}`,
    );
}

export function buildUnionRun(engine: DataFusion, config: UnionConfig) {
  const { sql, options, inputPlans, lanes, supplied } = unionQuery(config);
  const recording = engine(sql, options);
  const unionNodeId = inputPlans.length;
  assertUnionPlan(recording, inputPlans, lanes.length);

  const polls = completedPolls(recording);
  for (const poll of polls) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    const node = recording.nodes[poll.node];
    if (!node || poll.partition < 0 || poll.partition >= node.partitions)
      throw new Error("Invalid union poll node or partition");
  }

  const inputs: UnionBatch[][] = lanes.map(() => []);
  const outputs: UnionBatch[][] = lanes.map(() => []);
  const emptyLane = (): UnionLaneState => ({
    received: 0,
    returned: 0,
    inputEnded: false,
    ended: false,
  });
  const initial: UnionState = {
    status: "running",
    lanes: lanes.map(emptyLane),
  };

  // Stagger independent lane clocks by 0.1u so concurrent progress stays visible
  // and every event is individually reachable on the playback slider.
  const steps: Omit<LessonEvent<UnionLaneState>, "sequence">[] = [];
  let matchedPolls = 0;

  for (const info of lanes) {
    const p = info.outputPartition;
    const lanePolls = polls.filter(
      (poll) =>
        (poll.node === info.inputIndex &&
          poll.partition === info.inputPartition) ||
        (poll.node === unionNodeId && poll.partition === p),
    );
    matchedPolls += lanePolls.length;

    const lane = emptyLane();
    const expected = supplied[p];
    const sourceTag = `${info.inputName}·P${info.inputPartition}`;
    let ticks = p;
    const record = (duration: number, kind: string, ids: string[] = []) => {
      ticks += duration;
      steps.push({
        at: ticks / 10,
        kind,
        partition: p,
        ids,
        state: structuredClone(lane),
      });
    };

    for (const poll of lanePolls) {
      if (lane.ended)
        throw new Error(`Unexpected union poll after end in P${p}`);
      if (poll.node === info.inputIndex) {
        if (lane.inputEnded || lane.current)
          throw new Error(`Unexpected union input read in P${p}`);
        if (poll.result === "end") {
          if (inputs[p].length !== expected.length)
            throw new Error(`Premature union input end in P${p}`);
          lane.inputEnded = true;
          record(5, "input end");
          continue;
        }
        const rows = expected[inputs[p].length];
        if (!rows) throw new Error(`Extra union input batch in P${p}`);
        checkBatch(poll.rows, rows);
        lane.received += rows.length;
        const nextBatch: UnionBatch = {
          at: (ticks + 10) / 10,
          outputPartition: p,
          inputIndex: info.inputIndex,
          inputName: info.inputName,
          inputPartition: info.inputPartition,
          number: inputs[p].length + 1,
          rows,
          ids: rows.map((r) => String(r.id)),
        };
        lane.current = nextBatch;
        inputs[p].push(nextBatch);
        record(10, `input from ${sourceTag}`, nextBatch.ids);
      } else if (poll.result === "end") {
        if (lane.current || !lane.inputEnded)
          throw new Error(`Premature union output end in P${p}`);
        lane.ended = true;
        record(5, "output end");
      } else {
        if (!lane.current)
          throw new Error(`Union output without input in P${p}`);
        checkBatch(poll.rows, lane.current.rows);
        lane.returned += lane.current.rows.length;
        const outputBatch: UnionBatch = {
          ...lane.current,
          at: (ticks + 10) / 10,
        };
        delete lane.current;
        outputs[p].push(outputBatch);
        record(10, `output from ${sourceTag}`, outputBatch.ids);
      }
    }
    if (!lane.inputEnded || !lane.ended)
      throw new Error(`Incomplete union recording in P${p}`);
  }

  if (matchedPolls !== polls.length)
    throw new Error("Unexpected extra polls in union recording");

  const laneStates = lanes.map(emptyLane);
  const events: LessonEvent<UnionState>[] = steps
    .sort((a, b) => a.at - b.at || a.partition - b.partition)
    .map((step, i) => {
      laneStates[step.partition] = step.state;
      return {
        ...step,
        sequence: i + 1,
        state: {
          lanes: laneStates.map((l) => structuredClone(l)),
          status: laneStates.every((l) => l.ended) ? "complete" : "running",
        },
      };
    });

  return {
    config,
    version: recording.engineVersion,
    sql,
    plan: recording.plan,
    inputPlans,
    lanes,
    initial,
    events,
    inputs,
    outputs,
    time: events.at(-1)!.at,
  };
}

export type UnionRun = ReturnType<typeof buildUnionRun>;
