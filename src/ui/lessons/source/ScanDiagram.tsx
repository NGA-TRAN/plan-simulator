import { FileGlyph, RecordBatchFrame } from "../../common/DataGlyphs.tsx";
import { fileDataColor } from "../../../presentation/dataGlyphs.ts";
import { COLORS } from "../../../presentation/colors.ts";
import type {
  Comparison,
  RunSnapshot,
  SourceRun,
} from "../../../core/source.ts";
import { batchGeometry } from "./sourcePresentation.ts";
import type { BatchFlight } from "./sourcePresentation.ts";
import { scanActivity } from "./scanActivity.ts";
import { ScanStateFlow } from "./ScanStateFlow.tsx";

export type ScanFileAppearance = {
  color: string;
  labelColor: string;
  description: string;
};

const ScanFile = ({
  file,
  x,
  y,
  labels,
  appearance,
}: {
  file: number;
  x: number;
  y: number;
  labels: boolean;
  appearance?: ScanFileAppearance;
}) => {
  const color = appearance?.color ?? fileDataColor(file);
  return (
    <g transform={`translate(${x},${y})`} data-file-id={file}>
      <title>{appearance?.description ?? `File F${file}`}</title>
      <FileGlyph
        width={41}
        height={35}
        color={color}
        label={labels ? `F${file}` : undefined}
        labelColor={appearance?.labelColor ?? COLORS.onData}
      />
    </g>
  );
};

const OrderLabel = ({
  order,
  stage,
  y,
}: {
  order: "Sorted" | "Unsorted" | "Empty";
  stage: "input" | "output";
  y: number;
}) => (
  <text
    aria-label={`${order} ${stage}`}
    textAnchor="middle"
    fontSize="13"
    y={y - 3}
  >
    <tspan x="40" fill={COLORS.ink} fontWeight="600">
      {order}
    </tspan>
    <tspan x="40" dy="16" fill={COLORS.muted}>
      {stage}
    </tspan>
  </text>
);

