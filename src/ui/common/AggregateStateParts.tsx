/**
 * Visual building blocks for `AggregateStateFlow`: key-routing paths, group
 * rows and completion receipts, live sum/count calculation card, and incoming
 * source row chips.
 */
import type { AggregateRow, AggregateRun } from "../../core/aggregate.ts";
import { COLORS } from "../../presentation/colors.ts";
import {
  aggregateKeyLabel,
  numberLabel,
  stateLabel,
} from "../lessons/aggregate/aggregatePresentation.ts";
import { InspectMark } from "./Inspection.tsx";
import { inspectAction } from "./inspectAction.ts";

export const AGGREGATE_LAYOUT = {
  headerOffset: 17,
  firstRowOffset: 28,
  rowStep: 22,
  rowHeight: 18,
  maxRowWidth: 120,
  rowPaddingX: 20,
  cardBottomInset: 50,
  entryClipBottomInset: 12,
  calculationOffsetFromBottom: 98,
  calculationHeight: 42,
  calculationInsetX: 16,
  finalizeOffsetFromBottom: 43,
  sourceOffsetFromBottom: 37,
  captionOffsetFromBottom: 5,
  maxChipWidth: 48,
} as const;

export type KeyColor = { fill: string; text: string };
export type Contribution = {
  kind: "contribution";
  key: string;
  id: string;
  label: string;
  description: string;
  inspect: () => void;
};
export type DisplayGroup = {
  key: string;
  label: string;
  description: string;
  inspect: () => void;
};

const pointAlong = (points: number[][], progress: number) => {
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  let distance = lengths.reduce((sum, n) => sum + n, 0) * progress;
  for (let i = 0; i < lengths.length; i++) {
    if (distance <= lengths[i]) {
      const t = lengths[i] ? distance / lengths[i] : 0;
      return [
        points[i][0] + (points[i + 1][0] - points[i][0]) * t,
        points[i][1] + (points[i + 1][1] - points[i][1]) * t,
      ];
    }
    distance -= lengths[i];
  }
  return points.at(-1)!;
};

/** Draws the animated key-lookup path and moving dot from each focused input chip to its group row. */
export const RoutingPaths = ({
  inputRows,
  focus,
  x,
  width,
  rowWidth,
  sourceY,
  targetY,
  phase,
  markerId,
  sourceX,
  colorForKey,
}: {
  inputRows: (AggregateRow | Contribution)[];
  focus: string;
  x: number;
  width: number;
  rowWidth: number;
  sourceY: number;
  targetY: number;
  phase: number;
  markerId: string;
  sourceX: (index: number) => number;
  colorForKey: (key: string) => KeyColor;
}) => (
  <>
    {inputRows.map((row, index) => {
      if (row.key !== focus) return null;
      const sx = sourceX(index);
      const side = sx < x ? -1 : 1;
      const edge = x + side * (width / 2 - 6);
      const targetX = x + side * (rowWidth / 2 + 1);
      const points = [
        [sx, sourceY],
        [sx, sourceY - 7],
        [edge, sourceY - 7],
        [edge, targetY],
        [targetX, targetY],
      ];
      const point = pointAlong(points, phase);
      return (
        <g key={row.id} data-aggregate-key-path={row.key}>
          <path
            d={`M${points.map((p) => p.join(" ")).join(" L")}`}
            fill="none"
            stroke={colorForKey(row.key).fill}
            strokeWidth="1.8"
            strokeLinejoin="round"
            markerEnd={`url(#${markerId})`}
          />
          <circle
            cx={point[0]}
            cy={point[1]}
            r="3"
            fill={colorForKey(row.key).fill}
          />
        </g>
      );
    })}
  </>
);

/** Renders the active group / hash-table entries and any dashed completion receipt. */
export const GroupRows = ({
  groups,
  empty,
  focus,
  receipt,
  receiptKey,
  x,
  top,
  rowWidth,
  rowY,
  colorForKey,
}: {
  groups: DisplayGroup[];
  empty: string;
  focus: string | undefined;
  receipt?: string;
  receiptKey?: string;
  x: number;
  top: number;
  rowWidth: number;
  rowY: (index: number) => number;
  colorForKey: (key: string) => KeyColor;
}) => (
  <>
    {groups.length ? (
      groups.map((group, index) => {
        const color = colorForKey(group.key);
        const selected = focus === group.key;
        return (
          <g
            key={group.key}
            {...inspectAction(group.inspect)}
            className="aggregate-batch"
            aria-label={`Inspect group ${group.description}`}
            data-group-key={group.key}
            data-aggregate-highlight={selected}
          >
            <title>Inspect rows contributing to {group.label}</title>
            <rect
              x={x - rowWidth / 2}
              y={rowY(index)}
              width={rowWidth}
              height={AGGREGATE_LAYOUT.rowHeight}
              rx="4"
              fill={color.fill}
              stroke={selected ? COLORS.accent : "none"}
              strokeWidth="2.5"
            />
            <text
              x={x}
              y={rowY(index) + 13}
              textAnchor="middle"
              fill={color.text}
              fontSize="11"
              fontWeight="600"
            >
              {group.label}
            </text>
            <InspectMark
              x={x + rowWidth / 2 - 7}
              y={rowY(index) + 9}
              size={11}
            />
          </g>
        );
      })
    ) : (
      <text
        x={x}
        y={top + (receipt ? 61 : 47)}
        textAnchor="middle"
        fill={COLORS.muted}
        fontSize="10"
      >
        {empty}
      </text>
    )}
    {receipt && receiptKey && (
      <g data-aggregate-completed={receiptKey}>
        <rect
          x={x - rowWidth / 2}
          y={rowY(groups.length)}
          width={rowWidth}
          height={AGGREGATE_LAYOUT.rowHeight}
          rx="4"
          data-surface="activity"
          fill={COLORS.activitySurface}
          stroke={colorForKey(receiptKey).fill}
          strokeDasharray="3 2"
        />
        <text
          x={x}
          y={rowY(groups.length) + 12}
          textAnchor="middle"
          className="aggregate-activity-small"
        >
          {receipt}
        </text>
      </g>
    )}
  </>
);

