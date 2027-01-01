import type { IntegerExpression, IntegerOperand, Value } from "./types.ts";

function operand(input: IntegerOperand, cells: Value[]) {
  if ("literal" in input) return input.literal;
  const value = cells[input.slot];
  if (value === null || typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value))
    return BigInt(value);
  throw new Error("ProjectionExec expected an integer input");
}

/** DF56 default (non-ANSI) signed arithmetic. Keep intermediates exact even
 * for Int32 multiplication; only narrow at the Arrow result width. */
export function projectValue(expr: number | IntegerExpression, cells: Value[]) {
  if (typeof expr === "number") return cells[expr];
  const left = operand(expr.left, cells);
  if (!expr.binary || left === null) return left;
  const right = operand(expr.binary.right, cells);
  if (right === null) return null;
  const bits = expr.type === "Int32" ? 32 : 64;
  let result: bigint;
  switch (expr.binary.op) {
    case "+":
      result = left + right;
      break;
    case "-":
      result = left - right;
      break;
    case "*":
      result = left * right;
      break;
    case "/":
      if (right === 0n) throw new Error("ProjectionExec: division by zero");
      result = left / right;
      if (BigInt.asIntN(bits, result) !== result)
        throw new Error(`ProjectionExec: ${expr.type} division overflow`);
      break;
  }
  const signed = BigInt.asIntN(bits, result);
  return bits === 32 ? Number(signed) : signed;
}
