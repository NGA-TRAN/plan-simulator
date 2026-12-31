import { nodeNamed } from "./datafusionRecording.ts";
import type {
  DataFusion,
  DataFusionTable,
  RecordedRow,
} from "./datafusionRecording.ts";
import { HashJoinMachine, joinFixture } from "./hashJoin.ts";
import type { JoinConfig, JoinedRow, JoinRow, JoinType } from "./hashJoin.ts";
import { runLesson } from "./lessonTrace.ts";
import { partitionedJoinOptions } from "./planJoin.ts";
import { planRunFromRecording } from "./recordingRun.ts";

export type HashJoinRun = Pick<
  HashJoinMachine,
  "config" | "left" | "right" | "initial" | "events" | "time"
>;

// Give fields unique names at the physical join boundary. Aliasing only the
// final projection would lose one side in the recorder's name-keyed JSON.
const table = (rows: JoinRow[], side: "l" | "r"): DataFusionTable => ({
  columns: [
    { name: `${side}id`, type: "utf8", nullable: false },
    { name: `${side}key`, type: "utf8", nullable: true },
    { name: `${side}value`, type: "int64", nullable: false },
  ],
  batches: rows.map(({ id, key, value }) => [
    { [`${side}id`]: id, [`${side}key`]: key, [`${side}value`]: value },
  ]),
});

/** IDs distinguish equal-valued rows for playback; they are not visible columns. */
export const hashJoinQuery = (type: JoinType, nullsEqual: boolean): string => {
  const on = nullsEqual ? "lkey IS NOT DISTINCT FROM rkey" : "lkey = rkey";
  const left = "lid, lkey, lvalue";
  const right = "rid, rkey, rvalue";
  const columns = type.startsWith("left-")
    ? left
    : type.startsWith("right-")
      ? right
      : `${left}, ${right}`;
  const join = type.replace("-", " ").toUpperCase();
  return `SELECT ${columns} FROM l ${join} JOIN r ON ${on}`;
};

const readSide = (row: RecordedRow, side: "l" | "r"): JoinRow | null => {
  const id = row[`${side}id`];
  const key = row[`${side}key`];
  const value = row[`${side}value`];
  // An unprojected semi/anti side or a NULL-padded outer side has no row.
  if (id == null && key == null && value == null) return null;
  if (
    !id ||
    key === undefined ||
    value == null ||
    !Number.isSafeInteger(Number(value))
  )
    throw new Error(`DataFusion join mismatch: invalid ${side} payload`);
  return { id, key, value: Number(value) };
};

const sameRow = (a: JoinRow | null, b: JoinRow | null) =>
  a?.id === b?.id && a?.key === b?.key && a?.value === b?.value;

/**
 * One query, two clocks. The recording owns physical partitioning and batch
 * order. The teaching trace illustrates the requested layout, even when the
 * optimizer swaps inputs or chooses another mode. Compare rows across the
 * entire result, never by teaching partition.
 */
export function hashJoinRunFromDataFusion(
  dataFusion: DataFusion,
  config: JoinConfig,
) {
  const model = runLesson(new HashJoinMachine(config));
  if (model.state.status !== "complete")
    throw new Error(model.state.error ?? "Join simulation failed");
  const { left, right, initial, events, time } = model;
  const sql = hashJoinQuery(config.type, config.nullsEqual);
  const inputs = joinFixture(config);
  const recording = dataFusion(sql, {
    targetPartitions: config.partitions,
    batchSize: config.outputBatchSize,
    config:
      config.mode === "partitioned" && config.partitions > 1
        ? partitionedJoinOptions
        : undefined,
    tables: { l: table(inputs.left, "l"), r: table(inputs.right, "r") },
  });
  const plan = planRunFromRecording(recording);
  const join = plan.nodes[nodeNamed(recording, "HashJoinExec")];
  const measured = new Map<string, JoinedRow>();
  for (const row of plan.resultRows) {
    const l = readSide(row, "l");
    const r = readSide(row, "r");
    const id = `${l?.id ?? "-"}|${r?.id ?? "-"}`;
    // Each fixture ID is unique, even when multiple rows share a key.
    if (measured.has(id))
      throw new Error(`DataFusion join mismatch: duplicate ${id}`);
    measured.set(id, { id, left: l, right: r });
  }

  const expected = model.state.outputs.flat();
  if (expected.length !== measured.size)
    throw new Error(
      `DataFusion join mismatch: expected ${expected.length} rows, got ${measured.size}`,
    );
  for (const row of expected) {
    const actual = measured.get(row.id);
    if (
      !actual ||
      !sameRow(row.left, actual.left) ||
      !sameRow(row.right, actual.right)
    )
      throw new Error(`DataFusion join mismatch: ${row.id}`);
  }

  // Reveal the verified SQL rows in the model's stable per-probe order.
  const verified = (parts: JoinedRow[][]) =>
    parts.map((part) => part.map((row) => measured.get(row.id)!));
  for (const { state } of events) {
    state.buffered = verified(state.buffered);
    state.outputs = verified(state.outputs);
  }
  return {
    config: model.config,
    left,
    right,
    initial,
    events,
    time,
    plan,
    join,
  };
}
