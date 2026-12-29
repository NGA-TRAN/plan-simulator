export type ColumnFlowExpression = Readonly<{
  kind: string;
  output: string;
  input?: string;
  inputs?: readonly string[];
}>;

export const projectionColumnLabel = (column: string) =>
  column === "a * b" ? "a × b" : column;
export const projectionValueLabel = (value: unknown) =>
  value === null ? "NULL" : String(value);
export const projectionExpressionInputs = (
  expression: ColumnFlowExpression,
): readonly string[] =>
  expression.inputs
    ? expression.inputs
    : expression.input
      ? [expression.input]
      : [];

export function projectionColumns(columns: readonly string[], width: number) {
  const weights = columns.map((column) =>
    column === "date_bin(timestamp)" ? 2 : 1,
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let left = 0;
  return columns.map((column, index) => {
    const columnWidth = (width * weights[index]) / total;
    const placement = { column, x: left + columnWidth / 2, width: columnWidth };
    left += columnWidth;
    return placement;
  });
}
