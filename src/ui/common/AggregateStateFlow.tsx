/**
 * Animated interior for `AggregateExec`.
 * Composes the hash table / active group rows, routing
 * paths, calculation box, and incoming row chips from `AggregateStateParts`.
 */
import { useId, type ComponentProps } from "react";
import type {
  AggregateGroup,
  AggregateRow,
  AggregateRun,
} from "../../core/aggregate.ts";
import { COLORS } from "../../presentation/colors.ts";
import {
  aggregateKeyLabel,
  aggregateOutputReason,
  groupLabel,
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
import type {
  Contribution,
  DisplayGroup,
  KeyColor,
} from "./AggregateStateParts.tsx";

type Placement = {
  partition: number;
  x: number;
  width: number;
  top: number;
  bottom: number;
  colorForKey: (key: string) => KeyColor;
  onSelect: (rows: AggregateRow[]) => void;
};

type Calculation = ComponentProps<typeof CalculationBox>["calculation"];

/** Logical view of an arrived batch's aggregate updates using authoritative trace states. */
export const AggregateStateFlow = ({
  run,
  stations = false,
  time,
  partition,
  groups,
  pendingPressure,
  onSelect,
  ...placement
}: Placement & {
  run: AggregateRun;
  stations?: boolean;
  time: number;
  groups: AggregateGroup[];
  pendingPressure: boolean;
}) => {
  const activity = aggregateActivity(run, time, partition);
  const focus = activity?.focus;
  const state = activity?.after.find((group) => group.key === focus);
  const previous = activity?.before.find((group) => group.key === focus);
  const output = activity?.outputs.find((row) => row.key === focus);
  const ended = run.events.some(
    (e) => e.partition === partition && e.kind === "end" && e.at <= time,
  );
  const activeGroup = run.order !== "unordered";
  const partialCluster = run.config.groupClusteringMode === "Partial([0])";

  const { fn } = run.config;
  const calculation = (): Calculation => {
    if (!activity || !state)
      return ended
        ? "All groups finished"
        : run.config.mode === "final"
          ? "Merge states by key"
          : "Input key → group update";
    if (activity.kind === "emit")
      return {
        title:
          output?.kind === "state"
            ? "Emit partial state"
            : "Produce final value",
        value: groupLabel(state, fn),
      };
    const countUpdate = `n ${previous?.count ?? 0} + ${state.count - (previous?.count ?? 0)} = ${state.count}`;
    let value: string;
    if (fn === "COUNT") value = countUpdate;
    else if (fn === "MAX") {
      const candidates = previous?.max === undefined ? [] : [previous.max];
      for (const row of activity.inputs) {
        if (row.key !== focus) continue;
        if (row.kind === "raw") candidates.push(row.value);
        if (row.kind === "state" && row.fn === "MAX") candidates.push(row.max);
      }
      value = `max(${candidates.map(numberLabel).join(", ")}) = ${numberLabel(state.max!)}`;
    } else
      value = `Σ ${numberLabel(previous?.sum ?? 0)} + ${numberLabel(state.sum - (previous?.sum ?? 0))} = ${numberLabel(state.sum)}`;
    return {
      title:
        activity.kind === "merge"
          ? `Merge state · ${focus}`
          : `Update group · ${aggregateKeyLabel(state.key)}`,
      value,
      countUpdate: fn === "AVG" ? countUpdate : undefined,
    };
  };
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
    <AggregateStateView
      {...placement}
      {...{ partition, pendingPressure, activeGroup, focus, fn, onSelect }}
      heading={
        partialCluster
          ? groups.length
            ? `Station ${groups[0].clusterKey} · ${groups.length} open`
            : "Open hours"
          : activeGroup
            ? "Active group"
            : "Hash table"
      }
      groups={groups.map((group) => ({
        key: group.key,
        label: `${aggregateKeyLabel(group.key)} · ${groupLabel(group, fn, stations)}`,
        description: `${aggregateKeyLabel(group.key)} · ${groupLabel(group, fn, true)}`,
        inspect: () =>
          onSelect(
            run.inputs[partition]
              .flatMap((batch) => batch.rows)
              .filter(
                (row) =>
                  row.key === group.key &&
                  row.lineage.some((id) => group.lineage.includes(id)),
              ),
          ),
      }))}
      empty={
        ended
          ? "Complete"
          : run.events.some(
                (e) =>
                  e.partition === partition &&
                  e.kind === "output" &&
                  e.at <= time,
              )
            ? "Cleared · ready for input"
            : time === 0
              ? "Waiting for input"
              : "No active group"
      }
      receipt={
        output && state && !groups.some((g) => g.key === focus)
          ? `${aggregateKeyLabel(output.key)} ${output.kind === "state" ? "state emitted" : stations ? "done" : "complete"} · ${reason}`
          : undefined
      }
      activity={activity?.kind}
      inputRows={activity?.inputs ?? []}
      phase={activity?.phase ?? 0}
      routePhase={activity?.routePhase}
      calculation={calculation()}
      finalize={finalCalculation}
      explanation={
        activity?.kind === "emit"
          ? `Groups emitted · ${reason}`
          : activity
            ? `Key lookup · ${activity.kind === "merge" ? "partial states" : "input batch"}`
            : ""
      }
      caption={
        pendingPressure
          ? "Memory pressure · flush next"
          : ended
            ? "Input complete"
            : closedStation
              ? `Station ${closedStation} closed · ${activity!.outputs.length} counts`
              : partialCluster
                ? "Keep this station’s hours open"
                : activeGroup
                  ? "Keep the unfinished group"
                  : "Batch explanation · illustrative"
      }
    />
  );
};

