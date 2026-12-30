import assert from "node:assert/strict";
import test from "node:test";
import {
  prepareRepartition,
  repartitionFrame,
  type RepartitionPlan,
} from "../../src/core/repartitionPlan.ts";
import {
  completedPolls,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

const hash = {
  mode: "hash",
  keys: ["station", "hour"],
  inputs: 4,
  outputs: 4,
} as const;
const batch = (id: string, at: number, keys: string[], start?: number) => ({
  id,
  at,
  start,
  rows: keys.map((key, i) => ({
    id: `${id}:${i}`,
    key,
    lineage: [`origin:${id}:${i}`],
  })),
});
const stream = () => ({
  outputBatchSize: 4,
  destinations: new Map([
    ["north:07", 3],
    ["south:12", 3],
    ["west:21", 0],
  ]),
  batches: [
    [batch("X", 1, ["north:07", "west:21", "south:12"], 0.5)],
    [batch("Y", 2, ["north:07", "north:07"], 0.75)],
    [],
    [batch("Z", 3, ["west:21"])],
  ],
  endAt: [1, 2, 5, 3],
});

test("a physical exchange alone has no invented destinations, buffers or schedule", () => {
  const prepared = prepareRepartition(hash);
  assert.deepEqual(prepared.plan, hash);
  const frame = repartitionFrame(prepared, 10);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);
  assert.throws(() => prepareRepartition({ ...hash, keys: [] }), /key/i);
  assert.throws(
    () =>
      prepareRepartition({
        ...hash,
        mode: "range",
      } as unknown as RepartitionPlan),
    /mode/i,
  );
  assert.throws(() => prepareRepartition({ ...hash, outputs: 0 }), /output/i);
  assert.throws(() => repartitionFrame(prepared, NaN), /time/i);
});

test("host hash assignments support collisions, concurrent inputs, rewind and last-sender tails", () => {
  const input = stream();
  const prepared = prepareRepartition(hash, input);
  input.batches[0][0].rows[0].key = "changed";
  const at = (t: number) => repartitionFrame(prepared, t);
  assert.equal(at(0).working!.length, 0);
  const working = at(0.5);
  assert.equal(working.working![0].batch.id, "X");
  assert.deepEqual(
    working.working![0].routes.map((e) => [e.output, e.rows!.map((r) => r.id)]),
    [
      [0, ["X:1"]],
      [3, ["X:0", "X:2"]],
    ],
  );
  assert.equal(working.snapshot!.consumed, 0);
  assert.deepEqual(
    at(0.75).working!.map((w) => w.batch.id),
    ["X", "Y"],
  );
  const first = at(1);
  assert.deepEqual(
    first.working!.map((w) => w.batch.id),
    ["Y"],
  );
  assert.deepEqual(
    first.snapshot!.outputs[3].buffered.map((r) => r.key),
    ["north:07", "south:12"],
  );
  assert.equal(first.snapshot!.outputs[3].batches, 0);
  const second = at(2).snapshot!.outputs[3];
  assert.deepEqual(
    second.rows.map((r) => r.id),
    ["X:0", "X:2", "Y:0", "Y:1"],
  );
  assert.deepEqual(second.rows[0].lineage, ["origin:X:0"]);
  assert.equal(second.rows[0].batchId, "X");
  assert.deepEqual(at(4).endedInputs, [true, true, false, true]);
  assert.equal(at(4).snapshot!.outputs[0].buffered.length, 2);
  const done = at(5).snapshot!;
  assert.ok(done.done);
  assert.deepEqual(
    done.outputs.map((o) => o.rows.length),
    [2, 0, 0, 4],
  );
  assert.deepEqual(
    done.outputs.flatMap((o) => o.rows.map((r) => r.id)).sort(),
    ["X:0", "X:1", "X:2", "Y:0", "Y:1", "Z:0"],
  );
  assert.deepEqual(at(1), first);
});

test("supplied round-robin uses per-input cursors and skips empty batches", () => {
  const plan = { mode: "round-robin", inputs: 2, outputs: 4 } as const;
  const input = {
    batches: [
      [batch("empty", 1, []), batch("left", 2, ["one", "two"])],
      [batch("right", 1, ["one"]), batch("last", 2, ["three"])],
    ],
    endAt: [4, 4],
    outputBatchSize: 2,
  };
  const prepared = prepareRepartition(plan, input);
  assert.deepEqual(
    prepared
      .run!.events.filter((e) => e.kind === "route")
      .map((e) => [e.batchId, e.output]),
    [
      ["right", 2],
      ["left", 0],
      ["last", 3],
    ],
  );
  assert.throws(
    () => prepareRepartition(plan, { ...input, destinations: new Map() }),
    /round-robin/i,
  );
});

