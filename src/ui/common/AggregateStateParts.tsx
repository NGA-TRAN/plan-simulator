/**
 * Visual building blocks for `AggregateStateFlow`: key-routing paths, group
 * rows and completion receipts, live sum/count calculation card, and incoming
 * source row chips.
 */
import type {
  AggregateGroup,
  AggregateRow,
  AggregateRun,
} from "../../core/aggregate.ts";
import { COLORS } from "../../presentation/colors.ts";
import {
  aggregateKeyLabel,
  groupLabel,
  numberLabel,
  stateLabel,
} from "../lessons/aggregate/aggregatePresentation.ts";
import type { aggregateActivity } from "./aggregateActivity.ts";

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
  entrySlideDistance: 37,
  entrySlideDurationFraction: 0.15,
  maxChipWidth: 48,
} as const;

export type KeyColor = { fill: string; text: string };
export type AggregateActivity = NonNullable<
  ReturnType<typeof aggregateActivity>
>;

const clamp = (n: number) => Math.max(0, Math.min(1, n));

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
  inputRows: AggregateRow[];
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
  stations,
  onSelect,
  run,
  partition,
  time,
  ended,
  activity,
  focus,
  receipt,
  state,
  output,
  reason,
  x,
  top,
  rowWidth,
  rowY,
  colorForKey,
}: {
  groups: AggregateGroup[];
  stations: boolean;
  onSelect: (rows: AggregateRow[]) => void;
  run: AggregateRun;
  partition: number;
  time: number;
  ended: boolean;
  activity: AggregateActivity | undefined;
  focus: string | undefined;
  receipt: boolean;
  state: AggregateGroup | undefined;
  output: AggregateRow | undefined;
  reason: string;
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
        const selected = !!activity && focus === group.key;
        const label = aggregateKeyLabel(group.key);
        const inspect = () =>
          onSelect(
            run.inputs[partition]
              .flatMap((batch) => batch.rows)
              .filter(
                (row) =>
                  row.key === group.key &&
                  row.lineage.some((id) => group.lineage.includes(id)),
              ),
          );
        return (
          <g
            key={group.key}
            role="button"
            className="aggregate-batch"
            tabIndex={0}
            aria-label={`Inspect group ${label} · ${groupLabel(group, run.config.fn, true)}`}
            onClick={inspect}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inspect();
              }
            }}
            data-group-key={group.key}
            data-aggregate-highlight={selected}
          >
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
              {label} · {groupLabel(group, run.config.fn, stations)}
            </text>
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
        {ended
          ? "Complete"
          : run.events.some(
                (event) =>
                  event.partition === partition &&
                  event.kind === "output" &&
                  event.at <= time,
              )
            ? "Cleared · ready for input"
            : time === 0
              ? "Waiting for input"
              : "No active group"}
      </text>
    )}
    {receipt && state && focus && output && (
      <g data-aggregate-completed={focus}>
        <rect
          x={x - rowWidth / 2}
          y={rowY(groups.length)}
          width={rowWidth}
          height={AGGREGATE_LAYOUT.rowHeight}
          rx="4"
          data-surface="activity"
          fill={COLORS.activitySurface}
          stroke={colorForKey(focus).fill}
          strokeDasharray="3 2"
        />
        <text
          x={x}
          y={rowY(groups.length) + 12}
          textAnchor="middle"
          className="aggregate-activity-small"
        >
          {aggregateKeyLabel(focus)}{" "}
          {output.kind === "state"
            ? "state emitted"
            : stations
              ? "done"
              : "complete"}{" "}
          · {reason}
        </text>
      </g>
    )}
  </>
);

/** Displays the live update or emission equation for the focused group. */
export const CalculationBox = ({
  activity,
  state,
  previous,
  output,
  focus,
  ended,
  run,
  x,
  width,
  y,
}: {
  activity: AggregateActivity | undefined;
  state: AggregateGroup | undefined;
  previous: AggregateGroup | undefined;
  output: AggregateRow | undefined;
  focus: string | undefined;
  ended: boolean;
  run: AggregateRun;
  x: number;
  width: number;
  y: number;
}) => {
  if (!activity || !state) {
    return (
      <text
        x={x}
        y={y + 25}
        textAnchor="middle"
        className="aggregate-activity-small"
      >
        {ended
          ? "All groups finished"
          : run.config.mode === "final"
            ? "Merge states by key"
            : "Input key → group update"}
      </text>
    );
  }
  const { fn } = run.config;
  const countUpdate = `n ${previous?.count ?? 0} + ${state.count - (previous?.count ?? 0)} = ${state.count}`;
  let calculation: string;
  if (activity.kind === "emit") calculation = groupLabel(state, fn);
  else if (fn === "COUNT") calculation = countUpdate;
  else if (fn === "MAX") {
    const candidates = previous?.max === undefined ? [] : [previous.max];
    for (const row of activity.inputs) {
      if (row.key !== focus) continue;
      if (row.kind === "raw") candidates.push(row.value);
      if (row.kind === "state" && row.fn === "MAX") candidates.push(row.max);
    }
    calculation = `max(${candidates.map(numberLabel).join(", ")}) = ${numberLabel(state.max!)}`;
  } else
    calculation = `Σ ${numberLabel(previous?.sum ?? 0)} + ${numberLabel(state.sum - (previous?.sum ?? 0))} = ${numberLabel(state.sum)}`;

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
        {activity.kind === "emit"
          ? output?.kind === "state"
            ? "Emit partial state"
            : "Produce final value"
          : activity.kind === "merge"
            ? `Merge state · ${focus}`
            : `Update group · ${aggregateKeyLabel(state.key)}`}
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
        {calculation}
      </text>
      {activity.kind !== "emit" && run.config.fn === "AVG" && (
        <text
          x={x}
          y={y + 36}
          textAnchor="middle"
          className="aggregate-activity-small"
          data-aggregate-count-update="true"
        >
          {countUpdate}
        </text>
      )}
    </g>
  );
};

/** Renders the clickable incoming batch row chips sliding into the operator. */
export const SourceRowChips = ({
  inputRows,
  focus,
  phase,
  width,
  sourceY,
  clipId,
  sourceX,
  colorForKey,
  onSelect,
}: {
  inputRows: AggregateRow[];
  focus: string | undefined;
  phase: number;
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
      const chipWidth = Math.min(
        AGGREGATE_LAYOUT.maxChipWidth,
        (width - 10) / inputRows.length - 4,
      );
      const y =
        sourceY +
        (1 - clamp(phase / AGGREGATE_LAYOUT.entrySlideDurationFraction)) *
          AGGREGATE_LAYOUT.entrySlideDistance;
      return (
        <g
          key={row.id}
          transform={`translate(${sourceX(index) - chipWidth / 2} ${y})`}
          data-aggregate-source={row.id}
          data-source-key={row.key}
          role="button"
          tabIndex={0}
          className="aggregate-batch"
          aria-label={`Inspect input ${row.id}`}
          onClick={() => onSelect([row])}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect([row]);
            }
          }}
        >
          <rect
            width={chipWidth}
            height={row.kind === "state" && row.fn === "AVG" ? 24 : 20}
            rx="4"
            fill={color.fill}
            opacity={row.key === focus ? 1 : 0.45}
          />
          <text
            x={chipWidth / 2}
            y="11"
            textAnchor="middle"
            fill={color.text}
            fontSize="8"
          >
            {aggregateKeyLabel(row.key)}{" "}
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
        </g>
      );
    })}
  </g>
);
