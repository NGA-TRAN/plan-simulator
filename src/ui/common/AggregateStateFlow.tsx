/**
 * Animated interior for `AggregateExec`.
 * Composes the hash table / active group rows, routing
 * paths, calculation box, and incoming row chips from `AggregateStateParts`.
 */
import { useId } from "react";
import type {
  AggregateGroup,
  AggregateRow,
  AggregateRun,
} from "../../core/aggregate.ts";
import { COLORS } from "../../presentation/colors.ts";
import {
  aggregateKeyLabel,
  aggregateOutputReason,
  numberLabel,
} from "../lessons/aggregate/aggregatePresentation.ts";
import { aggregateActivity } from "./aggregateActivity.ts";
import {
  AGGREGATE_LAYOUT,
  CalculationBox,
  GroupRows,
  RoutingPaths,
  SourceRowChips,
} from "./AggregateStateParts.tsx";
import type { KeyColor } from "./AggregateStateParts.tsx";

/** Logical view of an arrived batch's aggregate updates using authoritative trace states. */
export const AggregateStateFlow = ({
  run,
  stations = false,
  time,
  partition,
  groups,
  pendingPressure,
  x,
  width,
  top,
  bottom,
  colorForKey,
  onSelect,
}: {
  run: AggregateRun;
  stations?: boolean;
  time: number;
  partition: number;
  groups: AggregateGroup[];
  pendingPressure: boolean;
  x: number;
  width: number;
  top: number;
  bottom: number;
  colorForKey: (key: string) => KeyColor;
  onSelect: (rows: AggregateRow[]) => void;
}) => {
  const id = useId().replace(/:/g, "");
  const activity = aggregateActivity(run, time, partition);
  const keys = [
    ...new Set(
      (activity?.inputs.length
        ? activity.inputs
        : (activity?.outputs ?? [])
      ).map((row) => row.key),
    ),
  ];
  const focus =
    keys[
      Math.min(
        keys.length - 1,
        Math.floor((activity?.phase ?? 0) * keys.length),
      )
    ];
  const state = activity?.after.find((group) => group.key === focus);
  const previous = activity?.before.find((group) => group.key === focus);
  const output = activity?.outputs.find((row) => row.key === focus);
  const ended = run.events.some(
    (e) => e.partition === partition && e.kind === "end" && e.at <= time,
  );
  const activeGroup = run.order !== "unordered";
  const partialCluster = run.config.groupClusteringMode === "Partial([0])";

  const rowWidth = Math.min(
    AGGREGATE_LAYOUT.maxRowWidth,
    width - AGGREGATE_LAYOUT.rowPaddingX,
  );
  const rowY = (index: number) =>
    top + AGGREGATE_LAYOUT.firstRowOffset + index * AGGREGATE_LAYOUT.rowStep;
  const focusIndex = groups.findIndex((group) => group.key === focus);
  const receipt = !!output && focusIndex < 0;
  const targetY = rowY(receipt ? groups.length : focusIndex) + 9;
  const sourceY = bottom - AGGREGATE_LAYOUT.sourceOffsetFromBottom;
  const calculationY = bottom - AGGREGATE_LAYOUT.calculationOffsetFromBottom;
  const phase = activity ? (activity.phase * keys.length) % 1 : 0;
  const inputRows = activity?.inputs ?? [];
  const sourceX = (index: number) =>
    x - width / 2 + 5 + ((width - 10) * (index + 0.5)) / inputRows.length;

  const reason = aggregateOutputReason(run, activity?.reason);
  const closedStation =
    partialCluster && activity?.reason === "boundary"
      ? activity.outputs[0]?.clusterKey
      : undefined;
  const finalCalculation =
    output?.kind === "value" && state
      ? run.config.fn === "AVG"
        ? `${focus}: ${numberLabel(state.sum)} ÷ ${state.count} = ${numberLabel(output.value)}`
        : `${aggregateKeyLabel(output.key)}: final ${run.config.fn.toLowerCase()} = ${numberLabel(output.value)}`
      : undefined;

  return (
    <g
      data-state-kind={activeGroup ? "active-group" : "hash-table"}
      data-state-partition={partition}
      data-pressure-pending={pendingPressure}
      data-aggregate-activity={activity?.kind ?? "idle"}
      data-activity-key={focus ?? ""}
    >
      <defs>
        <marker
          id={`${id}-arrow`}
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="4"
          markerHeight="4"
          orient="auto"
        >
          <path d="M0 0 L8 4 L0 8" fill={COLORS.edge} />
        </marker>
        <clipPath id={`${id}-entry`}>
          <rect
            x={x - width / 2}
            y={top}
            width={width}
            height={bottom - top - AGGREGATE_LAYOUT.entryClipBottomInset}
          />
        </clipPath>
      </defs>
      <rect
        x={x - width / 2}
        y={top}
        width={width}
        height={bottom - top - AGGREGATE_LAYOUT.cardBottomInset}
        rx="7"
        data-surface={pendingPressure ? "warning" : "activity"}
        fill={pendingPressure ? COLORS.warningSurface : COLORS.activitySurface}
        stroke={
          pendingPressure
            ? COLORS.warningBorder
            : activeGroup
              ? COLORS.successBorder
              : COLORS.border
        }
      />
      <text
        x={x}
        y={top + AGGREGATE_LAYOUT.headerOffset}
        textAnchor="middle"
        className="aggregate-state-label"
      >
        P{partition} ·{" "}
        {partialCluster
          ? groups.length
            ? `Station ${groups[0].clusterKey} · ${groups.length} open`
            : "Open hours"
          : activeGroup
            ? "Active group"
            : "Hash table"}
      </text>
      {activity && state && focus && (
        <RoutingPaths
          inputRows={inputRows}
          focus={focus}
          x={x}
          width={width}
          rowWidth={rowWidth}
          sourceY={sourceY}
          targetY={targetY}
          phase={phase}
          markerId={`${id}-arrow`}
          sourceX={sourceX}
          colorForKey={colorForKey}
        />
      )}
      <GroupRows
        groups={groups}
        stations={stations}
        onSelect={onSelect}
        run={run}
        partition={partition}
        time={time}
        ended={ended}
        activity={activity}
        focus={focus}
        receipt={receipt}
        state={state}
        output={output}
        reason={reason}
        x={x}
        top={top}
        rowWidth={rowWidth}
        rowY={rowY}
        colorForKey={colorForKey}
      />
      <CalculationBox
        activity={activity}
        state={state}
        previous={previous}
        output={output}
        focus={focus}
        ended={ended}
        run={run}
        x={x}
        width={width}
        y={calculationY}
      />
      <text
        x={x}
        y={bottom - AGGREGATE_LAYOUT.finalizeOffsetFromBottom}
        textAnchor="middle"
        className="aggregate-activity-small"
        data-aggregate-finalize={finalCalculation ? "true" : undefined}
      >
        {finalCalculation ??
          (activity?.kind === "emit"
            ? `Groups emitted · ${reason}`
            : activity
              ? `Key lookup · ${activity.kind === "merge" ? "partial states" : "input batch"}`
              : "")}
      </text>
      <SourceRowChips
        inputRows={inputRows}
        focus={focus}
        phase={activity?.phase ?? 0}
        width={width}
        sourceY={sourceY}
        clipId={`${id}-entry`}
        sourceX={sourceX}
        colorForKey={colorForKey}
        onSelect={onSelect}
      />
      <text
        x={x}
        y={bottom - AGGREGATE_LAYOUT.captionOffsetFromBottom}
        textAnchor="middle"
        className="aggregate-activity-small"
      >
        {pendingPressure
          ? "Memory pressure · flush next"
          : ended
            ? "Input complete"
            : closedStation
              ? `Station ${closedStation} closed · ${activity!.outputs.length} counts`
              : partialCluster
                ? "Keep this station’s hours open"
                : activeGroup
                  ? "Keep the unfinished group"
                  : "Batch explanation · illustrative"}
      </text>
    </g>
  );
};
