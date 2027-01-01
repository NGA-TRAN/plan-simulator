import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DataFusionRecording } from "../../src/core/datafusionRecording.ts";
import { runLesson } from "../../src/core/lessonTrace.ts";
import {
  DEFAULT_SORT,
  MAX_SORT_INPUT_BATCHES,
  MAX_SORT_ROWS_PER_BATCH,
  SORT_DIRECTIONS,
  SortMachine,
  sortFixture,
} from "../../src/core/sort.ts";
import type { SortConfig, SortRow, SortState } from "../../src/core/sort.ts";
import {
  buildSortRun,
  sortBufferAt,
  sortQuery,
  sortRecordingOptions,
  sortRunFromRecording,
} from "../../src/core/sortRecording.ts";
import { runDataFusion } from "./dataFusion.ts";

const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const recorded: { config: SortConfig; recording: DataFusionRecording }[] =
  SORT_DIRECTIONS.flatMap((direction) =>
    Array.from({ length: MAX_SORT_ROWS_PER_BATCH }, (_, r) =>
      Array.from({ length: MAX_SORT_INPUT_BATCHES + 1 }, (_, inputBatches) => {
        const config = { direction, rowsPerBatch: r + 1, inputBatches };
        return {
          config,
          recording: runDataFusion(
            sortQuery(config),
            sortRecordingOptions(config),
          ),
        };
      }),
    ).flat(),
  );
const native = read<{
  cases: (SortConfig & {
    outputs: { rows: { k: number | null; v: string }[] }[];
  })[];
}>("../../fixtures/sort/datafusion-55.2.json");

const name = ({ direction, rowsPerBatch, inputBatches }: SortConfig) =>
  `${direction} ${inputBatches}×${rowsPerBatch}`;
const keyValue = ({ k, v }: SortRow) => ({ k, v });
const keys = (rows: SortRow[]) => rows.map((row) => row.k);
const tieGroups = (rows: SortRow[]) => {
  const groups = new Map<string, string[]>();
  for (const row of rows)
    groups.set(String(row.k), [...(groups.get(String(row.k)) ?? []), row.id]);
  return [...groups].map(([key, ids]) => [key, ids.sort()]);
};
/** A state with tie order removed: keys in order, tied rows as multisets. */
const comparable = (state: SortState) => ({
  status: state.status,
  consumedBatches: state.consumedBatches,
  inputEnded: state.inputEnded,
  sorted: state.sorted,
  bufferedKeys: keys(state.bufferedRows),
  bufferedTies: tieGroups(state.bufferedRows),
  outputKeys: state.outputs.map((batch) => keys(batch.rows)),
  outputTies: tieGroups(state.outputs.flatMap((batch) => batch.rows)),
});

test("DataFusion runs every single-partition reference setting", () => {
  assert.equal(recorded.length, native.cases.length);
});

test("declared local order streams batches immediately, or slices without reading ahead", () => {
  const config = { ...DEFAULT_SORT, partitions: 2, inputOrdered: true };
  const run = buildSortRun(runDataFusion, config);
  const [p0, p1] = run.lanes;
  assert.equal(run.nodes[run.root].sort?.inputOrdered, true);
  assert.deepEqual(
    p0.input.map((b) => b.ids),
    [
      ["b", "k", "i", "d"],
      ["l", "a", "j", "c"],
    ],
  );
  assert.deepEqual(
    p1.input.map((b) => b.ids),
    [["e", "h", "f", "g"]],
  );
  for (const lane of run.lanes) {
    assert.deepEqual(
      lane.output.map((b) => [b.at, b.ids]),
      lane.input.map((b) => [b.at, b.ids]),
    );
    assert.ok(run.events.every((e) => sortBufferAt(lane, e.at).held === 0));
  }
  const limited = buildSortRun(runDataFusion, { ...config, fetch: 3 });
  assert.deepEqual(
    limited.lanes.map((l) => l.input.length),
    [1, 1],
  );
  assert.deepEqual(
    limited.lanes.map((l) => l.output[0].ids),
    [
      ["b", "k", "i"],
      ["e", "h", "f"],
    ],
  );
  assert.deepEqual(limited.events.at(-1)!.state.nodes[0].endedPartitions, [
    false,
    false,
  ]);
  assert.ok(limited.lanes.every((l) => !l.decisions.length));
  const desc = buildSortRun(runDataFusion, {
    ...config,
    direction: "desc",
    fetch: 5,
    partitions: 1,
  });
  assert.deepEqual(
    desc.lanes[0].output.map((b) => b.ids),
    [["c", "g", "j", "a"], ["l"]],
  );
  assert.equal(desc.lanes[0].input.length, 2);
});

