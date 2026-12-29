import { choice, integer, LessonMachine } from "./lessonTrace.ts";
import type { LessonState } from "./lessonTrace.ts";
export type ProjectionConfig = {
  preset: "arithmetic" | "date-bin" | "select" | "time-bin" | "empty";
  width: number;
  origin: number;
  partitions: number;
  rowsPerBatch: number;
  batchesPerPartition: number;
  dropKey: boolean;
};
export const DEFAULT_PROJECTION: ProjectionConfig = {
  preset: "arithmetic",
  width: 60,
  origin: 0,
  partitions: 1,
  rowsPerBatch: 2,
  batchesPerPartition: 4,
  dropKey: false,
};
export type ProjectionInput = {
  id: string;
  key: string;
  timestamp: number | null;
  value: number;
};
export type ArithmeticProjectionInput = { id: string; a: number; b: number };
export type ProjectionRow = ProjectionInput | ArithmeticProjectionInput;
export type ProjectedRow = {
  id: string;
  cells: Record<string, number | string | null>;
};
export type ProjectedBatch = {
  id: string;
  columns: string[];
  rows: ProjectedRow[];
};
export type ProjectionColumn = "a" | "b" | "key" | "timestamp" | "value";
export type ProjectionExpression = Readonly<
  | { kind: "column"; input: ProjectionColumn; output: string }
  | { kind: "add" | "multiply"; inputs: readonly ["a", "b"]; output: string }
  | {
      kind: "date-bin";
      input: "timestamp";
      output: string;
      width: number;
      origin: number;
    }
