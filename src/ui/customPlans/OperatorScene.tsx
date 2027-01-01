import { useId } from "react";
import type { BoundSource } from "../../core/unaryPlan.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import { InspectMark } from "../common/Inspection.tsx";
import { inspectAction } from "../common/inspectAction.ts";
import { OutputBuffer } from "../common/OutputBuffer.tsx";
import { ProjectionColumnFlow } from "../common/ProjectionColumnFlow.tsx";
import { FilterMask } from "../lessons/filter/FilterDiagram.tsx";
import { MemoryScanFlow } from "../lessons/source/MemoryScanFlow.tsx";
import {
  Transfers,
  edgeHeight,
  inspectRows,
  type SceneProps,
} from "./Batches.tsx";
import { short, type Frame } from "./presentation.ts";

type FilterState = Extract<
  Frame["stages"][number],
  { operator: "FilterExec" }
>["frame"];
const FilterLane = ({
  state,
  p,
  i,
  run,
  open,
}: Pick<SceneProps, "run" | "open"> & {
  state: FilterState;
  p: number;
  i: number;
}) => {
  const stage = run.stages[i];
  if (stage.operator !== "FilterExec") return null;
  const { decisions, matched, outputs, buffered, ended } = state.snapshot!;
  const working = state.working!.find((w) => w.partition === p);
  const current =
    working?.batch ?? stage.input.batches[p][decisions[p].length - 1];
  const mask = working ? [] : (decisions[p].at(-1) ?? []);
  const pending = buffered[p];
  const { column } = state.plan;
  const returned = outputs[p].reduce((n, b) => n + b.rows.length, 0);
  const inspectBuffer = () =>
    inspectRows(open, `P${p} · Filter output buffer`, stage.schema, pending);
  return (
    <g transform="translate(-200 0)" textAnchor="middle">
      <rect
        x={22}
        y={38}
        width={356}
        height={302}
        rx={9}
        fill={COLORS.activitySurface}
      />
      <text x={200} y={62} fontWeight={600} fill={dataInk(PARTITION_COLORS[p])}>
        P{p} · {matched[p]} matched · {returned} returned
      </text>
      <g
        {...(pending.length > 0 && inspectAction(inspectBuffer))}
        aria-label={pending.length ? `Inspect P${p} output buffer` : undefined}
      >
        <OutputBuffer
          x={200}
          y={76}
          width={330}
          held={pending.length}
          target={run.batchSize}
          height={46}
        >
          <text x={200} y={111} fontSize={12}>
            {pending.length
              ? `${pending
                  .slice(0, 3)
                  .map((r) => r.id)
                  .join(" · ")}${pending.length > 3 ? " …" : ""}`
              : ended[p]
                ? "Drained"
                : "Empty"}
          </text>
        </OutputBuffer>
        {pending.length > 0 && (
          <>
            <title>Inspect held matches</title>
            <InspectMark x={351} y={89} />
          </>
        )}
      </g>
      {current ? (
        <g transform="translate(0 137)">
          <FilterMask
            column={short(column, 9)}
            decisions={mask.slice(0, 4)}
            rows={current.rows.slice(0, 4).map((row) => ({
              id: row.id,
              amount: row.cells[column] as number | null,
            }))}
          />
          <g
            {...inspectAction(() =>
              open(
                `P${p} · ${current.id}`,
                <>
                  <p>
                    {working ? "Evaluating" : "Predicate decisions"} · {column}
                  </p>
                  <table>
                    <thead>
                      <tr>
                        <th>Source row</th>
                        <th>{column}</th>
                        <th>Predicate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {current.rows.map((row, k) => (
                        <tr key={row.id}>
                          <td>{row.id}</td>
                          <td>{row.cells[column] ?? "NULL"}</td>
                          <td>{mask[k] ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>,
              ),
            )}
            aria-label={`Inspect P${p} predicate`}
          >
            <title>Inspect the complete input mask</title>
            <rect
              x={45}
              y={158}
              width={310}
              height={30}
              rx={5}
              fill={COLORS.lane}
            />
            <text x={197} y={178} fontSize={12}>
              {working ? "Evaluating" : "Latest"} · {current.id} ·{" "}
              {working
                ? `${current.rows.length} rows`
                : `${mask.filter((d) => d === "TRUE").length} of ${current.rows.length} pass`}
            </text>
            <InspectMark x={339} y={173} />
          </g>
        </g>
      ) : (
        <text x={200} y={220}>
          {ended[p] ? "No input" : "Waiting for input"}
        </text>
      )}
    </g>
  );
};

export const OperatorScene = ({
  source,
  i,
  ...props
}: SceneProps & { source: BoundSource; i: number }) => {
  const marker = useId().replaceAll(":", "");
  const { run, frame, open, reduced } = props;
  const state = frame.stages[i];
  const stage = run.stages[i];
  if (state.operator === "DataSourceExec") {
    return (
      <>
        <p className="fp-source">
          {source.table} · partition_sizes=[
          {source.partitions.map((p) => p.length).join(", ")}] · Batch target{" "}
          {run.batchSize}
        </p>
        <MemoryScanFlow
          frame={state.frame}
          transferDuration={run.transfer}
          inspect={(content) => open("RecordBatch", content)}
          inspectBatch={(p, batch, pending) => {
            const data = pending
              ? source.partitions[p][state.frame.lanes[p].inputs.indexOf(batch)]
              : stage.output.batches[p].find((b) => b.id === batch.id)!;
            inspectRows(
              open,
              `${pending ? "Assigned" : "Returned"} · ${batch.id}`,
              source.schema,
              data.rows,
            );
          }}
        />
      </>
    );
  }
  const pitch =
    state.operator === "FilterExec"
      ? 390
      : Math.max(
          360,
          Math.max(stage.schema.length, run.stages[i - 1].schema.length) * 125,
        );
  const width = pitch * frame.results.length + 20;
  const top = edgeHeight + 24,
    bottom = top + 356;
  const height = bottom + edgeHeight + 30;
  return (
    <>
      <div className="operator-flow-scroll">
        <svg
          className="fp-streams"
          style={{ minWidth: width * 0.95, maxWidth: width }}
          viewBox={`0 0 ${width} ${height}`}
          textAnchor="middle"
          role="group"
          aria-label={`${state.operator} flow`}
        >
          <defs>
            <marker
              id={marker}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="4"
              markerHeight="4"
              orient="auto"
            >
              <path d="M0 0 L8 4 L0 8Z" fill={COLORS.edge} />
            </marker>
          </defs>
          <rect
            x={6}
            y={top}
            width={width - 12}
            height={bottom - top}
            rx={12}
            fill={COLORS.operatorSurface}
            stroke={COLORS.operatorBorder}
          />
          <text x={width / 2} y={top + 24} fontWeight={650}>
            {state.operator}
          </text>
          {frame.results.map((_, p) => {
            const x = 10 + pitch * (p + 0.5);
            const snapshot = state.frame.snapshot!;
            const outputs = snapshot.outputs[p];
            const current =
              state.operator === "ProjectionExec"
                ? state.frame.working!.find((w) => w.partition === p)
                : undefined;
            const start = current?.input.start ?? 0;
            return (
              <g key={p}>
                <text x={x} y={17} fill={dataInk(PARTITION_COLORS[p])}>
                  P{p} · {outputs.length}{" "}
                  {outputs.length === 1 ? "batch" : "batches"} returned
                  {snapshot.ended[p] ? " · Done" : ""}
                </text>
                <Transfers {...props} from={i} p={p} x={x} y={24} />
                {state.operator === "FilterExec" ? (
                  <g transform={`translate(${x} ${top})`}>
                    <FilterLane state={state.frame} {...{ p, i, run, open }} />
                  </g>
                ) : (
                  <ProjectionColumnFlow
                    expressions={state.frame.plan.expressions}
                    inputColumns={[...state.frame.plan.inputColumns]}
                    inputs={
                      current?.input.rows.slice(0, 3).map((r) => r.cells) ?? []
                    }
                    batch={
                      current && {
                        id: current.output.id,
                        rows: current.output.rows.slice(0, 3),
                      }
                    }
                    x={x}
                    width={pitch - 12}
                    top={top}
                    bottom={bottom}
                    marker={marker}
                    rowCount={3}
                    partition={p}
                    color={PARTITION_COLORS[p]}
                    returned={outputs.length}
                    phase={
                      current
                        ? reduced
                          ? 0.94
                          : progressWithin(
                              frame.time,
                              start,
                              current.input.at - start,
                            )
                        : 0
                    }
                  />
                )}
                <Transfers {...props} from={i - 1} p={p} x={x} y={bottom} />
                <text x={x} y={height - 10} fill={COLORS.muted}>
                  P{p} · From {run.stages[i - 1].operator}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="fp-note">
        {state.operator === "FilterExec"
          ? "Mask preview: first four rows."
          : "Column preview: first three rows."}
      </p>
    </>
  );
};
