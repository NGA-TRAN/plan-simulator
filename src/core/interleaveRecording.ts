import {
  completedPolls,
  type DataFusion,
  type DataFusionOptions,
  type DataFusionRecording,
  type RecordedRow,
} from "./datafusionRecording.ts";
import {
  choice,
  integer,
  type LessonEvent,
  type LessonState,
} from "./lessonTrace.ts";

export const BRANCH_LABELS = ["A", "B", "C"] as const;

export type InterleaveMode = "interleave" | "union";
export type InterleaveConfig = {
  partitions: 2 | 3;
  inputs: 2 | 3;
  mode: InterleaveMode;
};
export const DEFAULT_INTERLEAVE: InterleaveConfig = {
  partitions: 3,
  inputs: 2,
  mode: "interleave",
};

export type InterleaveRow = { k: number; total: number };
export type InterleaveBatch = {
  at: number;
  branch: number;
  sourcePartition: number;
  outputPartition: number;
  number: number;
  rows: InterleaveRow[];
  ids: string[];
};
export type InterleaveContributor = {
  branch: number;
  sourcePartition: number;
};
export type BranchLaneState = {
  received: number;
  ended: boolean;
};
export type InterleaveLaneState = {
  branches: BranchLaneState[];
  current?: InterleaveBatch;
  returned: number;
  keys: number[];
  ended: boolean;
};
export type InterleaveState = LessonState & {
  lanes: InterleaveLaneState[];
};

const BRANCH_KEYS: readonly (readonly number[])[] = [
  [1, 2, 3, 4, 5, 6, 7, 8],
  [1, 2, 3, 4, 5, 6, 7, 8],
  [1, 2, 4, 6],
];
const BRANCH_OFFSETS = [10, 100, 200] as const;
const TABLE_NAMES = ["a", "b", "c"] as const;

export function interleaveQuery(config: InterleaveConfig) {
  const { partitions, inputs, mode } = config;
  integer(partitions, "Partitions", 2, 3);
  integer(inputs, "Inputs", 2, 3);
  choice(mode, ["interleave", "union"], "operator mode");

  const tables: NonNullable<DataFusionOptions["tables"]> = {};
  const branches: string[] = [];
  for (let i = 0; i < inputs; i++) {
    const name = TABLE_NAMES[i];
    const offset = BRANCH_OFFSETS[i];
    const rows = BRANCH_KEYS[i].map((k) => ({ k, v: offset + k }));
    const mid = Math.ceil(rows.length / 2);
    tables[name] = {
      columns: [
        { name: "k", type: "int32", nullable: false },
        { name: "v", type: "int32", nullable: false },
      ],
      partitions: [[rows.slice(0, mid)], [rows.slice(mid)]],
    };
    branches.push(`SELECT k, SUM(v) AS total FROM ${name} GROUP BY k`);
  }

  const sql = branches.join(" UNION ALL ");
  const options: DataFusionOptions = {
    targetPartitions: partitions,
    batchSize: 2,
    tables,
    config: {
      "datafusion.optimizer.prefer_existing_union":
        mode === "union" ? "true" : "false",
    },
  };
  return { sql, options };
}

function parseRows(rows: RecordedRow[] | undefined): InterleaveRow[] {
  if (!rows?.length) throw new Error("Expected a non-empty interleave batch");
  return rows.map((row) => {
    const keys = Object.keys(row);
    if (keys.length !== 2 || row.k == null || row.total == null)
      throw new Error("Unexpected interleave batch schema");
    const k = Number(row.k);
    const total = Number(row.total);
    if (!Number.isSafeInteger(k) || !Number.isSafeInteger(total))
      throw new Error("Unexpected interleave row values");
    return { k, total };
  });
}

function checkSameRows(actual: InterleaveRow[], expected: InterleaveRow[]) {
  if (
    actual.length !== expected.length ||
    expected.some(
      (row, i) => actual[i].k !== row.k || actual[i].total !== row.total,
    )
  )
    throw new Error("Output batch does not match received input batch");
}

