import assert from "node:assert/strict";
import test from "node:test";
import {
  prepareUnaryPlan,
  unaryFrame,
  type BoundPlan,
} from "../../src/core/unaryPlan.ts";

// Public Tiny shop acceptance case: actual projected columns, physical
// assignments and a short tail. Order here is the supplied scan order.
function orders(split = false): BoundPlan {
  const fields = ["id", "amount"].map((name) => ({
    name,
    type: "Int32",
    nullable: false,
  }));
  const original = [
    [40, 15, 25],
    [60, 30, 10],
    [45, 50],
  ].map((values, sourceBatch) => ({
    sourcePartition: 0,
    sourceBatch,
    rowCount: values.length,
    rows: values.map((amount, i) => {
      const id = 101 + sourceBatch * 3 + i;
      return { id: String(id), cells: { id, amount } };
    }),
  }));
  const assigned = split
    ? [original.slice(0, 2), original.slice(2)]
    : [original];
  const partitions = assigned.length;
  return {
    batchSize: split ? 2 : 4,
    source: {
      path: [0, 0],
      table: "orders",
      schema: fields,
      partitions: assigned,
    },
    steps: [
      {
        path: [0],
        operator: "FilterExec",
        schema: fields,
        plan: { partitions, column: "amount", comparison: ">=", threshold: 30 },
      },
      {
        path: [],
        operator: "ProjectionExec",
        schema: [{ ...fields[0], name: "order_id" }, fields[1]],
        plan: {
          partitions,
          inputColumns: ["id", "amount"],
          expressions: [
            { kind: "column", input: "id", output: "order_id" },
            { kind: "column", input: "amount", output: "amount" },
          ],
        },
      },
    ],
  };
}

test("a planned batch is read once even when it returns several slices", () => {
  const plan = orders(true);
  const run = prepareUnaryPlan(plan);
  const scan = run.stages[0];
  assert.equal(scan.operator, "DataSourceExec");
  assert.deepEqual(
    scan.schedule.map((p) => p.readAt.length),
    [2, 1],
  );
  assert.deepEqual(
    scan.schedule.map((p) => p.returns.map((r) => r.input)),
    [[0, 0, 1, 1], [0]],
  );
  assert.deepEqual(
    scan.output.batches.map((p) => p.map((b) => b.rows.length)),
    [[2, 1, 2, 1], [2]],
  );
  assert.equal(scan.output.batches[0][0].at, scan.output.batches[1][0].at);
  assert.ok(scan.output.endAt[1] < scan.output.endAt[0]);
  const frame = unaryFrame(run, scan.output.batches[0][1].at);
  const detail = frame.stages[0];
  assert.equal(detail.operator, "DataSourceExec");
  assert.equal(detail.frame.lanes[0].read, 1);
  assert.deepEqual(
    detail.frame.lanes[0].outputs.map((b) => b.rows),
    [2, 1],
  );
  assert.deepEqual(
    run.stages[1].output.batches.map((p) => p.map((b) => b.rows.length)),
    [[2, 1], [2]],
  );
  const final = unaryFrame(run, run.duration);
  assert.deepEqual(
    final.results.map((p) =>
      p.flatMap((b) => b.rows.map((r) => r.cells.order_id)),
    ),
    [
      [101, 104, 105],
      [107, 108],
    ],
  );
});

test("three buffered matches are not output; only a return feeds the projection", () => {
  const run = prepareUnaryPlan(orders());
  const filter = run.stages[1];
  assert.equal(filter.operator, "FilterExec");
  const before = filter.input.batches[0][1].at;
  const prefix = unaryFrame(run, before);
  const state = prefix.stages[1];
  assert.equal(state.operator, "FilterExec");
  assert.deepEqual(
    state.frame.snapshot!.buffered[0].map((r) => r.id),
    ["101", "104", "105"],
  );
  assert.equal(
    prefix.flights.some((f) => f.from === 1),
    false,
  );
  assert.deepEqual(
    filter.output.batches[0].map((b) => b.rows.length),
    [4, 1],
  );
  const [full, tail] = filter.output.batches[0];
  assert.equal(tail.at, filter.input.endAt[0]);
  const flushing = unaryFrame(run, tail.at).stages[1];
  assert.equal(flushing.operator, "FilterExec");
  assert.equal(flushing.frame.snapshot!.done, false);
  assert.ok(filter.output.endAt[0] > tail.at);
  const flight = unaryFrame(run, full.at).flights.find((f) => f.from === 1)!;
  assert.equal(flight.batch.id, full.id);
  const accepted = unaryFrame(run, flight.until);
  assert.ok(!accepted.flights.includes(flight));
  const projection = accepted.stages[2];
  assert.equal(projection.operator, "ProjectionExec");
  assert.equal(projection.frame.working![0].input.id, full.id);
  assert.deepEqual(projection.frame.snapshot!.outputs, [[]]);
  const result = unaryFrame(run, run.duration);
  assert.equal(result.done, true);
  assert.deepEqual(result.flights, []);
  assert.deepEqual(
    result.results[0].map((b) => b.rows.length),
    [4, 1],
  );
  assert.deepEqual(result.results[0][1].rows[0], {
    id: "108",
    cells: { order_id: 108, amount: 50 },
  });
  assert.deepEqual(unaryFrame(run, before), prefix);
});