test("TopK tightens the cutoff, rejects ties and emits the recorded winners only after input ends", () => {
  const [lane] = buildSortRun(runDataFusion, {
    ...DEFAULT_SORT,
    partitions: 1,
    fetch: 3,
  }).lanes;
  assert.deepEqual(
    lane.output.flatMap((batch) => batch.ids),
    ["e", "h", "b"],
  );
  assert.ok(lane.output.every((batch) => batch.at > lane.sortAt));
  assert.deepEqual(
    lane.decisions.map(
      ({ incoming, candidates, cutoff, evicted, rejected }) => [
        incoming.v,
        candidates.length,
        cutoff,
        evicted?.v,
        rejected,
      ],
    ),
    [
      ["a", 1, undefined, undefined, false],
      ["b", 2, undefined, undefined, false],
      ["c", 3, null, undefined, false],
      ["d", 3, "7", "c", false],
      ["e", 3, "5", "a", false],
      ["f", 3, "5", undefined, true],
      ["g", 3, "5", undefined, true],
      ["h", 3, "3", "d", false],
      ["i", 3, "3", undefined, true],
      ["j", 3, "3", undefined, true],
      ["k", 3, "3", undefined, true],
      ["l", 3, "3", undefined, true],
    ],
  );
});

test("TopK drains real local streams and applies the previous batch's shared cutoff", () => {
  const config = { ...DEFAULT_SORT, partitions: 2, fetch: 3 };
  const merged = runDataFusion(
    `${sortQuery(config)} LIMIT 3`,
    sortRecordingOptions(config),
  );
  const childEnds = merged.events.filter(
    (e) => e.event === "poll" && e.node === 1 && e.result === "end",
  );
  assert.ok(childEnds.length < config.partitions);
  const run = buildSortRun((sql, options) => {
    assert.equal(sql, `${sortQuery(config)} LIMIT 3`);
    assert.equal(options?.drainSort, true);
    return runDataFusion(sql, options);
  }, config);
  assert.deepEqual(
    run.nodes.map((n) => n.name),
    ["DataSourceExec", "SortExec(TopK)"],
  );
  assert.equal(run.events.at(-1)!.state.nodes[1].finishedPartitions, 2);
  const [p0, p1] = run.lanes;
  assert.deepEqual(
    p0.output.flatMap((f) => f.rows.map((r) => r.k)),
    ["3", "3", "4"],
  );
  assert.deepEqual(
    p1.output.flatMap((f) => f.ids),
    ["e", "h"],
  );
  assert.deepEqual(
    p1.decisions.filter((d) => d.filtered).map((d) => d.incoming.v),
    ["f", "g"],
  );
  assert.ok(
    p1.decisions.every((d) => d.sharedCutoff === "4" && d.cutoff === undefined),
  );
  for (const lane of run.lanes) {
    assert.ok(lane.decisions.every((d) => d.at < lane.sortAt));
    assert.ok(lane.output.every((batch) => batch.at > lane.sortAt));
    assert.equal(sortBufferAt(lane, run.time).held, 0);
  }
});

test("TopK distinguishes an empty lane, all rows rejected by NULLS FIRST, and a partly filled set", () => {
  const run = buildSortRun(runDataFusion, {
    ...DEFAULT_SORT,
    partitions: 4,
    direction: "desc",
    fetch: 1,
  });
  assert.deepEqual(
    run.lanes.map((l) => l.output.flatMap((f) => f.ids)),
    [["c"], [], [], []],
  );
  assert.equal(run.lanes[1].decisions.length, 4);
  assert.ok(
    run.lanes[1].decisions.every((d) => d.filtered && d.sharedCutoff === null),
  );
  assert.equal(run.lanes[3].decisions.length, 0);
  const [short] = buildSortRun(runDataFusion, {
    ...DEFAULT_SORT,
    partitions: 1,
    fetch: 24,
  }).lanes;
  assert.ok(short.decisions.every((d) => d.cutoff === undefined));
  assert.deepEqual(
    short.output.map((f) => f.ids.length),
    [4, 4, 4],
  );
});