function subtreeHasHashRepartition(
  recording: DataFusionRecording,
  startNode: number,
  partitions: number,
): boolean {
  const stack = [startNode];
  const visited = new Set<number>();
  const needle = `Hash([k@0], ${partitions})`;
  while (stack.length) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = recording.nodes[id];
    if (!node) throw new Error(`Unknown plan node ${id}`);
    if (node.name === "RepartitionExec" && node.display.includes(needle))
      return true;
    for (const child of node.children) stack.push(child);
  }
  return false;
}

function expectedBranchRows(branch: number): Map<number, number> {
  const map = new Map<number, number>();
  const offset = BRANCH_OFFSETS[branch];
  for (const k of BRANCH_KEYS[branch]) map.set(k, offset + k);
  return map;
}

export function buildInterleaveRun(
  engine: DataFusion,
  config: InterleaveConfig,
) {
  const { partitions, inputs, mode } = config;
  const { sql, options } = interleaveQuery(config);
  const recording = engine(sql, options);
  const operator = mode === "interleave" ? "InterleaveExec" : "UnionExec";
  const outputPartitions =
    mode === "interleave" ? partitions : inputs * partitions;
  const root = recording.nodes.at(-1);

  if (
    recording.engineVersion !== "56.0.0" ||
    !root ||
    root.name !== operator ||
    root.partitions !== outputPartitions ||
    root.children.length !== inputs
  ) {
    throw new Error(
      `Expected DataFusion 56.0.0 ${operator} with ${inputs} inputs and ${outputPartitions} output partitions:\n${recording.plan}`,
    );
  }

  for (const childId of root.children) {
    const child = recording.nodes[childId];
    if (
      !child ||
      child.partitions !== partitions ||
      !subtreeHasHashRepartition(recording, childId, partitions)
    ) {
      throw new Error(
        `Expected each ${operator} child to have Hash([k@0], ${partitions}) partitioning:\n${recording.plan}`,
      );
    }
  }

  const polls = completedPolls(recording);
  for (const poll of polls) {
    if (poll.result === "error")
      throw new Error(`DataFusion failed: ${poll.error}`);
    if (!recording.nodes[poll.node])
      throw new Error(`Unknown node in recording: ${poll.node}`);
  }

  const contributors: InterleaveContributor[][] = Array.from(
    { length: outputPartitions },
    (_, outP) =>
      mode === "interleave"
        ? Array.from({ length: inputs }, (_, branch) => ({
            branch,
            sourcePartition: outP,
          }))
        : [
            {
              branch: Math.floor(outP / partitions),
              sourcePartition: outP % partitions,
            },
          ],
  );

  const initial: InterleaveState = {
    status: "running",
    lanes: contributors.map((list) => ({
      branches: list.map(() => ({ received: 0, ended: false })),
      returned: 0,
      keys: [],
      ended: false,
    })),
  };

  const inputBatches = contributors.map((): InterleaveBatch[] => []);
  const outputBatches = contributors.map((): InterleaveBatch[] => []);
  const branchSeen = Array.from(
    { length: inputs },
    () => new Map<number, number>(),
  );

  type LaneStep = Omit<LessonEvent<InterleaveLaneState>, "sequence">;
  const steps: LaneStep[] = [];

  for (let outP = 0; outP < outputPartitions; outP++) {
    const laneContributors = contributors[outP];
    const lane = structuredClone(initial.lanes[outP]);
    const branchBatchCount = laneContributors.map(() => 0);
    let ticks = outP;

    const record = (
      duration: number,
      kind: string,
      ids: string[] = [],
    ): number => {
      ticks += duration;
      steps.push({
        at: ticks / 10,
        kind,
        partition: outP,
        ids,
        state: structuredClone(lane),
      });
      return ticks / 10;
    };

    const contributorIndex = (node: number, partition: number) =>
      laneContributors.findIndex(
        (c) =>
          root.children[c.branch] === node && c.sourcePartition === partition,
      );

    const lanePolls = polls.filter(
      (poll) =>
        (poll.node === root.node && poll.partition === outP) ||
        contributorIndex(poll.node, poll.partition) !== -1,
    );

    for (const poll of lanePolls) {
      if (lane.ended) throw new Error(`Poll after output end in P${outP}`);

      if (poll.node === root.node) {
        if (poll.result === "end") {
          if (lane.current || !lane.branches.every((b) => b.ended))
            throw new Error(`Premature output end in P${outP}`);
          lane.ended = true;
          record(5, "output end");
          continue;
        }
        const current = lane.current;
        if (!current) throw new Error(`Output batch without input in P${outP}`);
        const rows = parseRows(poll.rows);
        checkSameRows(rows, current.rows);
        lane.returned += rows.length;
        for (const row of rows) {
          if (!lane.keys.includes(row.k)) lane.keys.push(row.k);
        }
        lane.keys.sort((a, b) => a - b);
        delete lane.current;
        const at = record(
          10,
          `output from ${BRANCH_LABELS[current.branch]}`,
          current.ids,
        );
        outputBatches[outP].push({ ...current, at });
      } else {
        const ci = contributorIndex(poll.node, poll.partition);
        const { branch, sourcePartition } = laneContributors[ci];
        const branchState = lane.branches[ci];
        if (branchState.ended || lane.current)
          throw new Error(
            `Unexpected input poll for branch ${BRANCH_LABELS[branch]} in P${outP}`,
          );
        if (poll.result === "end") {
          branchState.ended = true;
          record(5, `input ${BRANCH_LABELS[branch]} end`);
          continue;
        }
        const rows = parseRows(poll.rows);
        const expected = expectedBranchRows(branch);
        for (const row of rows) {
          if (expected.get(row.k) !== row.total)
            throw new Error(
              `Unexpected row (${row.k}, ${row.total}) in branch ${BRANCH_LABELS[branch]}`,
            );
          if (branchSeen[branch].has(row.k))
            throw new Error(
              `Duplicate key ${row.k} in branch ${BRANCH_LABELS[branch]}`,
            );
          branchSeen[branch].set(row.k, row.total);
        }
        branchBatchCount[ci]++;
        branchState.received += rows.length;
        const ids = rows.map((r) => `${BRANCH_LABELS[branch]}-${r.k}`);
        const batch: InterleaveBatch = {
          at: (ticks + 10) / 10,
          branch,
          sourcePartition,
          outputPartition: outP,
          number: branchBatchCount[ci],
          rows,
          ids,
        };
        lane.current = batch;
        const at = record(10, `input from ${BRANCH_LABELS[branch]}`, ids);
        batch.at = at;
        inputBatches[outP].push(batch);
      }
    }

    if (!lane.ended)
      throw new Error(`Incomplete recording: P${outP} never ended`);
  }

  // Verify complete row conservation for every branch.
  for (let b = 0; b < inputs; b++) {
    const expected = expectedBranchRows(b);
    if (branchSeen[b].size !== expected.size)
      throw new Error(
        `Missing rows in branch ${BRANCH_LABELS[b]}: got ${branchSeen[b].size}, expected ${expected.size}`,
      );
  }

  const lanes = structuredClone(initial.lanes);
  const events: LessonEvent<InterleaveState>[] = steps
    .sort((a, b) => a.at - b.at || a.partition - b.partition)
    .map((step, i) => {
      lanes[step.partition] = step.state;
      const done = lanes.every((l) => l.ended);
      return {
        ...step,
        sequence: i + 1,
        state: {
          lanes: structuredClone(lanes),
          status: done ? "complete" : "running",
        },
      };
    });

  return {
    config,
    operator,
    version: recording.engineVersion,
    sql,
    plan: recording.plan,
    outputPartitions,
    contributors,
    initial,
    inputs: inputBatches,
    outputs: outputBatches,
    events,
    time: events.at(-1)!.at,
  };
}

export type InterleaveRun = ReturnType<typeof buildInterleaveRun>;
