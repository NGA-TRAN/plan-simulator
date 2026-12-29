/** Print native DF56 observations for review. Never update fixtures in tests. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  completedPolls,
  dataFusion,
  type DataFusionRecording,
  type RecordedRow,
} from "../../src/core/datafusionRecording.ts";
import { limitQuery, type LimitConfig } from "../../src/core/limitRecording.ts";
import {
  sortQuery,
  sortRecordingOptions,
} from "../../src/core/sortRecording.ts";

const binary =
  process.argv[2] ?? "datafusion-wasm/target/release/examples/native";
const native = dataFusion((sql, options) =>
  execFileSync(binary, [sql, options], { encoding: "utf8" }),
);

function observe(run: DataFusionRecording) {
  assert.equal(run.engineVersion, "56.0.0");
  const polls = completedPolls(run);
  for (const p of polls) assert.notEqual(p.result, "error", p.error);
  return (node: number, partition = 0) => {
    const lane = polls.filter(
      (p) => p.node === node && p.partition === partition,
    );
    const ended = lane.at(-1)?.result === "end";
    if (node === run.nodes.at(-1)!.node) assert.ok(ended, run.plan);
    return {
      ended,
      batches: lane.filter((p) => p.result === "batch").map((p) => p.rows!),
    };
  };
}

const ids = (rows: RecordedRow[]) =>
  rows.map(({ id, amount }) => {
    assert.equal(amount, String(Number(id) * 10));
    return Number(id);
  });

const cases: LimitConfig[] = [
  { kind: "local", partitions: 3, skip: 0, fetch: 2 },
  { kind: "local", partitions: 4, skip: 0, fetch: 0 },
  { kind: "local", partitions: 2, skip: 0, fetch: 3 },
  { kind: "local", partitions: 4, skip: 0, fetch: 5 },
  { kind: "global", partitions: 1, skip: 1, fetch: 3 },
  { kind: "global", partitions: 1, skip: 0, fetch: 0 },
  { kind: "global", partitions: 1, skip: 3, fetch: 0 },
  { kind: "global", partitions: 1, skip: 4, fetch: 2 },
  { kind: "global", partitions: 1, skip: 4, fetch: null },
  { kind: "global", partitions: 1, skip: 6, fetch: 3 },
  { kind: "global", partitions: 1, skip: 10, fetch: 3 },
];
const limits = cases.map((config) => {
  const { sql, options, supplied } = limitQuery(config);
  const run = native(sql, options);
  const stream = observe(run);
  const { kind, skip, fetch, partitions } = config;
  assert.deepEqual(
    run.nodes.map((n) => n.name),
    ["DataSourceExec", kind === "local" ? "LocalLimitExec" : "GlobalLimitExec"],
  );
  assert.deepEqual(run.nodes[1].limit, { skip, fetch });
  assert.equal(run.nodes[1].partitions, partitions);
  const lanes = supplied.map((input, p) => {
    const source = stream(0, p);
    const read = source.batches.length;
    assert.deepEqual(source.batches.map(ids), input.slice(0, read));
    const batches = stream(1, p).batches.map(ids);
    assert.deepEqual(
      batches.flat(),
      input.flat().slice(skip, fetch === null ? undefined : skip + fetch),
    );
    return { read, inputEnded: source.ended, batches };
  });
  return { ...config, lanes };
});

const pairs = (rows: RecordedRow[]) =>
  rows.map(({ k, v }) => {
    assert.ok(v && (k === null || Number.isInteger(Number(k))));
    return [k === null ? null : Number(k), v] as const;
  });
const settings = {
  direction: "asc",
  inputBatches: 3,
  rowsPerBatch: 4,
} as const;
const topK = [
  { ...settings, partitions: 1 },
  { ...settings, partitions: 2 },
  { ...settings, partitions: 3, direction: "desc" },
  { ...settings, partitions: 4 },
] as const;
const sorts = topK.map((config) => {
  const run = native(sortQuery(config) + " LIMIT 3", {
    ...sortRecordingOptions(config),
    drainSort: true,
  });
  const stream = observe(run);
  assert.deepEqual(
    run.nodes.map((n) => n.name),
    ["DataSourceExec", "SortExec(TopK)"],
  );
  assert.equal(run.nodes[1].sort?.fetch, 3);
  assert.equal(run.nodes[1].partitions, config.partitions);
  const lanes = Array.from({ length: config.partitions }, (_, p) => {
    assert.ok(stream(0, p).ended);
    return stream(1, p).batches.map(pairs);
  });
  return { ...config, fetch: 3, lanes };
});

const config = { ...settings, partitions: 2 };
const run = native(
  sortQuery(config) + " LIMIT 3 OFFSET 2",
  sortRecordingOptions(config),
);
const stream = observe(run);
assert.deepEqual(
  run.nodes.map((n) => n.name),
  [
    "DataSourceExec",
    "SortExec(TopK)",
    "SortPreservingMergeExec",
    "GlobalLimitExec",
  ],
);
assert.equal(run.nodes[1].sort?.fetch, 5);
assert.equal(run.nodes[2].merge?.fetch, 5);
assert.deepEqual(run.nodes[3].limit, { skip: 2, fetch: 3 });
const connected = {
  ...config,
  skip: 2,
  fetch: 3,
  merge: stream(2).batches.map(pairs),
  batches: stream(3).batches.map(pairs),
};
assert.deepEqual(
  connected.merge.flat().map(([k]) => k),
  [1, 2, 3, 3, 4],
);
assert.deepEqual(connected.batches.flat(), connected.merge.flat().slice(2));
console.log(JSON.stringify({ limits, sorts, connected }));
