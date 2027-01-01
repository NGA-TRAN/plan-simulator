import { checkOptions } from "../planStream.ts";
import type { Field, Row } from "./types.ts";

export type OrderKey = {
  slot: number;
  descending: boolean;
  nullsFirst: boolean;
};
export const orderTypes = ["Int32", "Int64", "UInt64", "Utf8"] as const;

// Arrow's binary Utf8 order follows Unicode scalar values. JavaScript "<"
// compares UTF-16 code units, which disagrees across the surrogate range.
function compareUtf8(a: string, b: string) {
  for (let i = 0; i < Math.min(a.length, b.length);) {
    const left = a.codePointAt(i)!,
      right = b.codePointAt(i)!;
    if (left !== right) return left - right;
    i += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

export function checkKey(row: Row, slot: number, { type, nullable }: Field) {
  const v = row.cells[slot];
  if (v === null && nullable) return;
  if (type === "Utf8" && typeof v === "string" && !/[\uD800-\uDFFF]/u.test(v))
    return;
  if (type === "Int32" && typeof v === "number" && (v | 0) === v) return;
  if (type === "Int64" && typeof v === "bigint" && BigInt.asIntN(64, v) === v)
    return;
  if (type === "UInt64" && typeof v === "bigint" && BigInt.asUintN(64, v) === v)
    return;
  throw new Error(`Invalid ${type} key at slot ${slot}`);
}

export function ordering(keys: OrderKey[], schema: Field[], input: Field[]) {
  if (
    schema.length !== input.length ||
    input.some(
      ({ name, type, nullable }, i) =>
        schema[i].name !== name ||
        schema[i].type !== type ||
        schema[i].nullable !== nullable,
    )
  )
    throw new Error("Ordering must preserve the input schema");
  if (!Array.isArray(keys) || !keys.length || keys.length > 16)
    throw new Error("Ordering requires 1–16 keys");
  for (const key of keys) {
    checkOptions(key, ["slot", "descending", "nullsFirst"], "ordering key");
    const { slot, descending, nullsFirst } = key;
    if (
      !Number.isInteger(slot) ||
      !orderTypes.some((t) => t === input[slot]?.type) ||
      typeof descending !== "boolean" ||
      typeof nullsFirst !== "boolean"
    )
      throw new Error(`Unsupported ordering key at slot ${slot}`);
  }
  return (a: Row, b: Row) => {
    for (const { slot, descending, nullsFirst } of keys) {
      const left = a.cells[slot],
        right = b.cells[slot];
      if (left === right) continue;
      if (left === null) return nullsFirst ? -1 : 1;
      if (right === null) return nullsFirst ? 1 : -1;
      const cmp =
        typeof left === "string" && typeof right === "string"
          ? compareUtf8(left, right)
          : left < right
            ? -1
            : 1;
      return descending ? -cmp : cmp;
    }
    return 0;
  };
}
