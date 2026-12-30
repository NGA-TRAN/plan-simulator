import test from "node:test";
import assert from "node:assert/strict";
import { runLesson } from "../../src/core/lessonTrace.ts";
import {
  DEFAULT_PROJECTION,
  ProjectionMachine,
} from "../../src/core/projection.ts";
import type { ProjectionConfig } from "../../src/core/projection.ts";
import {
  projectionQuery,
  projectionRecordingOptions,
  projectionRunFromRecording,
} from "../../src/core/projectionRecording.ts";
import { runDataFusion } from "./dataFusion.ts";
import {
  completedPolls,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";

const cases: ProjectionConfig[] = [
  DEFAULT_PROJECTION,
  {
    ...DEFAULT_PROJECTION,
    partitions: 2,
    rowsPerBatch: 3,
    batchesPerPartition: 3,
  },
  {
    ...DEFAULT_PROJECTION,
    partitions: 3,
    rowsPerBatch: 1,
    batchesPerPartition: 2,
  },
  { ...DEFAULT_PROJECTION, preset: "date-bin", partitions: 1 },
  {
    ...DEFAULT_PROJECTION,
    preset: "date-bin",
    partitions: 3,
    width: 60,
    origin: 15,
    rowsPerBatch: 2,
    batchesPerPartition: 4,
  },
  { ...DEFAULT_PROJECTION, preset: "select", partitions: 2, dropKey: false },
  { ...DEFAULT_PROJECTION, preset: "select", partitions: 2, dropKey: true },
  {
    ...DEFAULT_PROJECTION,
    preset: "time-bin",
    partitions: 2,
    width: 30,
    origin: -10,
  },
];

test("a missing recorded output column is not a SQL NULL", () => {
  const recording = runDataFusion(
    projectionQuery(DEFAULT_PROJECTION),
    projectionRecordingOptions(DEFAULT_PROJECTION),
  );
  const projection = nodeNamed(recording, "ProjectionExec");
  const batch = completedPolls(recording).find(
    (poll) => poll.node === projection && poll.result === "batch",
  )!;
  delete batch.rows![0]["a + b"];
  assert.throws(
    () => projectionRunFromRecording(DEFAULT_PROJECTION, recording),
    /missing recorded column a \+ b/i,
  );
});

test("DataFusion projection runs match ProjectionMachine events and projected cells", () => {
  for (const config of cases) {
    const recording = runDataFusion(
      projectionQuery(config),
      projectionRecordingOptions(config),
    );
    const run = projectionRunFromRecording(config, recording);
    const model = runLesson(new ProjectionMachine(config));

    assert.equal(run.time, model.time, JSON.stringify(config));
    assert.deepEqual(run.inputs, model.inputs, JSON.stringify(config));
    assert.deepEqual(
      run.events.map(({ at, kind, partition, ids }) => ({
        at,
        kind,
        partition,
        ids,
      })),
      model.events.map(({ at, kind, partition, ids }) => ({
        at,
        kind,
        partition,
        ids,
      })),
      JSON.stringify(config),
    );
    assert.deepEqual(
      run.events.at(-1)!.state,
      model.events.at(-1)!.state,
      JSON.stringify(config),
    );
  }
});
