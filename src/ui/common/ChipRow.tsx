import { COLORS } from "../../presentation/colors.ts";

/** Horizontal row of compact rounded chips with automatic "+N" overflow. */
export const ChipRow = ({
  x,
  y,
  maxWidth,
  chips,
  color = COLORS.batchBorder,
}: {
  x: number;
  y: number;
  maxWidth: number;
  chips: string[];
  color?: string;
}) => {
  if (!chips.length) return null;
  const chipW = 50;
  const gap = 4;
  const maxFit = Math.max(1, Math.floor((maxWidth + gap) / (chipW + gap)));
  const overflow = chips.length > maxFit;
  const shown = overflow
    ? chips.slice(0, Math.max(1, maxFit - 1))
    : chips.slice(0, maxFit);
  return (
    <g>
      {shown.map((label, i) => {
        const cx = x + i * (chipW + gap);
        return (
          <g key={i}>
            <rect
              x={cx}
              y={y}
              width={chipW}
              height={20}
              rx={4}
              fill={COLORS.batchSurface}
              stroke={color}
              strokeWidth={1}
            />
            <text
              x={cx + chipW / 2}
              y={y + 13.5}
              fontSize={9.5}
              textAnchor="middle"
              fill={COLORS.ink}
            >
              {label}
            </text>
          </g>
        );
      })}
      {overflow && (
        <text
          x={x + shown.length * (chipW + gap) + 4}
          y={y + 13.5}
          fontSize={9.5}
          fill={COLORS.muted}
        >
          +{chips.length - shown.length}
        </text>
      )}
    </g>
  );
};
