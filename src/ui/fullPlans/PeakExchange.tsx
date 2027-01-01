import type { Row } from "../../core/repartition.ts";
import { COLORS, PARTITION_COLORS } from "../../presentation/colors.ts";
import {
  RepartitionAssembly,
  RepartitionRoute,
} from "../lessons/repartition/RepartitionDiagram.tsx";
import { rowCount } from "./PeakDiagram.tsx";

export const exchangeBottom = 380;

/** Connected exchanges have no standalone routing delay. Keep the committed
 * buffer visible while the next input travels towards this destination. */
export const PeakAssembly = ({
  partition,
  held,
  target,
  done,
  routing,
  sent,
}: {
  partition: number;
  held: number;
  target: number;
  done: boolean;
  routing: boolean;
  sent?: number;
}) => {
  const tail = done && sent !== undefined && sent < target;
  const explanation = sent
    ? `Sent ${rowCount(sent)} · ${tail ? "EOF tail" : "assembled"}`
    : done
      ? "All inputs ended"
      : held
        ? "Waiting for more rows"
        : "Await first rows";
  return (
    <RepartitionAssembly
      x={0}
      top={82}
      width={188}
      output={partition}
      {...{ held, target, done, routing, explanation }}
      title={`Output P${partition} · ${explanation}`}
      heading={`Output P${partition}${routing ? " · routing" : ""}`}
      sent={sent ? (tail ? "tail" : "assembled") : undefined}
    >
      {held > 0 && (
        <g>
          <rect
            x={-70}
            y={119}
            width={140}
            height={12}
            rx={4}
            fill={COLORS.border}
          />
          <rect
            x={-70}
            y={119}
            width={(140 * held) / target}
            height={12}
            rx={4}
            fill={PARTITION_COLORS[partition]}
          />
          <text y={151} fontSize={11}>
            {rowCount(target - held)} to fill
          </text>
        </g>
      )}
    </RepartitionAssembly>
  );
};

/** One actual key per nonempty destination, routed on the plan's work interval. */
export const PeakRoutes = ({
  from,
  sourceX,
  targetX,
  routes,
  progress,
  inspect,
}: {
  from: number;
  sourceX: number;
  targetX: (to: number) => number;
  routes: { to: number; sample: Row; count: number }[];
  progress: number;
  inspect: () => void;
}) => {
  const sourceRows = routes.map((r) => r.sample);
  const color = PARTITION_COLORS[from];
  const source = { x: sourceX, bottom: exchangeBottom - 36, step: 18 };
  return routes.map(({ to, sample, count }, i) => {
    const target = { x: targetX(to), top: 190 + 18 * from, step: 18 };
    const description = `Input P${from} → output P${to} · ${rowCount(count)}`;
    return (
      <g key={to} data-route={`${from}-${to}`} data-route-output={to}>
        <path
          d={`M${source.x} ${source.bottom - (sourceRows.length - i) * source.step} L${target.x} ${target.top}`}
          stroke={color}
          strokeWidth={1.5}
          opacity=".52"
          fill="none"
        >
          <title>{description}</title>
        </path>
        <RepartitionRoute
          {...{ sourceRows, source, target, progress, color, description }}
          rows={[sample]}
          width={46}
          onSelect={inspect}
        />
      </g>
    );
  });
};
