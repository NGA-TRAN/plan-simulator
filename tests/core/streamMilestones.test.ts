import assert from "node:assert/strict";
import test from "node:test";
import { BufferMachine, DEFAULT_BUFFER } from "../../src/core/buffer.ts";
import { runLesson } from "../../src/core/lessonTrace.ts";
import { eventWindowAt } from "../../src/core/operatorMilestones.ts";
import { DEFAULT_PROJECTION } from "../../src/core/projection.ts";
import {
  projectionQuery,
  projectionRecordingOptions,
  projectionRunFromRecording,
} from "../../src/core/projectionRecording.ts";
import {
  createRepartitionComparison,
  DEFAULT_REPARTITION,
} from "../../src/core/repartition.ts";
import {
  buildLimitRun,
  DEFAULT_GLOBAL_LIMIT,
  DEFAULT_LOCAL_LIMIT,
} from "../../src/core/limitRecording.ts";
import {
  buildCoalesceRun,
  DEFAULT_COALESCE,
} from "../../src/core/coalescePartitionsRecording.ts";
import {
  bufferMilestones,
  coalesceMilestones,
  limitMilestones,
  projectionMilestones,
  repartitionMilestones,
} from "../../src/core/streamMilestones.ts";
import { runDataFusion } from "./dataFusion.ts";

test("Event stepping keeps equal timestamps together and rewinds a scrub to the last event", () => {
  const events = [1, 1, 3, 4, 4, 4].map((at) => ({ at }));
  const at = (time: number) => {
    const { first, count, previous, next } = eventWindowAt(events, time);
    return [events.slice(first, count).map((e) => e.at), previous, next];
  };
  assert.deepEqual(at(0), [[], undefined, 1]);
  assert.deepEqual(at(1), [[1, 1], undefined, 3]);
  assert.deepEqual(at(2), [[1, 1], 1, 3]);
  assert.deepEqual(at(4), [[4, 4, 4], 3, undefined]);
  assert.deepEqual(at(5), [[4, 4, 4], 4, undefined]);
});

test("Buffer separates waiting for permits, waiting for input, producer EOF and final drain", () => {
  const stops = (config = DEFAULT_BUFFER) =>
    bufferMilestones(runLesson(new BufferMachine(config)).events);
  assert.deepEqual(
    stops().map(({ id, at }) => [id, at]),
    [
      ["first-queued", 1],
      ["producer-wait", 4],
      ["first-output", 6],
      ["input-end", 14],
      ["complete", 26],
    ],
  );
  const eager = stops({ ...DEFAULT_BUFFER, capacity: 0, consumerStart: 0 });
  assert.equal(eager.find((m) => m.id === "consumer-wait")?.at, 0);
  assert.ok(!eager.some((m) => m.id === "producer-wait"));
});

test("Projection marks actual returns across simultaneous partitions, not separate expression steps", () => {
  for (const batchesPerPartition of [1, 4]) {
    const config = {
      ...DEFAULT_PROJECTION,
      partitions: 2,
      batchesPerPartition,
    };
    const run = projectionRunFromRecording(
      config,
      runDataFusion(
        projectionQuery(config),
        projectionRecordingOptions(config),
      ),
    );
    const stops = projectionMilestones(run.events);
    assert.deepEqual(
      stops.map((s) => s.at),
      batchesPerPartition === 1 ? [2, 2.1] : [2, 8, 8.1],
    );
    assert.equal(stops[0].id, "first-output");
    assert.equal(stops.at(-1)?.id, "complete");
  }
});

test("Repartition distinguishes routed fragments, buffered rows, returns and actual EOF flushes", () => {
  const { runs } = createRepartitionComparison(DEFAULT_REPARTITION);
  const stops = repartitionMilestones(runs);
  assert.equal(stops.find((s) => s.id === "round-robin-output")?.at, 2);
  assert.equal(stops.find((s) => s.id === "hash-output")?.at, 6);
  assert.equal(stops.find((s) => s.id === "first-buffer")?.at, 2);
  assert.ok(!stops.some((s) => s.id === "final-flush"));
  assert.ok(
    !repartitionMilestones([runs[0]]).some((s) => s.id === "first-buffer"),
  );
  const short = createRepartitionComparison({
    ...DEFAULT_REPARTITION,
    batchesPerInput: 2,
  });
  const tail = repartitionMilestones([short.runs[1]]);
  assert.equal(tail.find((s) => s.id === "final-flush")?.at, 4.1);
  assert.equal(tail.at(-1)?.id, "complete");
});

test("Local and global Limits do not equate reaching fetch with an upstream end", () => {
  const local = buildLimitRun(runDataFusion, DEFAULT_LOCAL_LIMIT);
  const stops = limitMilestones(local.events);
  assert.equal(stops.find((s) => s.id === "first-output")?.at, 2.8);
  assert.equal(stops.find((s) => s.id === "first-end")?.at, 3.2);
  assert.equal(stops.at(-1)?.at, 6.1);
  assert.ok(!stops.some((s) => s.id === "input-end"));
  const global = (fetch: number | null, skip = 1) =>
    limitMilestones(
      buildLimitRun(runDataFusion, { ...DEFAULT_GLOBAL_LIMIT, skip, fetch })
        .events,
    );
  assert.equal(global(3).find((s) => s.id === "first-skip")?.at, 2);
  assert.equal(global(3).find((s) => s.id === "fetch-met")?.at, 5.6);
  assert.ok(!global(null).some((s) => s.id === "fetch-met"));
  for (const none of [global(0, 0), global(3, 24)]) {
    assert.ok(
      !none.some((s) =>
        ["first-selected", "first-output", "fetch-met"].includes(s.id),
      ),
    );
    assert.equal(none.at(-1)?.id, "complete");
  }
});

test("Coalesce identifies a short return versus a read after an exact fetch", () => {
  const run = (fetch: 4 | 5 | null) =>
    buildCoalesceRun(runDataFusion, {
      ...DEFAULT_COALESCE,
      fetch,
      partitions: 4,
    });
  const all = run(null);
  const stops = coalesceMilestones(all);
  assert.equal(
    stops.find((s) => s.id === "first-output")?.at,
    all.outputs[0].at,
  );
  assert.equal(
    stops.find((s) => s.id === "empty-input")?.at,
    all.events.find((e) => e.partition === 3)?.at,
  );
  assert.equal(stops.at(-1)?.at, all.time);
  const cut = coalesceMilestones(run(4));
  const exact = coalesceMilestones(run(5));
  assert.ok(cut.some((s) => s.id === "trimmed"));
  assert.ok(!cut.some((s) => s.id === "extra-read"));
  assert.ok(exact.some((s) => s.id === "extra-read"));
  assert.ok(!exact.some((s) => s.id === "trimmed"));
});
