import type { ReactNode } from "react";
import { RecordBatchFrame } from "./DataGlyphs.tsx";

type DataBatchProps = {
  /** Horizontal center, in the parent SVG's coordinates. */
  x: number;
  /** Top edge. */
  y: number;
  width: number;
  height: number;
  /** Accessible name of the button, such as "Inspect batch B3". */
  label: string;
  /** Opens the lesson's inspector for this batch, by click, Enter or Space. */
  onInspect: () => void;
  /** Hover tooltip. */
  title?: string;
  /** "record-batch" draws the solid frame and "batch-fragment" a dashed one.
   * "file" and "row" draw no frame; the caller's content is the glyph. */
  kind?: "record-batch" | "batch-fragment" | "row" | "file";
  /** Identity color, usually the source's. It fills a band at the frame's left
   * edge, or the whole frame when the frame is small. */
  color?: string;
  /** Border color that marks this batch as active, such as Buffer's front batch. */
  emphasis?: string;
  /** Show the small table icon in the frame's corner when there is room. */
  marker?: boolean;
  opacity?: number;
  /** The diagram's CSS class, which sets its cursor and focus style. */
  className?: string;
  /** What to draw inside the frame, in the batch's own coordinates. */
  children?: ReactNode;
  /** Extra `data-*` attributes, for tests and inspection hooks. */
  [data: `data-${string}`]: string | boolean | undefined;
};

/** An inspectable unit of data, drawn as a frame with the caller's content and
 * clickable as a keyboard-accessible button. Every diagram uses it, so batches
 * behave the same in every lesson.
 */
export const DataBatch = ({
  x,
  y,
  width,
  height,
  label,
  onInspect,
  title,
  kind = "record-batch",
  color,
  emphasis,
  marker,
  opacity,
  className,
  children,
  ...data
}: DataBatchProps) => {
  return (
    <g
      transform={`translate(${x - width / 2} ${y})`}
      opacity={opacity}
      role="button"
      tabIndex={0}
      aria-label={label}
      className={className}
      data-data-kind={kind === "row" ? "row" : undefined}
      onClick={onInspect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onInspect();
        }
      }}
      {...data}
    >
      {title && <title>{title}</title>}
      {(kind === "record-batch" || kind === "batch-fragment") && (
        <RecordBatchFrame
          width={width}
          height={height}
          color={color}
          kind={kind}
          marker={marker}
          emphasis={emphasis}
        />
      )}
      {children}
    </g>
  );
};

/** One row of a batch, as the lesson wants it shown. */
export type DataBatchRow = {
  /** Row identity, exposed as `data-row-id`. */
  id: string;
  /** Grouping key, exposed as `data-key`. */
  key?: string;
  /** Main SVG text, optionally split into aligned column tspans. */
  text: ReactNode;
  /** Smaller second line, such as an aggregate state's count. */
  note?: string;
  /** Row fill, usually chosen from the key. */
  color: string;
  /** Label ink that stays readable on `color`. */
  textColor: string;
};

export const DATA_BATCH_ROW_STEP = 22;
const FRAME_PADDING = 2;

/** A `DataBatch` whose content is its rows. The frame's height comes from the
 * rows. Here `x` and `width` describe the rows and `y` is the first row's top;
 * the frame sits just outside them. `children` share the rows' coordinates.
 */
export const RowBatch = ({
  rows,
  x,
  y,
  width,
  rowStep = DATA_BATCH_ROW_STEP,
  fontSize = 11,
  kind = "record-batch",
  children,
  ...shell
}: {
  rows: DataBatchRow[];
  /** Vertical distance between row tops. Below the standard 22, rows switch
   * to the dense style used where many rows share a small space. */
  rowStep?: number;
  /** Main label size for standard rows. */
  fontSize?: number;
  /** As for `DataBatch`, without files. */
  kind?: "record-batch" | "batch-fragment" | "row";
} & Omit<DataBatchProps, "height" | "kind" | "marker">) => {
  const dense = rowStep < DATA_BATCH_ROW_STEP;
  const height = rows.length * rowStep;
  return (
    <DataBatch
      {...shell}
      x={x}
      y={y - FRAME_PADDING}
      width={width + 2 * FRAME_PADDING}
      height={Math.max(dense ? 3 : 4, height + (dense ? 3 : 2))}
      kind={kind}
      marker={false}
    >
      <g transform={`translate(${FRAME_PADDING} ${FRAME_PADDING})`}>
        {rows.map((row, i) => {
          const top = i * rowStep;
          const rowHeight = dense ? rowStep - 1 : row.note ? 20 : 18;
          return (
            <g key={row.id} data-row-id={row.id} data-key={row.key}>
              <rect
                y={top}
                width={width}
                height={rowHeight}
                rx={dense ? 2 : 4}
                fill={row.color}
              />
              {(!dense || rowStep >= 9) && (
                <text
                  x={width / 2}
                  y={top + (dense ? rowHeight / 2 : row.note ? 9 : 13)}
                  textAnchor="middle"
                  dominantBaseline={dense ? "central" : undefined}
                  fill={row.textColor}
                  fontSize={dense ? 9 : row.note ? 10 : fontSize}
                  fontWeight={dense ? undefined : "600"}
                >
                  {row.text}
                </text>
              )}
              {row.note && (
                <text
                  x={width / 2}
                  y={top + 18}
                  textAnchor="middle"
                  fill={row.textColor}
                  fontSize="8"
                >
                  {row.note}
                </text>
              )}
            </g>
          );
        })}
        {children}
      </g>
    </DataBatch>
  );
};
