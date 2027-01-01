import {
  FRAME_SPECS,
  WINDOW_FRAMES,
  type WindowFrameKind,
} from "./boundedWindowAggRecording.ts";
import { choice, integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  workingAt,
  type PlanRow,
  type PlanStream,
} from "./planStream.ts";

export type BoundedWindowAggPlan = {
  partitions: number;
  partitionColumn: string;
  orderColumn: string;
  valueColumn: string;
  outputColumn: string;
  frame: WindowFrameKind;
};

export type BoundedWindowAggOutputRow = PlanRow & {
  frameIds: string[];
};

export type BoundedWindowAggOutputBatch = {
  id: string;
  at: number;
  rows: BoundedWindowAggOutputRow[];
};

export type BoundedWindowAggRetained =
  | { kind: "empty" }
  | { kind: "sliding"; group: string; rows: PlanRow[] }
  | { kind: "running"; group: string; sum: number | null; count: number }
  | {
      kind: "lookahead";
      group: string;
      waiting: PlanRow[];
      context: PlanRow[];
    };

type ParsedEntry = {
  row: PlanRow;
  group: string;
  order: number;
  value: number | null;
};

type PartitionStep = {
  at: number;
  closedGroups: string[];
  buffered: PlanRow[];
  retained: BoundedWindowAggRetained;
};

function checkInt32(value: number, name: string) {
  integer(value, name, -2147483648, 2147483647);
}

function checkColumnName(value: string, label: string) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`Missing ${label} column`);
}

function readEntry(row: PlanRow, plan: BoundedWindowAggPlan): ParsedEntry {
  const group = row.cells[plan.partitionColumn];
  if (
    !Object.hasOwn(row.cells, plan.partitionColumn) ||
    typeof group !== "string"
  )
    throw new Error(`Expected non-null Utf8 column ${plan.partitionColumn}`);

  const order = row.cells[plan.orderColumn];
  if (!Object.hasOwn(row.cells, plan.orderColumn) || typeof order !== "number")
    throw new Error(`Expected non-null Int32 column ${plan.orderColumn}`);
  checkInt32(order, plan.orderColumn);

  const value = row.cells[plan.valueColumn];
  if (
    !Object.hasOwn(row.cells, plan.valueColumn) ||
    (value !== null && typeof value !== "number")
  )
    throw new Error(`Expected nullable Int32 column ${plan.valueColumn}`);
  if (value !== null) checkInt32(value, plan.valueColumn);

  return { row, group, order, value };
}

function evaluateRow(
  groupEntries: ParsedEntry[],
  indexInGroup: number,
  plan: BoundedWindowAggPlan,
): BoundedWindowAggOutputRow {
  const spec = FRAME_SPECS[plan.frame];
  const start =
    spec.preceding === null ? 0 : Math.max(0, indexInGroup - spec.preceding);
  const end = Math.min(groupEntries.length, indexInGroup + spec.following + 1);
  const slice = groupEntries.slice(start, end);
  let sum = 0;
  let hasValue = false;
  for (const entry of slice) {
    if (entry.value !== null) {
      sum += entry.value;
      hasValue = true;
    }
  }
  const source = groupEntries[indexInGroup].row;
  return {
    ...source,
    cells: {
      ...source.cells,
      [plan.outputColumn]: hasValue ? sum : null,
    },
    frameIds: slice.map((entry) => entry.row.id),
  };
}

function sumEntries(entries: ParsedEntry[]): number | null {
  let sum = 0;
  let hasValue = false;
  for (const entry of entries) {
    if (entry.value !== null) {
      sum += entry.value;
      hasValue = true;
    }
  }
  return hasValue ? sum : null;
}

function summarizeRetained(
  received: ParsedEntry[],
  emittedCount: number,
  inputEnded: boolean,
  frame: WindowFrameKind,
): BoundedWindowAggRetained {
  const activeGroup = received.at(-1)?.group;
  if (!activeGroup || (inputEnded && emittedCount === received.length))
    return { kind: "empty" };
  if (frame === "2-preceding") {
    const activeRows = received
      .filter((e) => e.group === activeGroup)
      .map((e) => e.row);
    return { kind: "sliding", group: activeGroup, rows: activeRows.slice(-2) };
  }
  if (frame === "running") {
    const activeEntries = received.filter((e) => e.group === activeGroup);
    return {
      kind: "running",
      group: activeGroup,
      sum: sumEntries(activeEntries),
      count: activeEntries.length,
    };
  }
  const waiting = received.slice(emittedCount).map((e) => e.row);
  if (!waiting.length) return { kind: "empty" };
  const waitGroup = received[emittedCount].group;
  const groupEntries = received.filter((e) => e.group === waitGroup);
  const firstWaitIndex = groupEntries.findIndex(
    (e) => e.row.id === waiting[0].id,
  );
  const context =
    firstWaitIndex > 0 ? [groupEntries[firstWaitIndex - 1].row] : [];
  return { kind: "lookahead", group: waitGroup, waiting, context };
}

