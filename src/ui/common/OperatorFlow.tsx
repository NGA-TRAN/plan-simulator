import { DataBatch } from "./DataBatch.tsx";
import { MOTION } from "../../presentation/motion.ts";
import { COLORS, DATA_COLORS } from "../../presentation/colors.ts";
import { useId } from "react";
import type { ReactNode } from "react";
export type FlowToken = {
  id: string;
  label: string;
  color?: string;
  at: number;
  lane: number;
  detail?: ReactNode;
};
export const FLOW_COLORS = DATA_COLORS.slice(0, 3);
const FLOW_VIEWBOX_WIDTH = 600;
export const FLOW_HORIZONTAL_PADDING = 30;
export const FLOW_LANES_WIDTH =
  FLOW_VIEWBOX_WIDTH - 2 * FLOW_HORIZONTAL_PADDING;
/** Upward motion is display-only; semantic events decide when tokens enter/exit. */
export const OperatorFlow = ({
  name,
  badge,
  lanes,
  time,
  input,
  output,
  children,
  inspect,
}: {
  name: string;
  badge: string;
  lanes: number;
  time: number;
  input: FlowToken[];
  output: FlowToken[];
  children: ReactNode;
  inspect: (content: ReactNode) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const laneWidth = FLOW_LANES_WIDTH / lanes;
  const x = (lane: number) =>
    FLOW_HORIZONTAL_PADDING + laneWidth * (lane + 0.5);
  const token = (item: FlowToken, y: number) => {
    const width = Math.min(190, laneWidth - 14);
    const color = item.color ?? FLOW_COLORS[item.lane % 3];
    return (
      <DataBatch
        key={item.id}
        x={x(item.lane)}
        y={y}
        width={width}
        height={28}
        color={color}
        label={`Inspect ${item.label}`}
        title={`RecordBatch teaching view: ${item.label}`}
        className="flow-token"
        onInspect={() => inspect(item.detail ?? <p>{item.label}</p>)}
      >
        <text
          x={width / 2}
          y="18"
          textAnchor="middle"
          fill={COLORS.ink}
          fontSize="12"
        >
          {item.label}
        </text>
      </DataBatch>
    );
  };
  return (
    <div className="operator-flow-scroll">
      <svg
        className="operator-flow"
        viewBox={`0 0 ${FLOW_VIEWBOX_WIDTH} 470`}
        role="group"
        aria-label={`${name} flow`}
        data-lanes={lanes}
      >
        <defs>
          <clipPath id={`${clip}-out`}>
            <rect x="24" y="25" width="552" height="110" />
          </clipPath>
          <clipPath id={`${clip}-in`}>
            <rect x="24" y="335" width="552" height="105" />
          </clipPath>
        </defs>
        <text x="28" y="20" className="diagram-label">
          OUTPUT
        </text>
        <g clipPath={`url(#${clip}-out)`}>
          {output
            .filter((t) => t.at <= time && time < t.at + MOTION.flow.output)
            .map((t) => (
              <g key={t.id} data-flow-output={t.id}>
                {token(t, 135 - ((time - t.at) / MOTION.flow.output) * 140)}
              </g>
            ))}
        </g>
        <g clipPath={`url(#${clip}-in)`}>
          {Array.from({ length: lanes }, (_, p) =>
            input
              .filter((t) => t.lane === p && t.at > time)
              .slice(0, 3)
              .map((t, i) => {
                const next = input.find((n) => n.lane === p && n.at > time);
                const progress = next
                  ? Math.max(
                      0,
                      Math.min(
                        1,
                        (time - (next.at - MOTION.flow.input)) /
                          MOTION.flow.input,
                      ),
                    )
                  : 0;
                return (
                  <g
                    key={t.id}
                    opacity={i === 0 ? 1 : 0.45}
                    data-flow-input={t.id}
                  >
                    {token(t, 365 + i * 34 - progress * (i === 0 ? 60 : 34))}
                  </g>
                );
              }),
          )}
        </g>
        <rect
          x="24"
          y="135"
          width="552"
          height="200"
          rx="12"
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
          data-testid="flow-operator"
        />
        <text x="300" y="163" textAnchor="middle" className="operator-title">
          {name}
        </text>
        <text
          x="300"
          y="185"
          textAnchor="middle"
          className="repartition-mode-badge"
        >
          {badge}
        </text>
        {children}
        {Array.from({ length: lanes }, (_, p) => (
          <text
            key={p}
            x={x(p)}
            y="454"
            textAnchor="middle"
            className="partition-label"
          >
            P{p}
          </text>
        ))}
        <text x="28" y="469" className="diagram-label">
          INPUT
        </text>
      </svg>
    </div>
  );
};
