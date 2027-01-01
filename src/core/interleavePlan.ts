import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  workingAt,
  type PlanBatch,
  type PlanStream,
} from "./planStream.ts";

export type InterleavePlan = {
  inputs: number;
  partitions: number;
};

export type InterleaveStreams = {
  /** One complete PlanStream per child plan, each with `plan.partitions` partitions. */
  inputs: readonly PlanStream[];
  /** Per-output-partition complete delivery order by batch ID. Required for cross-input ties. */
  order?: readonly (readonly string[] | undefined)[];
};

function partitionDeliveries(
  inputs: readonly PlanStream[],
  partition: number,
  order: readonly string[] | undefined,
) {
  const all = inputs.flatMap((stream, input) =>
    stream.batches[partition].map((batch, index) => ({ input, index, batch })),
  );
  if (order === undefined) {
    all.sort((a, b) => a.batch.at - b.batch.at);
    if (
      all.some(
        ({ input, batch }, i) =>
          i > 0 &&
          all[i - 1].batch.at === batch.at &&
          all[i - 1].input !== input,
      )
    )
      throw new Error(
        `Simultaneous interleave inputs in partition ${partition} require an explicit batch order`,
      );
    return all;
  }
  if (!Array.isArray(order) || order.length !== all.length)
    throw new Error(
      `Expected a complete interleave batch order for partition ${partition}`,
    );
  const byId = new Map(all.map((item) => [item.batch.id, item]));
  const next = inputs.map(() => 0);
  let previous = 0;
  return Array.from(order, (id) => {
    const item = byId.get(id);
    if (!item || item.index !== next[item.input] || item.batch.at < previous)
      throw new Error(
        `Invalid interleave order in partition ${partition} at batch ${id}`,
      );
    previous = item.batch.at;
    next[item.input]++;
    return item;
  });
}

function checkUniqueAcrossInputs(inputs: readonly PlanStream[]) {
  const batchIds = new Set<string>();
  const rowIds = new Set<string>();
  for (const stream of inputs) {
    for (const part of stream.batches) {
      for (const batch of part) {
        if (batchIds.has(batch.id))
          throw new Error(`Duplicate batch ID across inputs: ${batch.id}`);
        batchIds.add(batch.id);
        for (const row of batch.rows) {
          if (rowIds.has(row.id))
            throw new Error(`Duplicate row ID across inputs: ${row.id}`);
          rowIds.add(row.id);
        }
      }
    }
  }
}

/** Each output partition independently interleaves its matching input streams. */
export function prepareInterleave(
  supplied: InterleavePlan,
  streams?: InterleaveStreams,
) {
  const plan = structuredClone(supplied);
  checkOptions(plan, ["inputs", "partitions"], "interleave");
  if (!Number.isSafeInteger(plan.inputs) || plan.inputs < 1)
    throw new Error("Invalid input count");
  checkPartitions(plan.partitions);
  if (!streams) return { plan };

  const input = structuredClone(streams);
  if (!Array.isArray(input.inputs) || input.inputs.length !== plan.inputs)
    throw new Error("Expected one stream per input branch");
  const branchStreams: readonly PlanStream[] = input.inputs;
  if (
    input.order !== undefined &&
    (!Array.isArray(input.order) || input.order.length !== plan.partitions)
  )
    throw new Error("Expected an order entry for each output partition");
  for (const stream of branchStreams) checkStream(plan.partitions, stream);
  checkUniqueAcrossInputs(branchStreams);

  const outputs: (PlanBatch & { input: number })[][] = [];
  const endAt: number[] = [];
  for (let p = 0; p < plan.partitions; p++) {
    const delivered = partitionDeliveries(branchStreams, p, input.order?.[p]);
    outputs.push(
      delivered.map(({ input: b, batch }) => ({ ...batch, input: b })),
    );
    endAt.push(branchStreams.reduce((max, s) => Math.max(max, s.endAt[p]), 0));
  }
  const duration = endAt.reduce((a, b) => Math.max(a, b), 0);
  return {
    plan,
    run: {
      inputs: branchStreams,
      outputs,
      endAt,
      duration,
    },
  };
}

export type PreparedInterleave = ReturnType<typeof prepareInterleave>;

export function interleaveFrame(
  { plan, run }: PreparedInterleave,
  time: number,
) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const ended = run.endAt.map((at) => at <= time);
  const done = ended.every(Boolean);
  return {
    plan,
    time,
    working: done
      ? []
      : run.inputs.flatMap((stream, input) =>
          workingAt(stream, time).map((item) => ({ input, ...item })),
        ),
    snapshot: {
      reads: run.inputs.map((stream) =>
        stream.batches.map((part) => part.filter((b) => b.at <= time)),
      ),
      inputEnded: run.inputs.map((stream) =>
        stream.endAt.map((at) => at <= time),
      ),
      outputs: run.outputs.map((part) => part.filter((b) => b.at <= time)),
      ended,
      done,
    },
  };
}
