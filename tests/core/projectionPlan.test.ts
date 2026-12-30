import assert from "node:assert/strict";
import test from "node:test";
import {
  prepareProjection,
  projectionFrame,
  type ProjectionPlan,
} from "../../src/core/projectionPlan.ts";
import {
  completedPolls,
  nodeNamed,
} from "../../src/core/datafusionRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

const column = (input: string, output = input) => ({
  kind: "column" as const,
  input,
  output,
});
const plan: ProjectionPlan = {
  inputColumns: ["station", "hour", "COUNT(*)"],
  expressions: [column("station"), column("COUNT(*)", "trips")],
  partitions: 4,
};
const row = (id: string, hour: number, trips: number | null) => ({
  id,
  lineage: [`source:${id}`],
  cells: { station: "north", hour, "COUNT(*)": trips },
});
const stream = () => ({
  batches: [
    [
      {
        id: "P0:first",
        outputId: "projected:1",
        start: 1,
        at: 2,
        rows: [row("r1", 6, 9), row("r2", 8, null)],
      },
      {
        id: "P0:tail",
        outputId: "projected:2",
        start: 2,
        at: 4,
        rows: [row("r3", 9, 4)],
      },
    ],
    [],
    [{ id: "empty", outputId: "empty:out", start: 1, at: 2, rows: [] }],
    [
      {
        id: "P3:only",
        outputId: "P3:out",
        start: 1.5,
        at: 2.5,
        rows: [row("r4", 3, 0)],
      },
    ],
  ],
  endAt: [5, 1, 2, 3],
});

test("a supplied projection without data exposes only the plan and output names", () => {
  const prepared = prepareProjection(plan);
  const frame = projectionFrame(prepared, 12);
  assert.deepEqual(frame.plan, plan);
  assert.deepEqual(frame.columns, ["station", "trips"]);
  assert.equal(frame.snapshot, undefined);
  assert.equal(frame.working, undefined);
  assert.equal(prepared.run, undefined);
  assert.throws(() => projectionFrame(prepared, -1), /playhead/);
  assert.throws(
    () => prepareProjection({ ...plan, partitions: 0 }),
    /partition/,
  );
  assert.throws(
    () => prepareProjection({ ...plan, inputColumns: ["station", "station"] }),
    /duplicate/i,
  );
  assert.throws(
    () =>
      prepareProjection({
        ...plan,
        expressions: [column("station", "s"), column("s")],
      }),
    /column/i,
  );
  assert.throws(
    () =>
      prepareProjection({
        ...plan,
        expressions: [
          {
            kind: "date-bin",
            input: "hour",
            output: "bin",
            width: 0,
            origin: 0,
          },
        ],
      }),
    /width/i,
  );
  assert.throws(
    () => prepareProjection({ ...plan, expressions: [column("absent")] }),
    /column/i,
  );
  assert.throws(
    () =>
      prepareProjection({
        ...plan,
        expressions: [column("station"), column("hour", "station")],
      }),
    /duplicate/i,
  );
  assert.throws(
    () =>
      prepareProjection({
        ...plan,
        expressions: [{ kind: "unsupported", output: "x" } as never],
      }),
    /unsupported/i,
  );
});

test("shared time separates work from returns; projection preserves batches, partitions, row IDs and lineage", () => {
  const input = stream();
  const prepared = prepareProjection(plan, input);
  input.batches[0][0].rows[0].cells.station = "changed";
  const at = (time: number) => projectionFrame(prepared, time);
  const before = at(1.5);
  assert.deepEqual(
    before.working!.map((w) => w.input.id),
    ["P0:first", "empty", "P3:only"],
  );
  assert.deepEqual(before.snapshot!.consumed, [0, 0, 0, 0]);
  assert.deepEqual(before.snapshot!.outputs.flat(), []);
  const first = at(2);
  assert.deepEqual(
    first.working!.map((w) => w.input.id),
    ["P0:tail", "P3:only"],
  );
  assert.deepEqual(first.snapshot!.ended, [false, true, true, false]);
  assert.deepEqual(first.snapshot!.consumed, [2, 0, 0, 0]);
  assert.deepEqual(first.snapshot!.outputs[0][0], {
    id: "projected:1",
    columns: ["station", "trips"],
    rows: [
      {
        id: "r1",
        lineage: ["source:r1"],
        cells: { station: "north", trips: 9 },
      },
      {
        id: "r2",
        lineage: ["source:r2"],
        cells: { station: "north", trips: null },
      },
    ],
  });
  assert.deepEqual(first.snapshot!.outputs[2][0].rows, []);
  assert.equal(at(4).snapshot!.done, false);
  const end = at(5).snapshot!;
  assert.equal(end.done, true);
  assert.deepEqual(
    end.outputs.map((part) => part.map((batch) => batch.rows.length)),
    [[2, 1], [], [0], [1]],
  );
  assert.deepEqual(at(1.5), before);
});

test("each expression reads the original named columns, even when an alias shadows one", () => {
  const input = stream();
  const computed = prepareProjection(
    {
      ...plan,
      expressions: [
        column("station", "hour"),
        { kind: "add", inputs: ["hour", "hour"], output: "double" },
        { kind: "multiply", inputs: ["hour", "hour"], output: "square" },
        {
          kind: "date-bin",
          input: "hour",
          width: 10,
          origin: 2,
          output: "bin",
        },
      ],
    },
    input,
  );
  assert.deepEqual(
    projectionFrame(computed, 2).snapshot!.outputs[0][0].rows[0].cells,
    { hour: "north", double: 12, square: 36, bin: 2 },
  );
  const none = prepareProjection({ ...plan, expressions: [] }, input);
  const batch = projectionFrame(none, 2).snapshot!.outputs[0][0];
  assert.deepEqual(batch.columns, []);
  assert.deepEqual(
    batch.rows.map((r) => r.cells),
    [{}, {}],
  );
});

