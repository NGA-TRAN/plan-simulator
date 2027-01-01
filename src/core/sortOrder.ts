import { choice, integer } from "./lessonTrace.ts";
import {
  checkOptions,
  checkPartitions,
  checkStream,
  type PlanRow,
  type PlanStream,
} from "./planStream.ts";
import { compareSortKeys, SORT_DIRECTIONS, type SortConfig } from "./sort.ts";

/** One nullable Int32 column, default null placement follows DF's nulls_max. */
export type SortOrder = {
  partitions: number;
  column: string;
  direction: SortConfig["direction"];
  nullsFirst?: boolean;
  fetch?: number | null;
};
export type SortStream = PlanStream & { outputBatchSize: number };

export function checkSortOrder(plan: SortOrder, kind: "sort" | "merge") {
  const options = ["partitions", "column", "direction", "nullsFirst", "fetch"];
  if (kind === "sort") options.push("preservePartitioning", "inputOrdered");
  checkOptions(plan, options, kind);
  checkPartitions(plan.partitions);
  choice(plan.direction, SORT_DIRECTIONS, "sort direction");
  if (typeof plan.column !== "string" || !plan.column.trim())
    throw new Error("Missing sort column");
  if (plan.nullsFirst !== undefined && typeof plan.nullsFirst !== "boolean")
    throw new Error("Expected boolean nullsFirst");
  if (plan.fetch != null)
    integer(plan.fetch, "Fetch", 1, Number.MAX_SAFE_INTEGER);
}

export function checkSortStream(plan: SortOrder, input: SortStream) {
  checkStream(plan.partitions, input);
  integer(
    input.outputBatchSize,
    "Output batch size",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const { column, direction, nullsFirst } = plan;
  for (const part of input.batches) {
    for (const batch of part) {
      for (const { cells } of batch.rows) {
        const key = cells[column];
        if (
          !Object.hasOwn(cells, column) ||
          (key !== null && typeof key !== "number")
        )
          throw new Error(`Expected nullable Int32 column ${column}`);
        if (key !== null) integer(key, column, -2147483648, 2147483647);
      }
    }
  }
  return (a: PlanRow, b: PlanRow) =>
    compareSortKeys(
      a.cells[column] as number | null,
      b.cells[column] as number | null,
      direction,
      nullsFirst,
    );
}
