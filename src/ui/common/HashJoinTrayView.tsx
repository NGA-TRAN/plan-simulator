import { COLORS, DATA_COLORS } from "../../presentation/colors.ts";
import { ChipRow } from "./ChipRow.tsx";

export type JoinChip = { text: string; active?: boolean; miss?: boolean };

/** Both compact layouts use the same side label and key tiles. A plan card
 * stacks two lines of keys so the active probe stays visible in a narrow node. */
export const HashJoinTraySide = ({
  x,
  y,
  width,
  label,
  chips,
  side,
  ready,
  stacked,
}: {
  x: number;
  y: number;
  width: number;
  label: string;
  chips: JoinChip[];
  side: "build" | "probe";
  ready?: boolean;
  stacked?: boolean;
}) => {
  const color = DATA_COLORS[side === "build" ? 0 : 1];
  const selected = chips.findIndex((c) => c.active);
  const start =
    chips.length > 4
      ? Math.max(0, (selected < 0 ? chips.length - 1 : selected) - 2)
      : 0;
  const cell = (width - 4) / 2;
  return (
    <g>
      <text
        x={x}
        y={y + 15}
        fontSize={10}
        fill={ready ? COLORS.success : COLORS.muted}
      >
        {label}
      </text>
      {stacked ? (
        <>
          {chips
            .slice(start, start + (chips.length > 4 ? 3 : 4))
            .map((chip, i) => {
              const stroke = chip.miss
                ? COLORS.warning
                : chip.active
                  ? COLORS.success
                  : color;
              return (
                <g
                  key={i}
                  transform={`translate(${x + (i % 2) * (cell + 4)} ${y + 20 + Math.floor(i / 2) * 21})`}
                  data-current={chip.active || undefined}
                  data-miss={chip.miss || undefined}
                >
                  <rect
                    width={cell}
                    height={18}
                    rx={4}
                    stroke={stroke}
                    strokeWidth={chip.active ? 2 : 1}
                    fill={
                      chip.miss
                        ? COLORS.warningSurface
                        : chip.active
                          ? COLORS.successSurface
                          : COLORS.batchSurface
                    }
                  />
                  <text
                    x={cell / 2}
                    y={12.5}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={chip.active ? 700 : 500}
                    fill={chip.miss || chip.active ? stroke : COLORS.ink}
                  >
                    {chip.text.length > 9
                      ? chip.text.slice(0, 8) + "…"
                      : chip.text}
                  </text>
                </g>
              );
            })}
          {chips.length > 4 && (
            <text x={x + cell + 8} y={y + 54} fontSize={10} fill={COLORS.muted}>
              +{chips.length - 3}
            </text>
          )}
        </>
      ) : (
        <ChipRow
          x={x}
          y={y + 24}
          maxWidth={width}
          chips={chips.map((c) => c.text)}
          color={color}
        />
      )}
    </g>
  );
};