test("TopK honors recorded tie order and survivors when a better key evicts one of two equal keys", () => {
  const config = { ...DEFAULT_SORT, partitions: 1, fetch: 6 };
  const recording = runDataFusion(
    `${sortQuery(config)} LIMIT 6`,
    sortRecordingOptions(config),
  );
  const rows = recording.events.flatMap((e) =>
    e.event === "poll" && e.node === 1 && e.result === "batch" ? e.rows! : [],
  );
  // A different valid recording: swap the tied 3s and choose the other 5.
  [rows[2].v, rows[3].v] = [rows[3].v, rows[2].v];
  rows[5].v = rows[5].v === "d" ? "f" : "d";
  const [lane] = buildSortRun(() => recording, config).lanes;
  assert.deepEqual(
    [...lane.sorted.keys()],
    rows.map((r) => r.v),
  );
  assert.equal(lane.decisions.at(-1)!.candidates.at(-1)!.v, rows[5].v);
  assert.deepEqual(
    lane.output.map((f) => sortBufferAt(lane, f.at).held),
    [2, 0],
  );
});

test("TopK rejects invalid fetches, mismatched plans, missing local EOF and invalid results", () => {
  const config = { ...DEFAULT_SORT, partitions: 2, fetch: 3 };
  for (const fetch of [0, -1, 2.5, 25, NaN])
    assert.throws(
      () => buildSortRun(runDataFusion, { ...config, fetch }),
      /Fetch/,
    );
  const recording = runDataFusion(`${sortQuery(config)} LIMIT 3`, {
    ...sortRecordingOptions(config),
    drainSort: true,
  });
  assert.throws(
    () => buildSortRun(() => recording, { ...config, fetch: 4 }),
    /partition-local/,
  );
  const events = recording.events.filter(
    (e) =>
      !(
        e.event === "poll" &&
        e.node === 1 &&
        e.result === "end" &&
        e.partition === 0
      ),
  );
  assert.throws(
    () => buildSortRun(() => ({ ...recording, events }), config),
    /Incomplete SortExec recording in P0/,
  );
  for (const row of [
    { k: "5", v: "d" },
    { k: "5", v: "f" },
    { k: "3", v: "i" },
    { k: "3", v: "b" },
  ]) {
    const invalid = structuredClone(recording);
    const output = invalid.events.find(
      (e) => e.event === "poll" && e.node === 1 && e.result === "batch",
    );
    assert.ok(output?.event === "poll" && output.rows);
    output.rows[2] = row;
    assert.throws(
      () => buildSortRun(() => invalid, config),
      /cutoff|Unexpected sorted row/,
    );
  }
});

test("SortExec returns a short partition before its neighbor finishes, without the global merge", () => {
  const run = buildSortRun(runDataFusion, { ...DEFAULT_SORT, partitions: 2 });
  assert.equal(run.nodes[run.root].name, "SortExec");
  const outputs = run.flights.filter((f) => f.from === run.root);
  assert.deepEqual(
    outputs.map((f) => [f.partition, f.rows.map((r) => r.k)]),
    [
      [1, ["1", "2", "5", "9"]],
      [0, ["3", "3", "4", "5"]],
      [0, ["6", "7", "8", null]],
    ],
  );
  const first = run.events.find((e) => e.ids.includes(outputs[0].id))!;
  assert.deepEqual(first.state.nodes[0].endedPartitions, [false, true]);
});