test("preserved hash order waits for heads and merges only supplied, sorted rows", () => {
  const plan = { ...hash, inputs: 2, preserveOrder: true };
  const input = {
    ...stream(),
    outputBatchSize: 2,
    batches: [
      [batch("B", 1, ["north:07", "south:12"])],
      [batch("C", 3, ["north:07"])],
    ],
    endAt: [4, 5],
  };
  const prepared = prepareRepartition(plan, input);
  assert.deepEqual(
    repartitionFrame(prepared, 2).snapshot!.outputs[3].waitingFor,
    [1],
  );
  assert.deepEqual(
    repartitionFrame(prepared, 3).snapshot!.outputs[3].rows.map((r) => r.id),
    ["B:0", "C:0"],
  );
  assert.deepEqual(
    repartitionFrame(prepared, 5).snapshot!.outputs[3].rows.map((r) => r.id),
    ["B:0", "C:0", "B:1"],
  );
  input.batches[0][0].rows.reverse();
  assert.throws(() => prepareRepartition(plan, input), /sorted/i);
});

test("missing or invalid host evidence never falls back to standalone defaults", () => {
  const input = stream();
  assert.throws(
    () => prepareRepartition(hash, { ...input, destinations: undefined }),
    /destination/i,
  );
  for (const destination of [undefined, -1, 1.2, 4]) {
    const other = stream();
    if (destination === undefined) other.destinations.delete("west:21");
    else other.destinations.set("west:21", destination);
    assert.throws(() => prepareRepartition(hash, other), /destination/i);
  }
  assert.throws(
    () =>
      prepareRepartition(hash, { ...input, batches: input.batches.slice(1) }),
    /input/i,
  );
  assert.throws(
    () => prepareRepartition(hash, { ...input, endAt: [1, 1, 2, 3] }),
    /end/i,
  );
  const incomplete = stream();
  delete incomplete.endAt[2];
  assert.throws(() => prepareRepartition(hash, incomplete), /end/i);
  input.batches[0][0].start = 1.5;
  assert.throws(() => prepareRepartition(hash, input), /schedule/i);
  input.batches[0][0].start = 0;
  input.batches[1][0].id = "X";
  assert.throws(() => prepareRepartition(hash, input), /batch ID/i);
});

test("DataFusion 56 exchange preserves the partial-state multiset per supplied destination", () => {
  const recording = runDataFusion(
    "SELECT key, COUNT(val) AS n FROM t GROUP BY key",
    {
      targetPartitions: 4,
      batchSize: 1024,
      tables: {
        t: {
          columns: [
            { name: "key", type: "utf8", nullable: false },
            { name: "val", type: "float64", nullable: false },
          ],
          partitions: [
            [
              [
                { key: "a", val: -8 },
                { key: "b", val: 0 },
              ],
            ],
            [[{ key: "a", val: -3 }]],
            [[{ key: "b", val: -1 }]],
            [[{ key: "a", val: -6 }]],
          ],
        },
      },
    },
  );
  assert.equal(recording.engineVersion, "56.0.0");
  const node = nodeNamed(recording, "RepartitionExec");
  const exchange = recording.nodes.find((n) => n.node === node)!;
  assert.equal(exchange.partitions, 4);
  assert.match(exchange.display, /Hash/);
  const polls = completedPolls(recording);
  assert.ok(!polls.some((p) => p.result === "error"));
  const upstream = polls.filter((e) => e.node === exchange.children[0]);
  const outputs = polls.filter((e) => e.node === node && e.result === "batch");
  // Learn destinations from this run only. Do not emulate DataFusion's hash.
  const destinations = new Map<string, number>();
  for (const e of outputs)
    for (const row of e.rows!) destinations.set(row.key!, e.partition);
  const parts = Array.from({ length: 4 }, (_, i) =>
    upstream.filter((e) => e.partition === i),
  );
  const prepared = prepareRepartition(
    { ...hash, keys: ["key"] },
    {
      outputBatchSize: 1024,
      destinations,
      batches: parts.map((events) =>
        events
          .filter((e) => e.result === "batch")
          .map((e) =>
            batch(
              `batch-${e.seq}`,
              e.seq,
              e.rows!.map((r) => r.key!),
            ),
          ),
      ),
      endAt: parts.map((events) => events.find((e) => e.result === "end")!.seq),
    },
  );
  const final = repartitionFrame(prepared, prepared.run!.duration).snapshot!;
  assert.equal(final.consumed, 4);
  assert.equal(final.outputs.flatMap((o) => o.rows).length, 5);
  final.outputs.forEach((out, i) => {
    const expected = outputs.filter((e) => e.partition === i);
    assert.deepEqual(
      out.rows.map((r) => r.key).sort(),
      expected.flatMap((e) => e.rows!.map((r) => r.key)).sort(),
    );
    assert.equal(out.batches, expected.length);
  });
});
