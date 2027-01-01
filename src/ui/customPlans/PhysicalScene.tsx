import { useId, useMemo } from "react";
import { prepareMemoryScan, scanFrame } from "../../core/memoryScanFrame.ts";
import {
  transfer,
  type Field,
  type Row,
  type Scan,
  type Stage,
} from "../../core/physical/types.ts";
import {
  COLORS,
  dataInk,
  PARTITION_COLORS,
} from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import { InspectMark } from "../common/Inspection.tsx";
import { inspectAction } from "../common/inspectAction.ts";
import { OutputBuffer } from "../common/OutputBuffer.tsx";
import { ProjectionColumnFlow } from "../common/ProjectionColumnFlow.tsx";
import { FilterMask } from "../lessons/filter/FilterDiagram.tsx";
import { MemoryScanFlow } from "../lessons/source/MemoryScanFlow.tsx";
import {
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { PhysicalGather } from "./PhysicalGather.tsx";
import { PhysicalJoin } from "./PhysicalJoin.tsx";
import { PhysicalLimit } from "./PhysicalLimit.tsx";
import { PhysicalMerge } from "./PhysicalMerge.tsx";
import { PhysicalReduction } from "./PhysicalReduction.tsx";
import { PhysicalSort } from "./PhysicalSort.tsx";
import { short } from "./presentation.ts";

function memory(stage: Stage, source: Scan) {
  const { partitions, ascending } = source;
  const model = prepareMemoryScan({
    partitions: partitions.length,
    partitionSizes: partitions.map((l) => l.length),
    ordering: ascending ? { scope: "partition", ascending } : null,
    batches: partitions.map((part, p) =>
      part.map(({ rows, sourcePartition, sourceBatch }, i) => ({
        id: `P${p}-B${i + 1}`,
        rows: rows.length,
        lineage: { partition: sourcePartition, batchId: `B${sourceBatch + 1}` },
      })),
    ),
  });
  const schedule = stage.batches.map((lane, p) => {
    const updates = stage.updates.filter((u) => u.partition === p);
    return {
      readAt: updates.filter((u) => u.phase === "Read").map((u) => u.start),
      endAt: stage.endAt[p],
      returns: lane.map(({ id, rows, at }, i) => ({
        id,
        rows: rows.length,
        at,
        input: updates[i].assignment!,
      })),
    };
  });
  return { model, schedule };
}
const ScanDetail = ({
  stage,
  source,
  time,
  open,
}: PhysicalScene & { source: Scan }) => {
  const { model, schedule } = useMemo(
    () => memory(stage, source),
    [stage, source],
  );
  const frame = scanFrame(model, schedule, time);
  return (
    <MemoryScanFlow
      frame={frame}
      transferDuration={transfer}
      inspect={(body) => open("RecordBatch", body)}
      inspectBatch={(p, b, pending) => {
        const batch = pending
          ? source.partitions[p][frame.lanes[p].inputs.indexOf(b)]
          : stage.batches[p].find((x) => x.id === b.id)!;
        showRows(
          open,
          `${pending ? "Assigned" : "Returned"} · ${b.id}`,
          stage.node.schema,
          batch.rows,
        );
      }}
    />
  );
};
const labels = (schema: Field[]) =>
  schema.map((f, i) => `${short(f.name, 12)}@${i}`);
const values = (r: Row, names: string[]) =>
  Object.fromEntries(names.map((name, i) => [name, r.cells[i]]));
const top = 114,
  bottom = 470;
const UnaryDetail = (props: PhysicalScene) => {
  const marker = useId().replaceAll(":", "");
  const { stage, time, open, batchSize, reduced } = props;
  const { op, schema } = stage.node;
  const child = stage.children[0];
  const inputColumns = labels(child.node.schema),
    outputs = labels(schema);
  const tested =
    op.operator === "FilterExec"
      ? [...new Set(op.predicates.map((term) => term.slot))]
      : [];
  const pitch =
    op.operator === "ProjectionExec"
      ? Math.max(360, Math.max(schema.length, inputColumns.length) * 142)
      : 390;
  const width = Math.max(420, pitch * child.node.partitions + 20);
  const end = bottom;
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        style={{ minWidth: width * 0.95, maxWidth: width }}
        viewBox={`0 0 ${width} ${end + 120}`}
        textAnchor="middle"
        role="group"
        aria-label={`${op.operator} flow`}
      >
        <defs>
          <marker
            id={marker}
            viewBox="0 0 8 8"
            refX={7}
            refY={4}
            markerWidth={4}
            markerHeight={4}
            orient="auto"
          >
            <path d="M0 0 L8 4 L0 8Z" fill={COLORS.edge} />
          </marker>
        </defs>
        <rect
          x={6}
          y={top}
          width={width - 12}
          height={end - top}
          rx={12}
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
        />
        <text x={width / 2} y={top + 24} fontWeight={650}>
          {op.operator}
        </text>
        {stage.batches.map((part, p) => {
          const x = ((p + 0.5) * width) / stage.node.partitions;
          const sent = part.filter((b) => b.at <= time);
          const updates = stage.updates.filter(
            (u) => u.partition === p && u.start <= time,
          );
          const last = updates.filter((u) => u.at <= time).at(-1);
          const latest = updates.filter((u) => u.input).at(-1);
          const current = latest?.input;
          const mask = latest && latest.at <= time ? (latest.mask ?? []) : [];
          const held = last?.buffered ?? [];
          return (
            <g key={p}>
              <text
                x={x}
                y={17}
                fontWeight={600}
                fill={dataInk(PARTITION_COLORS[p])}
              >
                P{p} · {sent.reduce((n, b) => n + b.rows.length, 0)} rows
                returned{stage.endAt[p] <= time ? " · Done" : ""}
              </text>
              <PhysicalTransfer {...props} x={x} y={24} p={p} />
              {op.operator === "ProjectionExec" && (
                <ProjectionColumnFlow
                  expressions={op.slots.map((expr, i) => {
                    const output = outputs[i];
                    if (typeof expr === "number")
                      return {
                        kind: "column",
                        input: inputColumns[expr],
                        output,
                      };
                    const inputs = [expr.left, expr.binary?.right].flatMap(
                      (arg) =>
                        arg && "slot" in arg ? [inputColumns[arg.slot]] : [],
                    );
                    return {
                      kind: "computed",
                      inputs: [...new Set(inputs)],
                      output,
                    };
                  })}
                  inputColumns={inputColumns}
                  inputs={
                    current?.rows
                      .slice(0, 3)
                      .map((r) => values(r, inputColumns)) ?? []
                  }
                  batch={
                    current && {
                      id: current.id,
                      // Projection has one output batch per input, in order.
                      rows: part[updates.length - 1].rows
                        .slice(0, 3)
                        .map((r) => ({
                          cells: values(r, outputs),
                        })),
                    }
                  }
                  x={x}
                  width={pitch - 12}
                  top={top}
                  bottom={end}
                  marker={marker}
                  rowCount={3}
                  partition={p}
                  color={PARTITION_COLORS[p]}
                  returned={sent.length}
                  expressionFraction={Math.min(0.2, 0.5 / outputs.length)}
                  phase={
                    !latest
                      ? 0
                      : reduced || time >= latest.at
                        ? 0.85
                        : progressWithin(
                            time,
                            latest.start,
                            latest.at - latest.start,
                          ) * 0.85
                  }
                />
              )}
              {op.operator === "FilterExec" && (
                <g transform={`translate(${x - 200} ${top})`}>
                  <text x={200} y={54} fontWeight={600}>
                    P{p} · {last?.matched ?? 0} matched
                    {op.projection &&
                      ` → ${short(outputs.join(", ") || "No columns", 23)}`}
                  </text>
                  <g
                    {...(held.length > 0 &&
                      inspectAction(() =>
                        showRows(
                          open,
                          `P${p} · Filter output buffer`,
                          schema,
                          held,
                        ),
                      ))}
                    aria-label={
                      held.length ? `Inspect P${p} output buffer` : undefined
                    }
                  >
                    <OutputBuffer
                      x={200}
                      y={72}
                      width={334}
                      height={40}
                      held={held.length}
                      target={batchSize}
                    >
                      <title>Matches waiting to be returned</title>
                    </OutputBuffer>
                    {!!held.length && <InspectMark x={350} y={90} />}
                  </g>
                  {current && (
                    <g transform="translate(0 134)">
                      <FilterMask
                        column={
                          tested.length === 1
                            ? short(child.node.schema[tested[0]].name, 9)
                            : "Inputs"
                        }
                        decisions={mask.slice(0, 4)}
                        rows={current.rows.slice(0, 4).map((r) => ({
                          id: r.id,
                          amount: short(
                            tested.map((i) => r.cells[i] ?? "NULL").join(", "),
                            9,
                          ),
                        }))}
                      />
                      <g
                        {...inspectAction(() =>
                          showRows(
                            open,
                            `P${p} · ${current.id}`,
                            [
                              ...child.node.schema,
                              {
                                name: "Predicate",
                                type: "Truth",
                                nullable: false,
                              },
                            ],
                            current.rows.map((r, i) => ({
                              ...r,
                              cells: [...r.cells, mask[i] ?? "Evaluating"],
                            })),
                          ),
                        )}
                        aria-label={`Inspect P${p} predicate`}
                      >
                        <rect
                          x={45}
                          y={158}
                          width={310}
                          height={30}
                          rx={5}
                          fill={COLORS.lane}
                        />
                        <text x={197} y={178}>
                          {tested.length > 1
                            ? short(
                                tested
                                  .map((i) => child.node.schema[i].name)
                                  .join(", "),
                                32,
                              )
                            : `First four rows · ${current.id}`}
                        </text>
                        <InspectMark x={339} y={173} />
                      </g>
                    </g>
                  )}
                </g>
              )}
            </g>
          );
        })}
        {child.batches.map((_, p) => {
          const x = ((p + 0.5) * width) / child.node.partitions;
          return (
            <g key={p}>
              <PhysicalTransfer {...props} stage={child} p={p} x={x} y={end} />
              <text x={x} y={end + 110}>
                P{p} · From {child.node.op.operator}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const PhysicalOperator = (props: PhysicalScene) => {
  const { op } = props.stage.node;
  switch (op.operator) {
    case "CoalescePartitionsExec":
      return <PhysicalGather {...props} />;
    case "SortExec":
      return <PhysicalSort {...props} />;
    case "SortPreservingMergeExec":
      return <PhysicalMerge {...props} />;
    case "LocalLimitExec":
    case "GlobalLimitExec":
      return <PhysicalLimit {...props} />;
    case "HashJoinExec":
      return <PhysicalJoin {...props} />;
    case "AggregateExec":
    case "RepartitionExec":
      return <PhysicalReduction {...props} />;
    case "DataSourceExec":
      return <ScanDetail {...props} source={op} />;
    default:
      return <UnaryDetail {...props} />;
  }
};
