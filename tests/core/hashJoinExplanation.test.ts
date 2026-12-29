import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_JOIN,
  HashJoinMachine,
  JOIN_TYPES,
  joinFixture,
} from "../../src/core/hashJoin.ts";
import type { JoinRow } from "../../src/core/hashJoin.ts";
import { completedPolls } from "../../src/core/datafusionRecording.ts";
import { runLesson } from "../../src/core/lessonTrace.ts";
import {
  joinExampleSql,
  joinOutputColumns,
  joinOutputValues,
} from "../../src/ui/lessons/hashJoin/hashJoinDisplay.ts";
import { runDataFusion } from "./dataFusion.ts";

const values = (rows: JoinRow[]) =>
  rows
    .map(
      ({ key, value }) => `(${key === null ? "NULL" : `'${key}'`}, ${value})`,
    )
    .join(", ");
const multiset = (rows: (string | null)[][]) =>
  rows.map((row) => JSON.stringify(row)).sort();

for (const type of JOIN_TYPES) {
  test(`${type} example SQL returns the lesson columns and multiplicities under both NULL policies`, () => {
    for (const nullsEqual of [false, true]) {
      const config = { ...DEFAULT_JOIN, type, nulls: true, nullsEqual };
      const { left, right } = joinFixture(config);
      const sql = joinExampleSql(type, nullsEqual);
      if (type.endsWith("-semi")) assert.match(sql, /WHERE EXISTS/);
      if (type.endsWith("-anti")) assert.match(sql, /WHERE NOT EXISTS/);
      // The recorder keys rows by name. Alias duplicate key/value columns
      // positionally outside the lesson SQL so neither side is overwritten.
      const columns = joinOutputColumns(type).map((_, i) => `c${i}`);
      const recording = runDataFusion(
        `WITH l(key, value) AS (VALUES ${values(left)}),
              r(key, value) AS (VALUES ${values(right)}),
              joined(${columns.join(", ")}) AS (${sql.replace(/;$/, "")})
         SELECT * FROM joined`,
        { targetPartitions: 1, batchSize: 3 },
      );
      const root = recording.nodes.at(-1)!.node;
      const actual = completedPolls(recording)
        .filter((poll) => poll.node === root && poll.result === "batch")
        .flatMap((poll) => poll.rows!)
        .map((row) => columns.map((name) => row[name]));
      const model = runLesson(new HashJoinMachine(config));
      const expected = model.state.outputs
        .flat()
        .map((row) =>
          joinOutputValues(row, type).map((v) =>
            v === null ? null : String(v),
          ),
        );
      assert.deepEqual(multiset(actual), multiset(expected), sql);
    }
  });
}
