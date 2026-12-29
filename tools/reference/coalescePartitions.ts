/** Print one native observation per setting. Batch order is not a contract. */
import { execFileSync } from "node:child_process";
import { coalesceQuery } from "../../src/core/coalescePartitionsRecording.ts";
import {
  completedPolls,
  dataFusion,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";

const native = dataFusion((sql, options) =>
  execFileSync(
    "datafusion-wasm/target/release/examples/native",
    [sql, options],
    {
      encoding: "utf8",
    },
  ),
);
const cases = [];
for (const partitions of [2, 3, 4]) {
  for (const fetch of [null, 4, 5] as const) {
    const { sql, options } = coalesceQuery({ partitions, fetch });
    const run = native(sql, options);
    const node = nodeNamed(run, "CoalescePartitionsExec");
    const polls = completedPolls(run).filter((p) => p.node === node);
    if (
      run.engineVersion !== "56.0.0" ||
      polls.at(-1)?.result !== "end" ||
      polls.some((p) => p.result === "error" || p.partition !== 0)
    )
      throw new Error("Expected a complete DataFusion 56.0.0 gather");
    const batches = polls
      .filter((p) => p.result === "batch")
      .map((p) =>
        p.rows!.map(({ id, amount }) => {
          if (Number(amount) !== Number(id) * 10)
            throw new Error("Changed amount");
          return Number(id);
        }),
      );
    cases.push({ partitions, fetch, batches });
  }
}
console.log(JSON.stringify(cases));
