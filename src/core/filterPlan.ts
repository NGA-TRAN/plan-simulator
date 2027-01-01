import { COMPARISONS, filterResult, type FilterConfig } from "./filter.ts";
import { choice, integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  checkTime,
  workingAt,
  type PlanStream,
  type PlanRow,
} from "./planStream.ts";
import { BatchAssembler } from "./repartition.ts";

export type FilterPlan = { partitions: number; column: string } & (
  | { comparison: "IS NULL"; threshold?: never }
  | {
      comparison: Exclude<FilterConfig["comparison"], "IS NULL">;
      threshold: number;
    }
);
export type FilterStream = PlanStream & { outputBatchSize: number };

function checkInt32(value: number, name: string) {
  integer(value, name, -2147483648, 2147483647);
}

/** One assembler per partition. The illustrative schedule drains all ready
 * batches at each input boundary, including the final flush on EOF. */
export function prepareFilter(supplied: FilterPlan, stream?: FilterStream) {
  const plan = structuredClone(supplied);
  checkOptions(
    plan,
    ["partitions", "column", "comparison", "threshold"],
    "filter",
  );
  checkPartitions(plan.partitions);
  choice(plan.comparison, COMPARISONS, "comparison");
  if (!plan.column.trim()) throw new Error("Missing predicate column");
  if (plan.comparison !== "IS NULL") checkInt32(plan.threshold, "threshold");
  if (!stream) return { plan };
  const input = structuredClone(stream);
  checkStream(plan.partitions, input);
  const parts = input.batches.map((part, p) => {
    const assembler = new BatchAssembler<PlanRow>(input.outputBatchSize);
    const outputs: { id: string; at: number; rows: PlanRow[] }[] = [];
    const emit = (at: number, batches: PlanRow[][]) => {
      for (const rows of batches)
        outputs.push({ at, id: `P${p}-B${outputs.length + 1}`, rows });
    };
    const matches: PlanRow[] = [];
    const evaluations = part.map((batch) => {
      const decisions = batch.rows.map((row) => {
        const value = row.cells[plan.column];
        if (
          !Object.hasOwn(row.cells, plan.column) ||
          (value !== null && typeof value !== "number")
        )
          throw new Error(`Expected nullable Int32 column ${plan.column}`);
        if (value !== null) checkInt32(value, plan.column);
        return filterResult(value, plan);
      });
      const selected = batch.rows.filter((_, i) => decisions[i] === "TRUE");
      for (const row of selected) matches.push(row);
      emit(batch.at, assembler.push(selected));
      return { at: batch.at, decisions, matched: matches.length };
    });
    emit(input.endAt[p], assembler.finish());
    return { evaluations, matches, outputs };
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

export type PreparedFilter = ReturnType<typeof prepareFilter>;
export function filterFrame(
  { plan, run }: PreparedFilter,
  time: number,
  // A pull consumer may receive a final flush before it observes output EOF.
  outputEndAt?: readonly number[],
) {
  checkTime(time);
  if (!run) return { plan, time, working: undefined, snapshot: undefined };
  const ended = (outputEndAt ?? run.input.endAt).map((at) => at <= time);
  const evaluated = run.parts.map((p) =>
    p.evaluations.filter((e) => e.at <= time),
  );
  const outputs = run.parts.map((p) => p.outputs.filter((b) => b.at <= time));
  const matched = evaluated.map((events) => events.at(-1)?.matched ?? 0);
  const buffered = run.parts.map(({ matches }, p) => {
    const returned = outputs[p].reduce((n, b) => n + b.rows.length, 0);
    return matches.slice(returned, matched[p]);
  });
  const decisions = evaluated.map((events) => events.map((e) => e.decisions));
  return {
    plan,
    time,
    working: workingAt(run.input, time),
    snapshot: {
      ended,
      done: ended.every(Boolean),
      decisions,
      matched,
      buffered,
      outputs,
    },
  };
}