/** Displays the live update or emission equation for the focused group. */
export const CalculationBox = ({
  calculation,
  focus,
  fn,
  x,
  width,
  y,
}: {
  calculation: string | { title: string; value: string; countUpdate?: string };
  focus: string | undefined;
  fn: AggregateRun["config"]["fn"];
  x: number;
  width: number;
  y: number;
}) => {
  if (typeof calculation === "string") {
    return (
      <text
        x={x}
        y={y + 25}
        textAnchor="middle"
        className="aggregate-activity-small"
      >
        {calculation}
      </text>
    );
  }
  return (
    <g data-aggregate-calculation={focus}>
      <rect
        x={x - width / 2 + AGGREGATE_LAYOUT.calculationInsetX}
        y={y}
        width={width - AGGREGATE_LAYOUT.calculationInsetX * 2}
        height={AGGREGATE_LAYOUT.calculationHeight}
        rx="5"
        data-surface="activity"
        fill={COLORS.activitySurface}
        stroke={COLORS.border}
      />
      <text
        x={x}
        y={y + 12}
        textAnchor="middle"
        className="aggregate-activity-label"
      >
        {calculation.title}
      </text>
      <text
        x={x}
        y={y + 25}
        textAnchor="middle"
        className="aggregate-activity-small"
        data-aggregate-sum-update={
          fn === "SUM" || fn === "AVG" ? "true" : undefined
        }
        data-aggregate-count-update={fn === "COUNT" ? "true" : undefined}
        data-aggregate-max-update={fn === "MAX" ? "true" : undefined}
      >
        {calculation.value}
      </text>
      {calculation.countUpdate && (
        <text
          x={x}
          y={y + 36}
          textAnchor="middle"
          className="aggregate-activity-small"
          data-aggregate-count-update="true"
        >
          {calculation.countUpdate}
        </text>
      )}
    </g>
  );
};

/** An input has already arrived at phase zero. Keep it visible even when
 * stepping directly from lookup to commit; only the routing dot moves. */
export const SourceRowChips = ({
  inputRows,
  focus,
  width,
  sourceY,
  clipId,
  sourceX,
  colorForKey,
  onSelect,
}: {
  inputRows: (AggregateRow | Contribution)[];
  focus: string | undefined;
  width: number;
  sourceY: number;
  clipId: string;
  sourceX: (index: number) => number;
  colorForKey: (key: string) => KeyColor;
  onSelect: (rows: AggregateRow[]) => void;
}) => (
  <g clipPath={`url(#${clipId})`}>
    {inputRows.map((row, index) => {
      const color = colorForKey(row.key);
      const summary = row.kind === "contribution";
      const chipWidth = Math.min(
        summary ? width - 32 : AGGREGATE_LAYOUT.maxChipWidth,
        (width - 10) / inputRows.length - 4,
      );
      return (
        <g
          key={row.id}
          transform={`translate(${sourceX(index) - chipWidth / 2} ${sourceY})`}
          data-aggregate-source={row.id}
          data-source-key={row.key}
          {...inspectAction(summary ? row.inspect : () => onSelect([row]))}
          className="aggregate-batch"
          aria-label={`Inspect input ${summary ? row.description : row.id}`}
        >
          <title>Inspect input {summary ? row.description : row.id}</title>
          <rect
            width={chipWidth}
            height={row.kind === "state" && row.fn === "AVG" ? 24 : 20}
            rx="4"
            fill={color.fill}
            opacity={row.key === focus ? 1 : 0.45}
          />
          <text
            x={chipWidth / 2}
            y={summary ? 14 : 11}
            textAnchor="middle"
            fill={color.text}
            fontSize={summary ? 12 : 8}
          >
            {summary ? row.label : `${aggregateKeyLabel(row.key)} `}
            {row.kind === "state"
              ? stateLabel(row, "")
              : row.kind === "raw" && row.clusterKey === undefined
                ? numberLabel(row.value)
                : ""}
          </text>
          {row.kind === "state" && row.fn === "AVG" && (
            <text
              x={chipWidth / 2}
              y="21"
              textAnchor="middle"
              fill={color.text}
              fontSize="8"
            >
              n {row.count}
            </text>
          )}
          <InspectMark
            x={chipWidth - (summary ? 10 : 4)}
            y={summary ? 10 : 16}
            size={summary ? 12 : 8}
          />
        </g>
      );
    })}
  </g>
);