/** The host owns the clock and which groups and inputs are visible. */
export const AggregateStateView = ({
  partition,
  x,
  width,
  top,
  bottom,
  colorForKey,
  onSelect,
  pendingPressure,
  activeGroup,
  heading,
  groups,
  empty,
  focus,
  receipt,
  receiptKey = focus,
  activity,
  inputRows,
  phase,
  routePhase = phase,
  lookup: incomingKey,
  scalar = false,
  lookupLabel = incomingKey,
  fn,
  calculation,
  finalize,
  explanation,
  caption,
  maxRowWidth = AGGREGATE_LAYOUT.maxRowWidth,
}: Placement & {
  pendingPressure: boolean;
  activeGroup: boolean;
  heading: string;
  groups: DisplayGroup[];
  empty: string;
  focus?: string;
  receipt?: string;
  receiptKey?: string;
  activity?: "update" | "merge" | "emit";
  inputRows: (AggregateRow | Contribution)[];
  phase: number;
  routePhase?: number;
  lookup?: string;
  scalar?: boolean;
  lookupLabel?: string;
  fn: AggregateRun["config"]["fn"];
  calculation: Calculation;
  finalize?: string;
  explanation: string;
  caption: string;
  maxRowWidth?: number;
}) => {
  const id = useId().replace(/:/g, "");
  const rowWidth = Math.min(maxRowWidth, width - AGGREGATE_LAYOUT.rowPaddingX);
  const rowY = (index: number) =>
    top + AGGREGATE_LAYOUT.firstRowOffset + index * AGGREGATE_LAYOUT.rowStep;
  const lookup = incomingKey ?? focus;
  const focusIndex = groups.findIndex((group) => group.key === lookup);
  // A connected input can arrive while the preceding output receipt is
  // visible. Don't point a new lookup at a group that has already closed.
  const newKey = !scalar && incomingKey !== undefined && focusIndex < 0;
  const nextSlot =
    groups.length +
    (newKey && receipt ? 1 : 0) +
    (newKey && !groups.length ? 1 : 0);
  const targetY =
    scalar && !groups.length
      ? top + 47
      : rowY(focusIndex < 0 ? nextSlot : focusIndex) + 9;
  const sourceY = bottom - AGGREGATE_LAYOUT.sourceOffsetFromBottom;
  const calculationY = bottom - AGGREGATE_LAYOUT.calculationOffsetFromBottom;
  const sourceX = (index: number) =>
    x - width / 2 + 5 + ((width - 10) * (index + 0.5)) / inputRows.length;
  return (
    <g
      data-state-kind={
        scalar ? "accumulator" : activeGroup ? "active-group" : "hash-table"
      }
      data-state-partition={partition}
      data-pressure-pending={pendingPressure}
      data-aggregate-activity={activity ?? "idle"}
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
        P{partition} · {heading}
      </text>
      {lookup && inputRows.length > 0 && (
        <RoutingPaths
          inputRows={inputRows}
          focus={lookup}
          x={x}
          width={width}
          rowWidth={rowWidth}
          sourceY={sourceY}
          targetY={targetY}
          phase={routePhase}
          markerId={`${id}-arrow`}
          sourceX={sourceX}
          colorForKey={colorForKey}
        />
      )}
      <GroupRows
        groups={groups}
        empty={empty}
        focus={focus}
        receipt={receipt}
        receiptKey={receiptKey}
        x={x}
        top={top}
        rowWidth={rowWidth}
        rowY={rowY}
        colorForKey={colorForKey}
      />
      {newKey && (
        <text
          x={x}
          y={targetY + 4}
          textAnchor="middle"
          fill={COLORS.muted}
          fontSize={11}
        >
          New key · {lookupLabel}
        </text>
      )}
      <CalculationBox
        calculation={calculation}
        focus={focus}
        fn={fn}
        x={x}
        width={width}
        y={calculationY}
      />
      <text
        x={x}
        y={
          inputRows[0]?.kind === "contribution"
            ? calculationY - 12
            : bottom - AGGREGATE_LAYOUT.finalizeOffsetFromBottom
        }
        textAnchor="middle"
        className="aggregate-activity-small"
        data-aggregate-finalize={finalize ? "true" : undefined}
      >
        {finalize ?? explanation}
      </text>
      <SourceRowChips
        inputRows={inputRows}
        focus={lookup}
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
        {caption}
      </text>
    </g>
  );
};
