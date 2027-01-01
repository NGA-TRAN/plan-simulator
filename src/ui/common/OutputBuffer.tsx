import type { ReactNode } from "react";
import { COLORS } from "../../presentation/colors.ts";

type BufferUnit = "rows" | "percent";

export const bufferCaption = (
  held: number,
  target: number,
  unit: BufferUnit = "rows",
) =>
  unit === "percent"
    ? `Buffered · ${held}% of a batch`
    : `Buffered · ${held.toLocaleString("en-US")} / ${target.toLocaleString("en-US")}`;

/** An internal assembly area, never a returned RecordBatch. x is the center. */
export const OutputBuffer = ({
  x,
  y,
  width,
  height = 40,
  held,
  target,
  unit,
  children,
}: {
  x: number;
  y: number;
  width: number;
  height?: number;
  held: number;
  target: number;
  /** Plan-only examples can model fill without knowing the row count. */
  unit?: BufferUnit;
  children: ReactNode;
}) => (
  <g
    textAnchor="middle"
    data-output-buffer={held}
    data-buffer-unit={unit ?? "rows"}
  >
    <rect
      x={x - width / 2}
      y={y}
      width={width}
      height={height}
      rx="5"
      fill={COLORS.lane}
      stroke={COLORS.border}
      strokeDasharray={held ? "4 3" : undefined}
    />
    <text
      data-buffer-caption=""
      x={x}
      y={y + 15}
      fill={COLORS.muted}
      fontSize={width >= 300 ? 12 : 10}
    >
      {bufferCaption(held, target, unit)}
    </text>
    {children}
  </g>
);
