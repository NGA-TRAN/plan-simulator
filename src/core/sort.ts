import { choice, integer, LessonMachine } from "./lessonTrace.ts";
import type { LessonState } from "./lessonTrace.ts";

/** Full in-memory SortExec of one partition: no fetch, no spill. */
export type SortConfig = {
  direction: "asc" | "desc";
  rowsPerBatch: number;
  inputBatches: number;
};
export const DEFAULT_SORT: SortConfig = {
  direction: "asc",
  rowsPerBatch: 4,
  inputBatches: 3,
};
export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export const MAX_SORT_ROWS_PER_BATCH = 4;
export const MAX_SORT_INPUT_BATCHES = 6;

export type SortRow = {
  id: string;
  k: number | null;
  v: string;
  inputBatch: number;
};
export type SortedBatch = { id: string; rows: SortRow[] };
export type SortState = LessonState & {
  consumedBatches: number;
  inputEnded: boolean;
  /** Rows held by the operator: arrival order before the sort, sorted after. */
  bufferedRows: SortRow[];
  sorted: boolean;
  outputs: SortedBatch[];
};

const FIXTURE_KEYS = [7, 3, null, 5, 1, 5, 9, 2, 4, 8, 3, 6] as const;

/** Repeats the 12-row key sequence; values stay distinct (a…l, then a2…l2). */
export function sortFixture(inputBatches: number, rowsPerBatch: number) {
  integer(inputBatches, "Input batches", 0, MAX_SORT_INPUT_BATCHES);
  integer(rowsPerBatch, "Rows per batch", 1, MAX_SORT_ROWS_PER_BATCH);
  return Array.from({ length: inputBatches }, (_, b) =>
    Array.from({ length: rowsPerBatch }, (_, r): SortRow => {
      const i = b * rowsPerBatch + r;
      const cycle = Math.floor(i / FIXTURE_KEYS.length);
      const letter = "abcdefghijkl"[i % FIXTURE_KEYS.length];
      return {
        id: `R${i + 1}`,
        k: FIXTURE_KEYS[i % FIXTURE_KEYS.length],
        v: cycle === 0 ? letter : `${letter}${cycle + 1}`,
        inputBatch: b,
      };
    }),
  );
}

/** DataFusion's default `nulls_max`: NULL sorts last ascending, first descending. */
export function compareSortKeys(
  a: number | null,
  b: number | null,
  direction: SortConfig["direction"],
  nullsFirst = direction === "desc",
) {
  if (a === b) return 0;
  if (a === null) return nullsFirst ? -1 : 1;
  if (b === null) return nullsFirst ? 1 : -1;
  const ascending = a < b ? -1 : a > b ? 1 : 0;
  return direction === "asc" ? ascending : -ascending;
}

export class SortMachine extends LessonMachine<SortState> {
  readonly config: SortConfig;
  readonly inputs: SortRow[][];
  constructor(config: SortConfig) {
    choice(config.direction, SORT_DIRECTIONS, "sort direction");
    const inputs = sortFixture(config.inputBatches, config.rowsPerBatch);
    super({
      status: "running",
      consumedBatches: 0,
      inputEnded: false,
      bufferedRows: [],
      sorted: false,
      outputs: [],
    });
    this.config = { ...config };
    this.inputs = inputs;
    inputs.forEach((batch, b) =>
      this.schedule((b + 1) * 2, () => {
        this.state.consumedBatches++;
        this.state.bufferedRows.push(...batch);
        this.record(
          "input",
          0,
          batch.map((row) => row.id),
        );
      }),
    );
    const inputEnd = inputs.length * 2 + 1;
    this.schedule(inputEnd, () => {
      this.state.inputEnded = true;
      this.record("input-end");
      if (!this.state.bufferedRows.length) return this.complete();
      // Small inputs concatenate every buffered batch and sort once. JS sort is
      // stable; native ties have no guaranteed order.
      this.state.bufferedRows.sort((a, b) =>
        compareSortKeys(a.k, b.k, config.direction),
      );
      this.state.sorted = true;
      this.record(
        "sort",
        0,
        this.state.bufferedRows.map((row) => row.id),
      );
      this.emitChunks(inputEnd + 1);
    });
  }
  private emitChunks(firstAt: number) {
    const chunks = Math.ceil(
      this.state.bufferedRows.length / this.config.rowsPerBatch,
    );
    for (let c = 0; c < chunks; c++) {
      this.schedule(firstAt + c, () => {
        const rows = this.state.bufferedRows.splice(
          0,
          this.config.rowsPerBatch,
        );
        this.state.outputs.push({ id: `S${c + 1}`, rows });
        this.record(
          "output",
          0,
          rows.map((row) => row.id),
        );
      });
    }
    this.schedule(firstAt + chunks - 1 + 0.1, () => this.complete());
  }
}