/** One independent sorted window stream per partition. Each arrival evaluates
 * all rows whose bounded frame is now complete; EOF flushes any lookahead tail. */
export function prepareBoundedWindowAgg(
  supplied: BoundedWindowAggPlan,
  stream?: PlanStream,
) {
  const plan = structuredClone(supplied);
  checkOptions(
    plan,
    [
      "partitions",
      "partitionColumn",
      "orderColumn",
      "valueColumn",
      "outputColumn",
      "frame",
    ],
    "bounded window agg",
  );
  checkPartitions(plan.partitions);
  checkColumnName(plan.partitionColumn, "partition");
  checkColumnName(plan.orderColumn, "order");
  checkColumnName(plan.valueColumn, "value");
  checkColumnName(plan.outputColumn, "output");
  if (
    plan.outputColumn === plan.partitionColumn ||
    plan.outputColumn === plan.orderColumn ||
    plan.outputColumn === plan.valueColumn
  )
    throw new Error(`Output column ${plan.outputColumn} collides with input`);
  choice(plan.frame, WINDOW_FRAMES, "frame");
  if (!stream) return { plan };

  const input = structuredClone(stream);
  checkStream(plan.partitions, input);
  const spec = FRAME_SPECS[plan.frame];

  const parts = input.batches.map((part, p) => {
    const received: ParsedEntry[] = [];
    const groups = new Map<string, ParsedEntry[]>();
    const groupOrder: string[] = [];
    const closedGroups: string[] = [];
    const outputs: BoundedWindowAggOutputBatch[] = [];
    const steps: PartitionStep[] = [];
    let emittedCount = 0;

    const flushReady = (at: number, isEnd: boolean) => {
      const activeGroup = received.at(-1)?.group;
      const ready: BoundedWindowAggOutputRow[] = [];
      while (emittedCount < received.length) {
        const entry = received[emittedCount];
        const groupEntries = groups.get(entry.group)!;
        const indexInGroup = groupEntries.indexOf(entry);
        const groupClosed = isEnd || entry.group !== activeGroup;
        const hasLookahead =
          spec.following === 0 ||
          indexInGroup + spec.following + 1 < groupEntries.length;
        if (!groupClosed && !hasLookahead) break;
        ready.push(evaluateRow(groupEntries, indexInGroup, plan));
        emittedCount += 1;
      }
      if (ready.length > 0) {
        outputs.push({
          id: `P${p}-B${outputs.length + 1}`,
          at,
          rows: ready,
        });
      }
      if (isEnd && activeGroup && !closedGroups.includes(activeGroup)) {
        closedGroups.push(activeGroup);
      }
      steps.push({
        at,
        closedGroups: [...closedGroups],
        buffered: received.slice(emittedCount).map((e) => e.row),
        retained: summarizeRetained(received, emittedCount, isEnd, plan.frame),
      });
    };

    for (const batch of part) {
      for (const row of batch.rows) {
        const entry = readEntry(row, plan);
        const prev = received.at(-1);
        if (
          prev &&
          (entry.group < prev.group ||
            (entry.group === prev.group && entry.order < prev.order))
        ) {
          throw new Error(
            `Partition ${p} input is not sorted by (${plan.partitionColumn}, ${plan.orderColumn})`,
          );
        }
        received.push(entry);
        let list = groups.get(entry.group);
        if (!list) {
          list = [];
          groups.set(entry.group, list);
          groupOrder.push(entry.group);
        }
        list.push(entry);
      }
      if (groupOrder.length > 1) {
        for (const group of groupOrder.slice(0, -1)) {
          if (!closedGroups.includes(group)) closedGroups.push(group);
        }
      }
      flushReady(batch.at, false);
    }

    flushReady(input.endAt[p], true);
    return { outputs, steps };
  });

  return {
    plan,
    run: {
      input,
      parts,
      duration: input.endAt.reduce((a, b) => Math.max(a, b), 0),
    },
  };
}

export type PreparedBoundedWindowAgg = ReturnType<
  typeof prepareBoundedWindowAgg
>;

export function boundedWindowAggFrame(
  { plan, run }: PreparedBoundedWindowAgg,
  time: number,
) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const ended = run.input.endAt.map((at) => at <= time);
  const outputs = run.parts.map((part) =>
    part.outputs.filter((batch) => batch.at <= time),
  );
  const latestStep = run.parts.map((part) =>
    part.steps.filter((step) => step.at <= time).at(-1),
  );
  return {
    plan,
    time,
    working: workingAt(run.input, time),
    snapshot: {
      ended,
      done: ended.every(Boolean),
      closedGroups: latestStep.map((s) => s?.closedGroups ?? []),
      buffered: latestStep.map((s) => s?.buffered ?? []),
      retained: latestStep.map(
        (s) => s?.retained ?? ({ kind: "empty" } as BoundedWindowAggRetained),
      ),
      outputs,
    },
  };
}
