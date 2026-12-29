import { MOTION } from "../../../presentation/motion.ts";
import { COLORS } from "../../../presentation/colors.ts";
import type { LaneSnapshot } from "../../../core/source.ts";
import type { scanActivity } from "./scanActivity.ts";

/** Source-reader details are abstract; these nodes explain this lesson's trace. */
export const ScanStateFlow = ({
  activity,
  lane,
  filtering,
  capacity,
  x,
  top,
  width,
  color,
  reducedMotion,
}: {
  activity: ReturnType<typeof scanActivity>;
  lane: LaneSnapshot;
  filtering: boolean;
  capacity: number;
  x: number;
  top: number;
  width: number;
  color: string;
  reducedMotion: boolean;
}) => {
  const readY = top + (filtering ? 115 : 55);
  const filterY = top + 47;
  const active = activity
    ? activity.phase < MOTION.scan.readFraction
      ? "read"
      : filtering && activity.phase < MOTION.scan.packFraction
        ? "filter"
        : activity.outputs.length
          ? "batch"
          : filtering
            ? "filter"
            : "read"
    : undefined;
  const box = (y: number, height: number, kind: string) => (
    <rect
      x={x - width / 2}
      y={y}
      width={width}
      height={height}
      rx="5"
      data-scan-node={kind}
      data-surface="activity"
      fill={COLORS.activitySurface}
      stroke={active === kind ? color : COLORS.border}
      strokeWidth={active === kind ? 1.5 : 1}
    />
  );
  const waiting = lane.status === "done" ? "No more files" : "Await data";
  const outputLabel = activity
    ? activity.outputs.length
      ? activity.outputs.map((e) => e.rows).join(" + ") +
        (activity.outputs.length === 1 ? " rows" : "")
      : filtering && activity.kept === undefined
        ? "Filter next"
        : "No output"
    : lane.status === "done"
      ? "Stream ended"
      : lane.bufferedRows
        ? "Filling batch"
        : "Await data";
  const routeEnd =
    filtering && !activity?.outputs.length ? filterY + 54 : top + 32;
  const available =
    activity?.kept === undefined
      ? undefined
      : lane.bufferedRows +
        activity.outputs.reduce((sum, e) => sum + e.rows, 0);
  const packing =
    available !== undefined && activity?.kept !== undefined
      ? `${available - activity.kept} + ${activity.kept} = ${available}`
      : "";
  return (
    <g
      data-scan-inside={lane.partition}
      data-scan-stage={active ?? "idle"}
      data-scan-read-file={activity?.read.fileId ?? ""}
    >
      <title>
        P{lane.partition}: logical reader flow. Highlights explain the last
        consumed read and add no processing time. Retained-row packing is this
        lesson’s teaching policy.
      </title>
      <path
        d={`M${x} ${readY} V${top + 32} m-3 4 3-4 3 4`}
        fill="none"
        stroke={COLORS.edge}
        strokeWidth="1.3"
      />
      {activity && !reducedMotion && (
        <circle
          data-scan-flow-particle="true"
          cx={x}
          cy={readY - (readY - routeEnd) * activity.phase}
          r="2.6"
          fill={color}
        />
      )}
      {box(top, 32, "batch")}
      <text x={x} y={top + 11} className="scan-flow-label">
        RecordBatch
      </text>
      <text
        x={x}
        y={top + 24}
        className="scan-flow-value"
        data-scan-output="true"
      >
        {outputLabel}
      </text>
      {filtering && (
        <g>
          {box(filterY, 54, "filter")}
          <text x={x} y={filterY + 10} className="scan-flow-label">
            Keep / pack
          </text>
          <text
            x={x}
            y={filterY + 21}
            className="scan-flow-value"
            data-scan-filter="true"
          >
            {activity?.kept === undefined
              ? lane.status === "done"
                ? "Finished"
                : "Await rows"
              : `${activity.kept} kept`}
          </text>
          <text
            x={x}
            y={filterY + 31}
            className="scan-flow-small"
            data-scan-removed="true"
          >
            {activity?.removed === undefined
              ? ""
              : `${activity.removed} removed`}
          </text>
          <text
            x={x}
            y={filterY + 41}
            className="scan-flow-small"
            data-scan-packing="true"
            textLength={packing.length > 14 ? width - 6 : undefined}
            lengthAdjust="spacingAndGlyphs"
          >
            {packing}
          </text>
          <text
            x={x}
            y={filterY + 51}
            className="scan-flow-small"
            data-scan-buffer="true"
          >
            {lane.bufferedRows}/{capacity} held
          </text>
        </g>
      )}
      {box(readY, 32, "read")}
      <text
        x={x}
        y={readY + 11}
        className="scan-flow-label"
        data-scan-read="true"
      >
        {activity
          ? `Read F${activity.read.fileId}·${activity.read.inputBatchIndex}`
          : lane.fileId !== null
            ? `File F${lane.fileId}`
            : "Source reader"}
      </text>
      <text
        x={x}
        y={readY + 24}
        className="scan-flow-value"
        data-scan-read-rows="true"
      >
        {activity ? `${activity.read.rows} rows` : waiting}
      </text>
      <text x={x} y={readY + 42} className="scan-flow-small">
        {lane.status === "done"
          ? "End of stream"
          : activity
            ? activity.fileEnded
              ? "File ended"
              : "Last read"
            : "Waiting for data"}
      </text>
    </g>
  );
};