>;
export function projectionExpressions(
  config: ProjectionConfig,
): readonly ProjectionExpression[] {
  const column = (
    input: ProjectionColumn,
    output: string = input,
  ): ProjectionExpression => ({ kind: "column", input, output });
  const bin = (output: string): ProjectionExpression => ({
    kind: "date-bin",
    input: "timestamp",
    output,
    width: config.width,
    origin: config.origin,
  });
  switch (config.preset) {
    case "arithmetic":
      return [
        column("a"),
        { kind: "add", inputs: ["a", "b"], output: "a + b" },
        { kind: "multiply", inputs: ["a", "b"], output: "a * b" },
      ];
    case "date-bin":
      return [column("key"), bin("date_bin(timestamp)"), column("value")];
    case "select":
      return [
        column("value", "reading"),
        ...(config.dropKey ? [] : [column("key", "category")]),
      ];
    case "time-bin":
      return [
        ...(config.dropKey ? [] : [column("key")]),
        bin("window"),
        column("value", "reading"),
      ];
    case "empty":
      return [];
  }
}
function projectRow(
  row: ProjectionRow,
  expressions: readonly ProjectionExpression[],
): ProjectedRow {
  const cells: ProjectedRow["cells"] = {};
  for (const expression of expressions) {
    if (expression.kind === "column") {
      if (expression.input === "a" || expression.input === "b") {
        if (!("a" in row))
          throw new Error(
            `Projection ${expression.output}: arithmetic input column is missing`,
          );
        cells[expression.output] = row[expression.input];
      } else {
        if (!("key" in row))
          throw new Error(
            `Projection ${expression.output}: source input column is missing`,
          );
        cells[expression.output] = row[expression.input];
      }
    } else if (expression.kind === "date-bin") {
      if (!("timestamp" in row))
        throw new Error(
          `Projection ${expression.output}: timestamp is missing`,
        );
      cells[expression.output] = dateBin(
        row[expression.input],
        expression.width,
        expression.origin,
      );
    } else {
      if (!("a" in row))
        throw new Error(
          `Projection ${expression.output}: arithmetic inputs are missing`,
        );
      const [left, right] = expression.inputs.map((input) => row[input]);
      cells[expression.output] =
        expression.kind === "add" ? left + right : left * right;
    }
  }
  return { id: row.id, cells };
}
export type ProjectionState = LessonState & {
  outputs: ProjectedBatch[][];
  consumed: number[];
};
export function dateBin(
  timestamp: number | null,
  width: number,
  origin: number,
) {
  integer(width, "Bin width", 1, 86400);
  integer(origin, "Origin", -1000000, 1000000);
  if (timestamp === null) return null;
  integer(timestamp, "Timestamp", -1000000000, 1000000000);
  return origin + Math.floor((timestamp - origin) / width) * width;
}
export function projectionFixture(partitions: number) {
  integer(partitions, "Partitions", 1, 3);
  const parts: ProjectionInput[][] = Array.from(
    { length: partitions },
    () => [],
  );
  [-1, 0, 59, 60, 61, null].forEach((timestamp, i) =>
    parts[i % partitions].push({
      id: `R${i + 1}`,
      key: "ABC"[i % 3],
      timestamp,
      value: (i + 1) * 10,
    }),
  );
  return parts;
}
/** Two example columns; a projection can accept a wider input schema. */
export function arithmeticProjectionFixture(
  partitions: number,
  batchesPerPartition: number,
  rowsPerBatch: number,
) {
  integer(partitions, "Partitions", 1, 3);
  integer(batchesPerPartition, "Input batches per partition", 1, 12);
  integer(rowsPerBatch, "Rows per batch", 1, 3);
  const parts: ArithmeticProjectionInput[][] = Array.from(
    { length: partitions },
    () => [],
  );
  for (let i = 0; i < partitions * batchesPerPartition * rowsPerBatch; i++) {
    parts[i % partitions].push({
      id: `R${i + 1}`,
      a: i + 1,
      b: [2, 4, 1, 3, 0, -2][i % 6],
    });
  }
  return parts;
}
export function dateBinProjectionFixture(
  partitions: number,
  batchesPerPartition: number,
  rowsPerBatch: number,
) {
  integer(partitions, "Partitions", 1, 3);
  integer(batchesPerPartition, "Input batches per partition", 1, 12);
  integer(rowsPerBatch, "Rows per batch", 1, 3);
  const parts: ProjectionInput[][] = Array.from(
    { length: partitions },
    () => [],
  );
  const timestamps = [-1, 0, 59, 60, 61, null, 119, 120];
  for (let i = 0; i < partitions * batchesPerPartition * rowsPerBatch; i++) {
    parts[i % partitions].push({
      id: `R${i + 1}`,
      key: "ABC"[i % 3],
      timestamp: timestamps[i % timestamps.length],
      value: (i + 1) * 10,
    });
  }
  return parts;
}
export class ProjectionMachine extends LessonMachine<ProjectionState> {
  readonly config: ProjectionConfig;
  readonly inputs: ProjectionRow[][];
  readonly expressions: readonly ProjectionExpression[];
  constructor(config: ProjectionConfig) {
    choice(
      config.preset,
      ["arithmetic", "date-bin", "select", "time-bin", "empty"],
      "projection",
    );
    integer(config.rowsPerBatch, "Rows per batch", 1, 3);
    dateBin(0, config.width, config.origin);
    const inputs: ProjectionRow[][] =
      config.preset === "arithmetic"
        ? arithmeticProjectionFixture(
            config.partitions,
            config.batchesPerPartition,
            config.rowsPerBatch,
          )
        : config.preset === "date-bin"
          ? dateBinProjectionFixture(
              config.partitions,
              config.batchesPerPartition,
              config.rowsPerBatch,
            )
          : projectionFixture(config.partitions);
    super({
      status: "running",
      outputs: inputs.map(() => []),
      consumed: inputs.map(() => 0),
    });
    this.config = { ...config };
    this.inputs = inputs;
    this.expressions = projectionExpressions(config);
    let last = 0;
    inputs.forEach((rows, p) => {
      for (let i = 0; i < rows.length; i += config.rowsPerBatch) {
        const source = rows.slice(i, i + config.rowsPerBatch);
        const at = (i / config.rowsPerBatch + 1) * 2;
        last = Math.max(last, at);
        this.schedule(at, () => {
          this.state.consumed[p] += source.length;
          this.record(
            "input",
            p,
            source.map((r) => r.id),
          );
          // ProjectionStream maps one ready input batch within the same poll.
          const projected = source.map((row) =>
            projectRow(row, this.expressions),
          );
          this.state.outputs[p].push({
            id: `P${p}-B${i / config.rowsPerBatch + 1}`,
            columns: this.expressions.map((expression) => expression.output),
            rows: projected,
          });
          this.record(
            "output",
            p,
            source.map((r) => r.id),
          );
        });
      }
    });
    this.schedule(last + 0.1, () => this.complete());
  }
}