test("all transfer boundaries agree with the shared detail frames in either direction", () => {
  const run = prepareUnaryPlan(orders(true));
  assert.deepEqual(
    run.stops,
    [...new Set(run.stops)].sort((a, b) => a - b),
  );
  assert.equal(run.stops[0], 0);
  assert.equal(run.stops.at(-1), run.duration);
  for (const time of [...run.stops].reverse()) {
    const view = unaryFrame(run, time);
    for (const [i, stage] of view.stages.entries()) {
      const outputs =
        stage.operator === "DataSourceExec"
          ? stage.frame.lanes.map((p) => p.outputs)
          : stage.frame.snapshot!.outputs;
      for (const [p, batches] of outputs.entries()) {
        const sent = run.stages[i].output.batches[p].filter(
          (b) => b.at <= time,
        );
        assert.deepEqual(
          batches.map((b) => b.id),
          sent.map((b) => b.id),
        );
        const active = view.flights.filter(
          (f) => f.from === i && f.partition === p,
        );
        const consumer = run.stages[i + 1];
        if (consumer?.operator === "DataSourceExec")
          assert.fail("Unexpected second source");
        const taken = consumer
          ? consumer.input.batches[p].filter((b) => b.start! <= time)
          : view.results[p];
        assert.deepEqual(
          sent.map((b) => b.id),
          [...taken.map((b) => b.id), ...active.map((f) => f.batch.id)],
        );
      }
    }
  }
});

test("empty partitions and no matches complete without a phantom result", () => {
  const plan = orders(true);
  plan.source.partitions[1] = [];
  const step = plan.steps[0];
  assert.equal(step.operator, "FilterExec");
  step.plan = {
    partitions: 2,
    column: "amount",
    comparison: ">",
    threshold: 100,
  };
  const run = prepareUnaryPlan(plan);
  const end = unaryFrame(run, run.duration);
  assert.deepEqual(end.results, [[], []]);
  assert.equal(end.done, true);
  assert.ok(run.stages[2].output.endAt[1] < run.stages[2].output.endAt[0]);
  assert.deepEqual(unaryFrame(run, 0).flights, []);
});

test("scan-only output keeps the physical assignments and stops at result delivery", () => {
  const plan = orders();
  plan.steps = [];
  plan.source.path = [];
  plan.batchSize = 1024;
  const run = prepareUnaryPlan(plan);
  const returned = run.stages[0].output.batches[0][0];
  assert.equal(unaryFrame(run, returned.at).results[0].length, 0);
  const end = unaryFrame(run, run.duration);
  assert.deepEqual(
    end.results[0].map((b) => b.rows.length),
    [3, 3, 2],
  );
  assert.deepEqual(end.flights, []);
  assert.throws(() => unaryFrame(run, -1), /playhead/);
  assert.throws(
    () => prepareUnaryPlan({ ...plan, batchSize: 0 }),
    /batch size/i,
  );
});

test("a zero-row assignment returns once; an unassigned lane only ends", () => {
  const plan = orders(true);
  plan.source.partitions = [
    [{ sourcePartition: 0, sourceBatch: 0, rowCount: 0, rows: [] }],
    [],
  ];
  const run = prepareUnaryPlan(plan);
  assert.deepEqual(
    run.stages[0].output.batches.map((p) => p.map((b) => b.rows.length)),
    [[0], []],
  );
  assert.deepEqual(unaryFrame(run, run.duration).results, [[], []]);
});

