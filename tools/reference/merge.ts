/** Print the native DF56 result batches for review. No file writes. */
import { execFileSync } from "node:child_process";
import {
  completedPolls,
  dataFusion,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";
import {
  sortQuery,
  sortRecordingOptions,
} from "../../src/core/sortRecording.ts";

const native = dataFusion((sql, options) =>
  execFileSync(
    "datafusion-wasm/target/release/examples/native",
    [sql, options],
    { encoding: "utf8" },
  ),
);
const cases = [
  { partitions: 2, direction: "asc", fetch: null },
  { partitions: 3, direction: "desc", fetch: null },
  { partitions: 4, direction: "asc", fetch: 5 },
  { partitions: 2, direction: "desc", fetch: 5 },
] as const;

const results = cases.map((config) => {
  const settings = { ...config, inputBatches: 3, rowsPerBatch: 4 };
  const run = native(
    sortQuery(settings) + (config.fetch ? " LIMIT 5" : ""),
    sortRecordingOptions(settings),
  );
  const merge = nodeNamed(run, "SortPreservingMergeExec");
  const polls = completedPolls(run).filter((p) => p.node === merge);
  if (
    run.engineVersion !== "56.0.0" ||
    polls.at(-1)?.result !== "end" ||
    polls.some((p) => p.result === "error")
  )
    throw new Error("Expected a complete DataFusion 56.0.0 recording");
  return {
    ...settings,
    batches: polls
      .filter((p) => p.result === "batch")
      .map((p) =>
        p.rows!.map(({ k, v }) => [k === null ? null : Number(k), v]),
      ),
  };
});
console.log(JSON.stringify(results));