export const ScanDiagram = ({
  comparison,
  run,
  state,
  time,
  eventCount,
  labels,
  selected,
  onSelect,
  reducedMotion,
  batchHistory,
  fileAppearance,
  laneColors,
  partitioning,
  order,
}: {
  comparison: Comparison;
  run: SourceRun;
  state: RunSnapshot;
  time: number;
  eventCount: number;
  labels: boolean;
  selected: number | null;
  onSelect: (partition: number) => void;
  reducedMotion: boolean;
  batchHistory: BatchFlight[][];
  fileAppearance?: (file: number) => ScanFileAppearance;
  laneColors?: string[];
  partitioning?: "hash" | "range";
  order?: "Sorted" | "Unsorted";
}) => {
  const count = state.lanes.length;
  const {
    flightDuration,
    batchHeight,
    labelSpace,
    outputHeight,
    spawnInset,
    batchTravelPerUnit,
  } = batchGeometry(comparison.input);
  const operatorY = 54 + outputHeight;
  const filtering = comparison.input.filterEnabled;
  const hasBadge = filtering || Boolean(partitioning);
  const operatorHeight = filtering ? 224 : hasBadge ? 164 : 144;
  const extraHeight = operatorHeight - 62;
  const inputTop = operatorY + operatorHeight + 2;
  const inputHeight = 386 + extraHeight - inputTop;
  // Collapse only the presentation. Every partition remains in the simulation.
  const slots: (number | null)[] =
    count > 4
      ? [0, 1, null, count - 2, count - 1]
      : state.lanes.map((lane) => lane.partition);
  // Reserve a label column without offsetting the files from their reader or stream.
  const left = order ? 76 : 20;
  const spacing = (380 - left) / slots.length;
  const center = (slot: number) => left + spacing * (slot + 0.5);
  return (
    <svg
      className="scan-diagram"
      viewBox={`0 0 400 ${432 + extraHeight}`}
      aria-label={`Files flow upward into ${count} output partition streams`}
    >
      <defs>
        <clipPath id={`queue-clip-${run.id}`}>
          <rect x="0" y={inputTop} width="400" height={inputHeight} />
        </clipPath>
        <clipPath id={`output-clip-${run.id}`}>
          <rect x="0" y="54" width="400" height={outputHeight} />
        </clipPath>
      </defs>
      <text
        className="diagram-label"
        x={(left + 380) / 2}
        y="19"
        textAnchor="middle"
      >
        RecordBatches ↑
      </text>
      {order && (
        <>
          <OrderLabel
            order={comparison.totals.outputRows === 0 ? "Empty" : order}
            stage="output"
            y={54 + outputHeight / 2}
          />
          <OrderLabel
            order={order}
            stage="input"
            y={inputTop + inputHeight / 2}
          />
        </>
      )}
      {slots.map((partition, slot) => {
        const x = center(slot);
        if (partition === null)
          return (
            <g key="omitted" className="omitted-streams">
              <title>
                {count - 4} additional streams keep running and count toward the
                totals.
              </title>
              <text
                x={x}
                y={54 + outputHeight / 2}
                textAnchor="middle"
                className="stream-dots"
              >
                ···
              </text>
              <text
                x={x}
                y={inputTop + inputHeight / 2}
                textAnchor="middle"
                className="stream-dots"
              >
                ···
              </text>
              <text
                x={x}
                y={inputTop + inputHeight / 2 + 22}
                textAnchor="middle"
                className="omitted-label"
              >
                {count - 4} more streams
              </text>
            </g>
          );
        const lane = state.lanes[partition];
        const fraction =
          lane.status === "reading"
            ? Math.min(1, Math.max(0, time - lane.batchStartedAt))
            : 0;
        const progress =
          lane.fileId === null
            ? 0
            : Math.min(
                1,
                (lane.readBatchesInFile + fraction) /
                  comparison.input.batchesPerFile,
              );
        const shift = reducedMotion ? 0 : progress * 44;
        const queue = run.groups[partition].slice(
          lane.completedFiles,
          lane.completedFiles + Math.ceil(inputHeight / 44) + 1,
        );
        // Sequence guards prevent a same-time event from appearing before it
        // has actually been consumed when the user steps through the trace.
        const flights = batchHistory[partition].filter(
          (batch) =>
            batch.sequence <= eventCount &&
            (reducedMotion
              ? time < batch.at + flightDuration
              : batch.displayAt <= time &&
                time < batch.displayAt + flightDuration),
        );
        // Static previews show the newest pieces without stacking their labels.
        const visibleBatches = reducedMotion ? flights.slice(-2) : flights;
        const isSelected = selected === partition;
        return (
          <g
            key={partition}
            className="partition-lane"
            role="button"
            tabIndex={0}
            aria-label={`Inspect ${run.target}-partition run, partition ${partition}`}
            onClick={() => onSelect(partition)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(partition);
              }
            }}
          >
            <title>
              Partition {partition}: {lane.completedFiles} of{" "}
              {run.groups[partition].length} files read. Click to inspect
              polling.
            </title>
            <rect
              className="lane-backdrop"
              x={x - 31}
              y="30"
              width="62"
              height={361 + extraHeight}
              rx="12"
              fill={
                isSelected
                  ? COLORS.accentSurface
                  : laneColors
                    ? `color-mix(in srgb, ${laneColors[partition]} 8%, var(--lane))`
                    : COLORS.lane
              }
              stroke={isSelected ? COLORS.accentBorder : "transparent"}
            />
            <text x={x} y="46" textAnchor="middle" className="partition-label">
              P{partition}
            </text>
            <g
              clipPath={`url(#queue-clip-${run.id})`}
              data-testid={`queue-${partition}`}
            >
              {queue.map((file, index) => (
                <ScanFile
                  key={file}
                  file={file}
                  appearance={fileAppearance?.(file)}
                  x={x - 20}
                  y={inputTop + 7 + index * 44 - shift}
                  labels={labels}
                />
              ))}
            </g>
            <g
              clipPath={`url(#output-clip-${run.id})`}
              data-testid={`batch-${partition}`}
            >
              {visibleBatches.map((batch, index) => {
                const age = Math.max(0, time - batch.displayAt);
                const pieceHeight = filtering
                  ? Math.max(
                      3,
                      (batchHeight * batch.rows) /
                        comparison.input.rowsPerBatch,
                    )
                  : batchHeight;
                // Reduced motion uses readable stationary slots. Normal playback
                // reveals each piece through the operator's clipped top edge.
                const staticGap =
                  (outputHeight - batchHeight - labelSpace - 13) /
                  Math.max(1, visibleBatches.length - 1);
                const batchY = reducedMotion
                  ? operatorY -
                    batchHeight -
                    labelSpace -
                    3 -
                    (visibleBatches.length - 1 - index) * staticGap
                  : operatorY + spawnInset - age * batchTravelPerUnit;
                return (
                  <g
                    key={batch.sequence}
                    transform={`translate(${x - 18},${batchY})`}
                    data-batch-id={`F${batch.fileId}-B${batch.batchIndex}`}
                  >
                    <title>
                      F{batch.fileId}, batch {batch.batchIndex}: {batch.rows}{" "}
                      rows
                    </title>
                    <RecordBatchFrame
                      width={36}
                      height={pieceHeight}
                      color={
                        fileAppearance?.(batch.fileId).color ??
                        fileDataColor(batch.fileId)
                      }
                    />
                    {labels && (
                      <text
                        x="18"
                        y={pieceHeight + 11}
                        textAnchor="middle"
                        className="batch-id"
                      >
                        F{batch.fileId}·B{batch.batchIndex}
                      </text>
                    )}
                    {filtering && (
                      <text
                        x="18"
                        y={pieceHeight + (labels ? 22 : 11)}
                        textAnchor="middle"
                        className="batch-rows"
                      >
                        {batch.rows.toLocaleString("en-US")} rows
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
            <text
              x={x}
              y={404 + extraHeight}
              textAnchor="middle"
              className="queue-count"
            >
              {lane.status === "done"
                ? "✓ Done"
                : `${run.groups[partition].length - lane.completedFiles} left`}
            </text>
          </g>
        );
      })}
      <g className="source-operator" pointerEvents="none">
        <rect
          data-testid="operator-box"
          x="16"
          y={operatorY}
          width="368"
          height={operatorHeight}
          rx="10"
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
          strokeWidth="1.5"
        />
        <text
          x="200"
          y={operatorY + (hasBadge ? 20 : 24)}
          textAnchor="middle"
          className="operator-title"
        >
          DataSourceExec
        </text>
        {filtering && (
          <g
            className="filter-badge"
            data-testid="filter-badge"
            transform={`translate(${partitioning ? 44 : 124},${operatorY + 27})`}
          >
            <rect
              width="152"
              height="19"
              rx="9.5"
              fill={COLORS.warningSurface}
              stroke={COLORS.warningBorder}
            />
            <path d="M9 5 H19 L15 10 V14 L13 15 V10 Z" fill={COLORS.warning} />
            <text
              x="85"
              y="13"
              textAnchor="middle"
              fill={COLORS.warning}
              fontSize="10"
              fontWeight="600"
            >
              Filter · keep {comparison.input.keepPercent}%
            </text>
          </g>
        )}
        {partitioning && (
          <g
            data-testid="partitioning-badge"
            transform={`translate(${filtering ? 204 : 124},${operatorY + 27})`}
          >
            <rect
              width="152"
              height="19"
              rx="9.5"
              fill={COLORS.accentSurface}
              stroke={COLORS.accentBorder}
            />
            <path
              d="M10 5h3v9h-3z M15 5h3v9h-3z M20 5h3v9h-3z"
              fill={COLORS.accent}
            />
            <text
              x="88"
              y="13"
              textAnchor="middle"
              fill={COLORS.accent}
              fontSize="10"
              fontWeight="600"
            >
              {partitioning === "range"
                ? "Range partitioned"
                : "Hash partitioned"}
            </text>
          </g>
        )}
        {slots.map((partition, slot) => {
          if (partition === null) return null;
          const lane = state.lanes[partition];
          const activity = scanActivity(
            comparison,
            run.id,
            partition,
            eventCount,
            time,
          );
          const x = center(slot);
          const fraction =
            lane.status === "reading"
              ? Math.min(1, Math.max(0, time - lane.batchStartedAt))
              : 0;
          const progress =
            lane.status === "done"
              ? 1
              : (lane.readBatchesInFile + fraction) /
                comparison.input.batchesPerFile;
          return (
            <g key={partition}>
              <ScanStateFlow
                activity={activity}
                lane={lane}
                filtering={filtering}
                capacity={comparison.input.rowsPerBatch}
                x={x}
                top={operatorY + (hasBadge ? 52 : 32)}
                width={Math.min(64, spacing - 10)}
                color={
                  fileAppearance?.(
                    activity?.read.fileId ??
                      lane.fileId ??
                      run.groups[partition][0],
                  ).color ??
                  fileDataColor(
                    activity?.read.fileId ??
                      lane.fileId ??
                      run.groups[partition][0],
                  )
                }
                reducedMotion={reducedMotion}
              />
              <rect
                x={x - 18}
                y={operatorY + operatorHeight - 10}
                width="36"
                height="4"
                rx="2"
                fill={COLORS.border}
              />
              <rect
                x={x - 18}
                y={operatorY + operatorHeight - 10}
                width={36 * Math.min(1, progress)}
                height="4"
                rx="2"
                fill={
                  lane.status === "done"
                    ? COLORS.success
                    : (fileAppearance?.(lane.fileId ?? run.groups[partition][0])
                        .color ??
                      fileDataColor(lane.fileId ?? run.groups[partition][0]))
                }
              />
            </g>
          );
        })}
      </g>
      {!partitioning && (
        <text
          className="diagram-label"
          x="200"
          y={426 + extraHeight}
          textAnchor="middle"
        >
          Files · read in order ↑
        </text>
      )}
    </svg>
  );
};