test("two ready Filter batches return separately without reading another scan batch", () => {
  const plan = orders();
  const tail = plan.source.partitions[0][2];
  tail.rows.push({ id: "109", cells: { id: 109, amount: 100 } });
  tail.rowCount++;
  const run = prepareUnaryPlan(plan);
  const [a, b] = run.stages[1].output.batches[0];
  assert.ok(a.at < b.at);
  assert.ok(
    !run.stages[0].output.batches[0].some(
      (batch) => batch.at > a.at && batch.at <= b.at,
    ),
  );
  const filter = unaryFrame(run, a.at).stages[1];
  assert.equal(filter.operator, "FilterExec");
  assert.equal(filter.frame.snapshot!.outputs[0].length, 1);
  assert.equal(filter.frame.snapshot!.buffered[0].length, 3);
  const projection = run.stages[2];
  assert.equal(projection.operator, "ProjectionExec");
  const [first, second] = projection.input.batches[0];
  assert.ok(second.start! > first.at);
  assert.ok(run.stages[0].output.endAt[0] > run.results.batches[0][1].at);
  assert.deepEqual(
    unaryFrame(run, run.duration).results[0].map((batch) =>
      batch.rows.map((r) => r.id),
    ),
    [
      ["101", "104", "105"],
      ["107", "108", "109"],
    ],
  );
});

test("Filter can consume several scan batches before returning the first result", () => {
  const run = prepareUnaryPlan(orders());
  const scan = run.stages[0];
  assert.equal(scan.operator, "DataSourceExec");
  const first = run.results.batches[0][0].at;
  assert.equal(scan.schedule[0].readAt[0], 0);
  const filter = run.stages[1];
  assert.equal(filter.operator, "FilterExec");
  const firstOutput = filter.output.batches[0][0].at;
  assert.equal(
    filter.input.batches[0].filter((b) => b.at <= firstOutput).length,
    3,
  );
  assert.ok(firstOutput < first);
  assert.deepEqual(unaryFrame(run, firstOutput).results, [[]]);
});

test("each partition pulls independently and stops at EOF", () => {
  const plan = orders(true);
  plan.batchSize = 1;
  const run = prepareUnaryPlan(plan);
  const scan = run.stages[0];
  assert.equal(scan.operator, "DataSourceExec");
  const first = run.results.batches[0][0].at;
  const [a, b, c, d] = scan.output.batches[0];
  assert.equal(a.at, scan.output.batches[1][0].at);
  assert.ok(b.at > first);
  assert.ok(scan.schedule[0].readAt[1] > c.at);
  assert.ok(d.at > scan.schedule[0].readAt[1]);
  const filter = run.stages[1];
  assert.equal(filter.operator, "FilterExec");
  // Neither of the next two slices passes. A drop releases demand locally.
  assert.ok(c.at > filter.input.batches[0][1].at);
  assert.ok(c.at < run.results.batches[0][1].at);
  assert.ok(scan.output.endAt[1] > run.results.batches[1].at(-1)!.at);
  const prefix = unaryFrame(run, first - 0.25);
  assert.deepEqual(prefix.results, [[], []]);
  assert.deepEqual(unaryFrame(run, run.results.endAt[1]).ended, [false, true]);
  assert.deepEqual(unaryFrame(run, first - 0.25), prefix);
  assert.deepEqual(run, prepareUnaryPlan(plan));
});

test("return before EOF; rewind across buffering, flush and empty lanes", () => {
  const bare = orders();
  bare.source.path = [];
  bare.steps = [];
  const empty = orders(true);
  empty.source.partitions[1] = [];
  empty.steps[0].plan = {
    partitions: 2,
    column: "amount",
    comparison: ">",
    threshold: 100,
  };
  for (const plan of [orders(), orders(true), bare, empty]) {
    const run = prepareUnaryPlan(plan);
    for (const stage of run.stages) {
      for (const [p, part] of stage.output.batches.entries()) {
        for (const [j, batch] of part.entries()) {
          assert.ok(
            (part[j + 1]?.at ?? stage.output.endAt[p]) >=
              batch.at + run.transfer,
          );
        }
      }
    }
    const snapshots = run.stops.map((t) => unaryFrame(run, t));
    for (const [i, t] of [...run.stops.entries()].reverse()) {
      assert.deepEqual(unaryFrame(run, t), snapshots[i]);
    }
  }
});

test("reject excessive expansion before scheduling and isolate a run from later edits", () => {
  const plan = orders();
  const run = prepareUnaryPlan(plan);
  const first = plan.source.partitions[0][0];
  first.rows[0].cells.amount = 0;
  assert.equal(
    unaryFrame(run, run.duration).results[0][0].rows[0].cells.amount,
    40,
  );
  plan.batchSize = 1;
  first.rows = Array(34_000).fill(first.rows[0]);
  first.rowCount = first.rows.length;
  assert.throws(() => prepareUnaryPlan(plan), /budget/);
});