test("instant returns preserve order, even for equal times and reordered or repeated columns", () => {
  const prepared = prepareProjection(
    {
      ...plan,
      partitions: 1,
      expressions: [
        column("hour", "when"),
        column("station"),
        column("hour", "again"),
      ],
    },
    {
      batches: [
        [
          { id: "a", rows: [row("one", 3, 1)], at: 0 },
          { id: "b", rows: [row("two", 7, 2)], at: 0 },
        ],
      ],
      endAt: [0],
    },
  );
  const frame = projectionFrame(prepared, 0);
  assert.deepEqual(frame.columns, ["when", "station", "again"]);
  assert.deepEqual(frame.working, []);
  assert.deepEqual(
    frame.snapshot!.outputs[0].map((b) => [b.id, b.rows[0].cells]),
    [
      ["a", { when: 3, station: "north", again: 3 }],
      ["b", { when: 7, station: "north", again: 7 }],
    ],
  );
  assert.equal(frame.snapshot!.done, true);
});

test("incomplete evidence and unsupported computations fail explicitly", () => {
  const input = stream();
  const incomplete = stream();
  delete incomplete.batches[1];
  assert.throws(() => prepareProjection(plan, incomplete), /partition 1/);
  const repeated = stream();
  repeated.batches[0][1].outputId = repeated.batches[0][0].outputId;
  assert.throws(() => prepareProjection(plan, repeated), /output batch ID/);
  assert.throws(
    () => prepareProjection(plan, { ...input, endAt: [4, 1, 2] }),
    /partition/i,
  );
  assert.throws(
    () => prepareProjection(plan, { ...input, endAt: [3, 1, 2, 3] }),
    /end/i,
  );
  assert.throws(
    () =>
      prepareProjection(
        {
          ...plan,
          expressions: [
            { kind: "add", inputs: ["hour", "station"], output: "n" },
          ],
        },
        input,
      ),
    /integer/i,
  );
  input.batches[0][1].start = 1.9;
  assert.throws(() => prepareProjection(plan, input), /schedule/i);
  input.batches[0][1].start = 2;
  input.batches[0][1].rows[0].id = "r1";
  assert.throws(() => prepareProjection(plan, input), /row ID/i);
  input.batches[0][1].rows[0].id = "r3";
  Reflect.deleteProperty(input.batches[0][1].rows[0].cells, "COUNT(*)");
  assert.throws(() => prepareProjection(plan, input), /missing/i);
});

test("DataFusion 56 alias projection matches the supplied physical input and output per partition", () => {
  const recording = runDataFusion("SELECT station_id, total AS trips FROM t", {
    targetPartitions: 4,
    batchSize: 1024,
    tables: {
      t: {
        columns: [
          { name: "station_id", type: "int64", nullable: false },
          { name: "hour", type: "int64", nullable: false },
          { name: "total", type: "int64", nullable: true },
        ],
        partitions: [
          [
            [
              { station_id: 1, hour: 7, total: 9 },
              { station_id: 1, hour: 8, total: 4 },
            ],
          ],
          [[{ station_id: 2, hour: 5, total: null }]],
          [[{ station_id: 6, hour: 12, total: 18 }]],
          [[{ station_id: 4, hour: 21, total: 3 }]],
        ],
      },
    },
  });
  assert.equal(recording.engineVersion, "56.0.0");
  const node = nodeNamed(recording, "ProjectionExec");
  const projection = recording.nodes.find((n) => n.node === node)!;
  assert.equal(projection.partitions, 4);
  const expressions = projection.projection!.exprs.map((expr) => {
    assert.equal(expr.kind, "column");
    return column(expr.inputs[0], expr.output);
  });
  const polls = completedPolls(recording);
  assert.ok(!polls.some((e) => e.result === "error"));
  const parts = Array.from({ length: 4 }, (_, p) =>
    polls.filter((e) => e.partition === p && e.node === projection.children[0]),
  );
  // The source already dropped hour. Use the physical batches, not the table schema.
  const inputColumns = Object.keys(
    parts[0].find((e) => e.result === "batch")!.rows![0],
  );
  assert.deepEqual(inputColumns, ["station_id", "total"]);
  const prepared = prepareProjection(
    { partitions: projection.partitions, inputColumns, expressions },
    {
      batches: parts.map((part) =>
        part
          .filter((e) => e.result === "batch")
          .map((e) => ({
            id: `B${e.seq}`,
            at: e.seq,
            rows: e.rows!.map((cells, i) => ({ id: `${e.seq}:${i}`, cells })),
          })),
      ),
      endAt: parts.map((part) => part.find((e) => e.result === "end")!.seq),
    },
  );
  const final = projectionFrame(prepared, prepared.run!.duration).snapshot!;
  assert.deepEqual(final.consumed, [2, 1, 1, 1]);
  final.outputs.forEach((batches, p) =>
    assert.deepEqual(
      batches.map((batch) => batch.rows.map((row) => row.cells)),
      polls
        .filter(
          (e) => e.node === node && e.partition === p && e.result === "batch",
        )
        .map((e) => e.rows),
    ),
  );
});
