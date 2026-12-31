import type { ReactNode } from "react";
import { COLORS } from "../../presentation/colors.ts";

export const bufferCaption = (held: number, target: number) =>
  `Buffered · ${held} / ${target.toLocaleString("en-US")}`;

/** An internal assembly area, never a returned RecordBatch. x is the center. */
export const OutputBuffer = ({
  x,
  y,
  width,
  height = 40,
  held,
  target,
  children,
}: {
  x: number;
  y: number;
  width: number;
  height?: number;
  held: number;
  target: number;
  children: ReactNode;
}) => (
  <g textAnchor="middle" data-output-buffer={held}>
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
      {bufferCaption(held, target)}
    </text>
    {children}
  </g>
);