test("all 192 lesson settings preserve partition membership, native key order and chunk sizes", () => {
  for (const c of native.cases.filter((c) => c.inputBatches > 0)) {
    const fixture = sortFixture(c.inputBatches, c.rowsPerBatch);
    for (const partitions of [1, 2, 3, 4]) {
      const run = buildSortRun(runDataFusion, { ...c, partitions });
      const final = run.events.at(-1)!.state.nodes[run.root];
      assert.equal(final.finishedPartitions, partitions);
      assert.equal(run.lanes.length, partitions);
      run.lanes.forEach(({ input, output, sortAt }, p) => {
        const label = `${name(c)} P${p}/${partitions}`;
        const assigned = fixture.filter((_, b) => b % partitions === p);
        assert.deepEqual(
          input.map((f) => f.ids),
          assigned.map((batch) => batch.map((r) => r.v)),
          label,
        );
        assert.ok(
          input.every((f) => f.at < sortAt),
          label,
        );
        assert.ok(
          output.every((f) => f.at > sortAt),
          label,
        );
        const values = new Set(assigned.flat().map((r) => r.v));
        const expected = c.outputs
          .flatMap((b) => b.rows)
          .filter((r) => values.has(r.v));
        const actual = output.flatMap((f) => f.rows);
        assert.deepEqual(
          actual.map((r) => r.k),
          expected.map((r) => (r.k === null ? null : String(r.k))),
          label,
        );
        assert.deepEqual(
          actual.map((r) => `${r.k}:${r.v}`).sort(),
          expected.map((r) => `${r.k}:${r.v}`).sort(),
          label,
        );
        assert.deepEqual(
          output.map((f) => f.rows.length),
          assigned.map((b) => b.length),
          label,
        );
      });
    }
  }
});

test("the lesson rejects invalid counts, an unexpected parent or an incomplete local stream", () => {
  const config = { ...DEFAULT_SORT, partitions: 2 };
  for (const partitions of [0, 1.5, 5])
    assert.throws(
      () => buildSortRun(runDataFusion, { ...config, partitions }),
      /Partitions/,
    );
  const recording = runDataFusion(
    sortQuery(config),
    sortRecordingOptions(config),
  );
  assert.throws(
    () =>
      buildSortRun(
        () => ({ ...recording, nodes: recording.nodes.slice(0, 2) }),
        config,
      ),
    /partition-local/,
  );
  const events = recording.events.filter(
    (e) =>
      !(
        e.event === "poll" &&
        e.node === 1 &&
        e.partition === 1 &&
        e.result === "end"
      ),
  );
  assert.throws(
    () => buildSortRun(() => ({ ...recording, events }), config),
    /Incomplete SortExec recording in P1/,
  );
});

test("DataFusion output batches equal the native fixture, tie order included", () => {
  for (const { config, recording } of recorded) {
    const run = sortRunFromRecording(config, recording);
    const expected = native.cases.find(
      (c) =>
        c.direction === config.direction &&
        c.rowsPerBatch === config.rowsPerBatch &&
        c.inputBatches === config.inputBatches,
    );
    assert.ok(expected, name(config));
    const outputs = run.events.at(-1)!.state.outputs;
    assert.deepEqual(
      outputs.map((batch) => batch.rows.map(keyValue)),
      expected.outputs.map((batch) => batch.rows),
      name(config),
    );
  }
});

test("DataFusion runs follow the model's events, times and keys", () => {
  for (const { config, recording } of recorded) {
    const run = sortRunFromRecording(config, recording);
    const model = runLesson(new SortMachine(config));
    assert.equal(run.time, model.time, name(config));
    assert.deepEqual(
      run.events.map(({ at, kind, partition }) => ({ at, kind, partition })),
      model.events.map(({ at, kind, partition }) => ({ at, kind, partition })),
      name(config),
    );
    run.events.forEach((event, i) =>
      assert.deepEqual(
        comparable(event.state),
        comparable(model.events[i].state),
        `${name(config)} event ${i + 1} (${event.kind})`,
      ),
    );
  }
});

test("rejects a plan that is not SortExec over DataSourceExec", () => {
  const { config, recording } = recorded.at(-1)!;
  const coalesced: DataFusionRecording = {
    ...recording,
    nodes: [
      ...recording.nodes,
      {
        node: 2,
        name: "CoalesceBatchesExec",
        display: "CoalesceBatchesExec",
        children: [],
        partitions: 1,
      },
    ],
  };
  assert.throws(
    () => sortRunFromRecording(config, coalesced),
    /Expected SortExec over DataSourceExec/,
  );
});

test("rejects a recording that stops before SortExec finishes", () => {
  const { config, recording } = recorded.at(-1)!;
  const lastBatch = recording.events
    .map((e) => e.event === "poll" && e.result === "batch")
    .lastIndexOf(true);
  const truncated = {
    ...recording,
    events: recording.events.slice(0, lastBatch),
  };
  assert.throws(
    () => sortRunFromRecording(config, truncated),
    /ended before SortExec finished/,
  );
});
