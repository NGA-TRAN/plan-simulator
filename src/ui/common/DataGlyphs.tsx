import type { ReactNode } from "react";
import { COLORS } from "../../presentation/colors.ts";
import {
  batchGlyphLayout,
  fileGlyphLayout,
} from "../../presentation/dataGlyphs.ts";

/** One envelope for Arrow batches: compact tokens, row stacks and real column tables.
 * Colored bands/cells carry data identity; the frame carries the data type.
 */
export const RecordBatchFrame = ({
  width,
  height,
  x = 0,
  y = 0,
  color,
  kind = "record-batch",
  marker = true,
  emphasis,
  children,
}: {
  width: number;
  height: number;
  x?: number;
  y?: number;
  color?: string;
  kind?: "record-batch" | "batch-fragment";
  marker?: boolean;
  emphasis?: string;
  children?: ReactNode;
}) => {
  const layout = batchGlyphLayout(width, height);
  return (
    <g data-data-kind={kind} data-data-color={color}>
      <rect
        data-batch-frame
        x={x}
        y={y}
        width={width}
        height={height}
        rx={layout.radius}
        fill={COLORS.batchSurface}
        stroke={emphasis ?? COLORS.batchBorder}
        strokeWidth={emphasis ? 2 : 1}
        strokeDasharray={kind === "batch-fragment" ? "3 2" : undefined}
      />
      {color && (
        <rect
          data-data-band
          x={x + 0.6}
          y={y + 0.6}
          width={layout.compact ? width - 1.2 : layout.bandWidth}
          height={Math.max(0.5, height - 1.2)}
          rx={Math.min(1.5, layout.radius)}
          fill={color}
        />
      )}
      {children}
      {marker && layout.marker && (
        <g
          data-batch-mark
          transform={`translate(${x + width - 12} ${y + 4})`}
          pointerEvents="none"
        >
          <rect
            width="8"
            height="6"
            rx="0.5"
            fill={COLORS.batchSurface}
            stroke={COLORS.batchBorder}
            strokeWidth="0.8"
          />
          <path
            d="M0 2 H8 M3 0 V6 M5.5 0 V6"
            fill="none"
            stroke={COLORS.batchBorder}
            strokeWidth="0.6"
          />
        </g>
      )}
    </g>
  );
};

/** File/storage input. The folded corner is never used for an Arrow batch. */
export const FileGlyph = ({
  width,
  height,
  color,
  label,
  labelColor = COLORS.onData,
}: {
  width: number;
  height: number;
  color: string;
  label?: string;
  labelColor?: string;
}) => {
  const { fold, outline } = fileGlyphLayout(width, height);
  return (
    <g data-data-kind="file" data-data-color={color}>
      <rect data-file-body width={width} height={height} rx="2" fill={color} />
      <path
        d={`M${width - fold} 0 H${width} V${fold} Z`}
        fill={COLORS.surface}
      />
      <path
        d={outline}
        fill="none"
        stroke={COLORS.fileBorder}
        strokeWidth="0.8"
      />
      <path
        d={`M${width - fold} 0 V${fold} H${width}`}
        fill="none"
        stroke={labelColor}
        strokeWidth="0.8"
      />
      {label && (
        <text
          x={width / 2}
          y={height / 2 + 4}
          textAnchor="middle"
          fill={labelColor}
          fontSize={width < 60 ? 10 : 12}
          fontWeight="600"
        >
          {label}
        </text>
      )}
    </g>
  );
};
