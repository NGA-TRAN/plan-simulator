import {
  COLORS,
  dataInk,
  PARTITION_COLORS,
} from "../../presentation/colors.ts";
import { InspectMark } from "../common/Inspection.tsx";
import { OutputBuffer } from "../common/OutputBuffer.tsx";
import { PlanViewport, type PlanControls } from "../fullPlans/PlanViewport.tsx";
import { edgeHeight, Transfers, type SceneProps } from "./Batches.tsx";
import { WorkDot } from "./WorkDot.tsx";
import {
  laneState,
  rows,
  short,
  type PlanDescription,
} from "./presentation.ts";

function layout(description: PlanDescription, frame: SceneProps["frame"]) {
  let top = 46;
  const outline = [];
  for (const { node, depth } of description.outline) {
    const index = Number(node.id);
    const lanes = frame.results.map((_, p) =>
      laneState(frame.stages[index], p),
    );
    const height = node.op === "FilterExec" ? 138 : 98;
    top += edgeHeight;
    const y = top;
    top += height;
    const state = lanes.every((l) => l.ended)
      ? "Done"
      : lanes.some((l) => l.started)
        ? "Active"
        : "Waiting";
    outline.push({
      node,
      depth,
      detail: node.detail,
      index,
      y,
      height,
      lanes,
      state,
    });
  }
  return { outline, height: top + 14 };
}

export const Overview = ({
  description,
  ...props
}: SceneProps & PlanControls<string> & { description: PlanDescription }) => {
  const { run, frame, selected } = props;
  const parts = frame.results.length;
  const width = Math.max(420, parts * 222 + 20);
  const pitch = (width - 20) / parts;
  const center = (p: number) => 10 + (p + 0.5) * pitch;
  const { outline, height } = layout(description, frame);
  function interval(index: number, p: number) {
    const stage = run.stages[index];
    const stream =
      stage.operator === "DataSourceExec" ? stage.output : stage.input;
    return stream.batches[p].find((b) => b.at > frame.time);
  }
  // Follow one lane until it finishes instead of jumping between partitions.
  const lane = frame.ended.indexOf(false);
  const moving =
    frame.flights.find((f) => f.partition === lane)?.from ??
    frame.stages.findIndex(
      (s) =>
        s.operator !== "DataSourceExec" &&
        s.frame.working?.some((w) => w.partition === lane),
    );
  const current =
    outline.find((entry) => entry.index === moving) ??
    [...outline]
      .reverse()
      .find((entry) => entry.lanes[lane] && !entry.lanes[lane].ended) ??
    outline[0];
  return (
    <PlanViewport
      {...props}
      outline={outline}
      width={width}
      h={height}
      diagramLabel={`${parts} physical ${parts === 1 ? "partition" : "partitions"}`}
      follow={{
        id: current.node.id,
        margin: edgeHeight + 20,
        height: current.height,
        bottom: frame.time === 0,
      }}
    >
      {(nodeProps) => (
        <>
          {frame.results.map((part, p) => (
            <g
              key={p}
              transform={`translate(${center(p)} 0)`}
              textAnchor="middle"
            >
              <rect
                x={-pitch / 2 + 6}
                y={10}
                width={pitch - 12}
                height={36}
                rx={9}
                fill={COLORS.surface}
                stroke={COLORS.border}
              />
              <text
                y={33}
                fontWeight={600}
                fill={frame.ended[p] ? COLORS.success : COLORS.ink}
              >
                P{p} · Result ·{" "}
                {rows(part.reduce((n, b) => n + b.rows.length, 0))}
                {frame.ended[p] && " · Done"}
              </text>
            </g>
          ))}
          {outline.map(({ node, index, y, height, lanes }) => (
            <g key={node.id}>
              {lanes.map((_, p) => (
                <Transfers
                  key={p}
                  {...props}
                  from={index}
                  p={p}
                  x={center(p)}
                  y={y - edgeHeight}
                />
              ))}
              <g
                {...nodeProps(node.id)}
                transform={`translate(0 ${y})`}
                aria-label={`${node.op} · ${node.detail}`}
              >
                <title>
                  {node.op} · {node.detail}
                </title>
                <rect
                  x={5}
                  width={width - 10}
                  height={height}
                  rx={12}
                  data-surface="operator"
                  fill={COLORS.operatorSurface}
                  stroke={
                    selected === node.id ? COLORS.accent : COLORS.operatorBorder
                  }
                  strokeWidth={selected === node.id ? 2 : 1}
                />
                <text x={20} y={24} fontWeight={650}>
                  {node.op}
                  <tspan
                    dx={12}
                    fontWeight={400}
                    fontSize={12}
                    fill={COLORS.muted}
                  >
                    {short(node.detail, Math.floor((width - 204) / 7))}
                  </tspan>
                </text>
                <InspectMark x={width - 25} y={19} size={18} />
                {lanes.map((lane, p) => (
                  <g
                    key={p}
                    transform={`translate(${center(p)} 35)`}
                    textAnchor="middle"
                  >
                    <rect
                      x={-pitch / 2 + 6}
                      width={pitch - 12}
                      height={height - 45}
                      rx={7}
                      fill={COLORS.activitySurface}
                    />
                    <WorkDot
                      time={frame.time}
                      interval={interval(index, p)}
                      p={p}
                      pitch={pitch}
                      reduced={props.reduced}
                    />
                    <text
                      y={20}
                      fill={dataInk(PARTITION_COLORS[p])}
                      fontWeight={600}
                    >
                      P{p} · {lane.action}
                    </text>
                    <text y={40} fontSize={12}>
                      {rows(lane.returned)} returned
                      {lane.ended ? " · Done" : ""}
                    </text>
                    {lane.held !== undefined && (
                      <OutputBuffer
                        x={0}
                        y={53}
                        width={pitch - 32}
                        height={30}
                        held={lane.held}
                        target={run.batchSize}
                      >
                        <title>Matches waiting to be returned</title>
                      </OutputBuffer>
                    )}
                  </g>
                ))}
              </g>
            </g>
          ))}
        </>
      )}
    </PlanViewport>
  );
};
