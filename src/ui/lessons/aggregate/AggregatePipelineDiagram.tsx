import { RowBatch } from "../../common/DataBatch.tsx";
import { shadedDataAppearance, COLORS } from "../../../presentation/colors.ts";
import { useId } from "react";
import { AggregateStateFlow } from "../../common/AggregateStateFlow.tsx";
import { aggregateSnapshot } from "../../../core/aggregate.ts";
import type { AggregateRow, AggregateRun } from "../../../core/aggregate.ts";
import type {
  AggregatePipeline,
  AggregateTransfer,
} from "../../../core/aggregatePipeline.ts";
import {
  PIPELINE_ROUTING_TIME,
  PIPELINE_PARTITION_KEYS,
} from "../../../core/aggregatePipeline.ts";
import {
  INPUT_ROUTE_STAGGER,
  repartitionRouteRows,
} from "../repartition/repartitionPresentation.ts";
import { repartitionSnapshot } from "../../../core/repartition.ts";
import {
  AGGREGATE_ROW_STEP as ROW_STEP,
  aggregateInputQueue,
  aggregateRowLabel,
  stateLabel,
} from "./aggregatePresentation.ts";

const WIDTH = 760;
const laneX = (partition: number, count: number) =>
  24 + ((WIDTH - 48) / count) * (partition + 0.5);
const keyAppearance = (key: string) =>
  shadedDataAppearance(
    (key.charCodeAt(0) - 65) % 3,
    [78, 50, 30][Math.floor((key.charCodeAt(0) - 65) / 3)],
    55,
  );
export const pipelineKeyColor = (key: string) => keyAppearance(key).color;
const keyTextColor = (key: string) => keyAppearance(key).labelColor;

const Rows = ({
  rows,
  x,
  y,
  onSelect,
  compact = false,
  width: customWidth,
  kind = "record-batch",
}: {
  rows: AggregateRow[];
  x: number;
  y: number;
  onSelect: (rows: AggregateRow[]) => void;
  compact?: boolean;
  width?: number;
  kind?: "record-batch" | "batch-fragment" | "row";
}) => {
  const kindName =
    kind === "row"
      ? "row"
      : kind === "batch-fragment"
        ? "batch fragment"
        : "batch";
  return (
    <RowBatch
      rows={rows.map((row) => {
        const avgState = compact && row.kind === "state" && row.fn === "AVG";
        return {
          id: row.id,
          key: row.key,
          text:
            compact && row.kind === "state"
              ? `${row.key} · ${stateLabel(row)}`
              : aggregateRowLabel(row),
          note: avgState ? `n ${row.count}` : undefined,
          color: pipelineKeyColor(row.key),
          textColor: keyTextColor(row.key),
        };
      })}
      x={x}
      y={y}
      width={customWidth ?? (compact ? 88 : 120)}
      fontSize={compact ? 10 : 11}
      kind={kind}
      label={`Inspect ${kindName}: ${rows.map(aggregateRowLabel).join("; ")}`}
      className="aggregate-batch"
      onInspect={() => onSelect(rows)}
    />
  );
};

export const AggregatePipelineDiagram = ({
  run,
  time,
  onSelect,
}: {
  run: AggregatePipeline;
  time: number;
  onSelect: (rows: AggregateRow[]) => void;
}) => {
  const clip = useId().replace(/:/g, "");
  const preserveOrder = !!run.repartition.preserveOrder;
  const sorted = run.partial.order === "sorted";
  const finalTop = 90;
  const finalBottom = 340;
  const exchangeTop = finalBottom + 80;
  const exchangeBottom = exchangeTop + (preserveOrder ? 300 : 270);
  const assemblyTop = exchangeTop + (preserveOrder ? 142 : 70);
  const partialTop = exchangeBottom + 95;
  // Sorted Partial needs room for both the open group and its predecessor's
  // completion receipt above the calculation box.
  const inputTop =
    partialTop + (sorted ? 230 : run.config.pressure ? 280 : 400);
  const inputBottom = inputTop + 180;
  const mergeInputX = (output: number, input: number) =>
    laneX(output, 3) - 84 + (168 * (input + 0.5)) / run.config.partitions;
  const exchangeEnded = new Set(
    run.repartition.events
      .filter(
        (e) => e.kind === "input-end" && e.at <= time - PIPELINE_ROUTING_TIME,
      )
      .map((e) => e.input),
  );
  const partial = aggregateSnapshot(run.partial, time);
  const final = aggregateSnapshot(run.final, time);
  const exchange = repartitionSnapshot(
    run.repartition,
    Math.max(0, time - PIPELINE_ROUTING_TIME),
  );
  const stateRows = new Map(
    run.partialLinks.flatMap((link) =>
      link.rows.map((row) => [row.id, row] as const),
    ),
  );
  const routes = run.repartition.events.filter(
    (e) =>
      e.kind === "route" && e.at <= time && time < e.at + PIPELINE_ROUTING_TIME,
  );
  const flights = (
    links: AggregateTransfer[],
    count: number,
    from: number,
    to: number,
    name: string,
  ) => (
    <g clipPath={`url(#${clip}-${name})`}>
      {links
        .filter((l) => l.start <= time && time < l.end)
        .map((l) => (
          <g
            key={l.id}
            data-transfer={name}
            data-output-batch={l.id}
            data-partition={l.partition}
          >
            <Rows
              rows={l.rows}
              x={laneX(l.partition, count)}
              y={
                from -
                ((time - l.start) / (l.end - l.start)) *
                  (from - to + l.rows.length * ROW_STEP)
              }
              onSelect={onSelect}
            />
          </g>
        ))}
    </g>
  );
  const table = (
    stage: "partial" | "final",
    model: AggregateRun,
    top: number,
    bottom: number,
  ) => {
    const state = stage === "partial" ? partial : final;
    const count = model.config.partitions;
    const activeGroup = model.order !== "unordered";
    return (
      <g data-pipeline-stage={stage}>
        <rect
          x="24"
          y={top}
          width={WIDTH - 48}
          height={bottom - top}
          rx="12"
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
        />
        <text x="42" y={top + 23} className="operator-title">
          AggregateExec · {stage === "partial" ? "Partial" : "FinalPartitioned"}
        </text>
        <text
          x={WIDTH - 42}
          y={top + 23}
          textAnchor="end"
          className="repartition-mode-badge"
        >
          {stage === "partial" ? "Raw rows → states" : "States → values"} ·{" "}
          {run.config.fn}
        </text>
        <text
          x="42"
          y={top + 44}
          fontSize="11"
          fill={activeGroup ? COLORS.success : COLORS.warning}
          data-stage-streaming={activeGroup}
        >
          {activeGroup
            ? "Pipeline streaming · finish at key changes"
            : stage === "partial" && run.config.pressure
              ? "Early states under memory pressure"
              : "Non-pipeline streaming · wait for input end"}
        </text>
        {state.groups.map((groups, p) => (
          <AggregateStateFlow
            key={p}
            run={model}
            time={time}
            partition={p}
            groups={groups}
            pendingPressure={state.pendingPressure[p]}
            x={laneX(p, count)}
            width={188}
            top={top + 58}
            bottom={bottom}
            colorForKey={(key) => ({
              fill: pipelineKeyColor(key),
              text: keyTextColor(key),
            })}
            onSelect={onSelect}
          />
        ))}
      </g>
    );
  };
  return (
    <article
      className="run-card aggregate-pipeline"
      data-testid="aggregate-pipeline"
    >
      <div className="run-title">
        <div>
          <h2 className="aggregate-heading">
            <span>
              {preserveOrder
                ? "Keep groups in order through the exchange."
                : sorted
                  ? "Sorted locally. Mixed at the exchange."
                  : "Group locally. Bring matching states together."}
            </span>
          </h2>
          <span className="run-subtitle">
            Read from bottom to top · one connected plan
          </span>
        </div>
        <span className={`run-status ${time >= run.duration ? "done" : ""}`}>
          {time >= run.duration
            ? "Complete"
            : time === 0
              ? "Ready"
              : "In progress"}
        </span>
      </div>
      <div className="aggregate-pipeline-legend key-legend">
        {PIPELINE_PARTITION_KEYS.map((keys, p) => (
          <span key={keys}>
            {[...keys].map((key) => (
              <i key={key} style={{ background: pipelineKeyColor(key) }} />
            ))}
            P{p} · {[...keys].join(" / ")}
          </span>
        ))}
        <span>Color family = output partition · shade = group key</span>
      </div>
      <div className="aggregate-pipeline-flow">
        <svg
          viewBox={`0 0 ${WIDTH} ${inputBottom + 40}`}
          role="group"
          aria-label="Partial, hash repartition and FinalPartitioned connected flow"
        >
          <defs>
            {[
              ["result", 20, finalTop],
              ["final", finalBottom, exchangeTop],
              ["partial", exchangeBottom, partialTop],
              ["input", inputTop, inputBottom],
            ].map(([name, top, bottom]) => (
              <clipPath key={name} id={`${clip}-${name}`}>
                <rect
                  x="24"
                  y={Number(top)}
                  width={WIDTH - 48}
                  height={Number(bottom) - Number(top)}
                />
              </clipPath>
            ))}
          </defs>
          <text x="24" y="18" className="diagram-label">
            FINAL VALUES · 3 DISJOINT PARTITIONS
          </text>
          {flights(run.resultLinks, 3, finalTop, 20, "result")}
          {flights(run.finalLinks, 3, exchangeTop, finalBottom, "final")}
          {flights(
            run.partialLinks,
            run.config.partitions,
            partialTop,
            exchangeBottom,
            "partial",
          )}
          <g clipPath={`url(#${clip}-input)`}>
            {run.partial.inputs.map((batches, p) => {
              const queue = aggregateInputQueue(
                batches,
                time,
                run.config.rowsPerBatch,
                ROW_STEP,
                20,
              );
              return (
                <g key={p} data-input-partition={p}>
                  {queue.map(({ batch, offset }) => (
                    <g key={batch.id} data-input-batch={batch.id}>
                      <Rows
                        rows={batch.rows}
                        x={laneX(p, run.config.partitions)}
                        y={inputTop + 20 + offset}
                        onSelect={onSelect}
                      />
                    </g>
                  ))}
                </g>
              );
            })}
          </g>
          {table("final", run.final, finalTop, finalBottom)}
          <g data-pipeline-stage="repartition">
            <rect
              x="24"
              y={exchangeTop}
              width={WIDTH - 48}
              height={exchangeBottom - exchangeTop}
              rx="12"
              data-surface="operator"
              fill={COLORS.operatorSurface}
              stroke={COLORS.operatorBorder}
            />
            <text x="42" y={exchangeTop + 23} className="operator-title">
              RepartitionExec
            </text>
            <text
              x={WIDTH - 42}
              y={exchangeTop + 23}
              textAnchor="end"
              className="repartition-mode-badge"
            >
              Hash{preserveOrder ? " · preserve order" : ""} · 3 outputs
            </text>
            <text
              x="42"
              y={exchangeTop + 43}
              fontSize="11"
              fill={COLORS.success}
              data-stage-streaming="true"
            >
              {preserveOrder
                ? "Pipeline streaming · merge the smallest available key"
                : "Pipeline streaming · arrival order may mix keys"}
            </text>
            {exchange.outputs.map((output, p) => (
              <g key={p} data-hash-partition={p} data-hash-buffer={p}>
                <rect
                  x={laneX(p, 3) - 94}
                  y={exchangeTop + 76}
                  width="188"
                  height={exchangeBottom - exchangeTop - 105}
                  rx="6"
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                />
                <text
                  x={laneX(p, 3)}
                  y={exchangeTop + 67}
                  textAnchor="middle"
                  fill={COLORS.muted}
                  fontSize="12"
                  fontWeight="600"
                >
                  P{p} · {[...PIPELINE_PARTITION_KEYS[p]].join(" / ")}
                </text>
                {preserveOrder &&
                  Array.from({ length: run.config.partitions }, (_, input) => {
                    const queue = output.mergeInputs[input] ?? [];
                    const waiting = !queue.length && !exchangeEnded.has(input);
                    return (
                      <g
                        key={input}
                        data-merge-input={input}
                        data-merge-output={p}
                        data-merge-waiting={waiting}
                      >
                        <text
                          x={mergeInputX(p, input)}
                          y={exchangeTop + 91}
                          textAnchor="middle"
                          fill={COLORS.muted}
                          fontSize="9"
                        >
                          I{input} · {queue.length} queued
                        </text>
                        {queue.length ? (
                          <Rows
                            rows={[stateRows.get(queue[0].id)!]}
                            kind="batch-fragment"
                            x={mergeInputX(p, input)}
                            y={exchangeTop + 98}
                            compact
                            width={52}
                            onSelect={() =>
                              onSelect(queue.map((r) => stateRows.get(r.id)!))
                            }
                          />
                        ) : (
                          <text
                            x={mergeInputX(p, input)}
                            y={exchangeTop + 110}
                            textAnchor="middle"
                            fill={COLORS.muted}
                            fontSize="10"
                          >
                            {waiting ? "Waiting…" : "Ended"}
                          </text>
                        )}
                      </g>
                    );
                  })}
                <text
                  x={laneX(p, 3)}
                  y={exchangeTop + (preserveOrder ? 135 : 97)}
                  textAnchor="middle"
                  fill={COLORS.muted}
                  fontSize="10"
                >
                  {preserveOrder ? "Sorted batch" : "Batch assembly"} ·{" "}
                  {output.buffered.length} / {run.config.rowsPerBatch}
                </text>
                {output.buffered.length ? (
                  <Rows
                    rows={output.buffered.map((row) => stateRows.get(row.id)!)}
                    kind="batch-fragment"
                    x={laneX(p, 3)}
                    y={preserveOrder ? assemblyTop : assemblyTop + 35}
                    compact
                    onSelect={onSelect}
                  />
                ) : (
                  <text
                    x={laneX(p, 3)}
                    y={assemblyTop + 58}
                    textAnchor="middle"
                    className="repartition-assembly-label"
                  >
                    {output.done ? "Complete" : "Waiting for states"}
                  </text>
                )}
                {preserveOrder && !output.done && (
                  <text
                    x={laneX(p, 3)}
                    y={exchangeBottom - 16}
                    textAnchor="middle"
                    fontSize="10"
                    fill={COLORS.warning}
                  >
                    {output.waitingFor.length
                      ? `Need next key: ${output.waitingFor.map((i) => `I${i}`).join(", ")}`
                      : "Merge ready"}
                  </text>
                )}
              </g>
            ))}
            {routes.map((event) => {
              const batch = run.partialLinks.find(
                (link) => link.id === event.batchId,
              )!;
              const progress = Math.max(
                0,
                Math.min(
                  1,
                  (time - event.at - event.input! * INPUT_ROUTE_STAGGER) /
                    (PIPELINE_ROUTING_TIME -
                      (run.config.partitions - 1) * INPUT_ROUTE_STAGGER),
                ),
              );
              const buffered =
                run.repartition.events
                  .filter(
                    (e) =>
                      e.sequence < event.sequence &&
                      e.kind === "buffer" &&
                      e.output === event.output,
                  )
                  .at(-1)?.rows?.length ?? 0;
              return (
                <g
                  key={event.sequence}
                  data-pipeline-route={event.batchId}
                  data-route-input={event.input}
                  data-route-output={event.output}
                >
                  {repartitionRouteRows(
                    event.rows!,
                    batch.rows,
                    progress,
                    {
                      x: laneX(event.input!, run.config.partitions),
                      bottom: exchangeBottom,
                      step: ROW_STEP,
                    },
                    {
                      x: preserveOrder
                        ? mergeInputX(event.output!, event.input!)
                        : laneX(event.output!, 3),
                      top: preserveOrder
                        ? exchangeTop + 98
                        : assemblyTop + 35 + buffered * ROW_STEP,
                      step: ROW_STEP,
                    },
                  ).map(({ row, x, y }) => (
                    <Rows
                      key={row.id}
                      rows={[stateRows.get(row.id)!]}
                      kind="row"
                      x={x}
                      y={y}
                      compact
                      width={preserveOrder ? 52 : undefined}
                      onSelect={onSelect}
                    />
                  ))}
                </g>
              );
            })}
          </g>
          {table("partial", run.partial, partialTop, inputTop)}
          {run.partial.inputs.map((_, p) => (
            <text
              key={p}
              x={laneX(p, run.config.partitions)}
              y={inputBottom + 16}
              textAnchor="middle"
              className="partition-label"
            >
              Input P{p} · A–I overlap
            </text>
          ))}
          <text x="24" y={inputBottom + 38} className="diagram-label">
            {sorted ? "SORTED" : "UNORDERED"} RAW ROWS · {run.config.partitions}{" "}
            INPUT PARTITIONS
          </text>
        </svg>
      </div>
      <div className="run-stats">
        <div>
          <strong data-testid="pipeline-rows-in">
            {partial.consumed}
            <small>/{run.totalRows}</small>
          </strong>
          <span>raw rows in</span>
        </div>
        <div>
          <strong data-testid="pipeline-states-out">
            {partial.outputs.flat().length}
          </strong>
          <span>partial states</span>
        </div>
        <div>
          <strong data-testid="pipeline-final-in">{final.consumed}</strong>
          <span>states merged</span>
        </div>
        <div>
          <strong data-testid="pipeline-results-out">
            {final.outputs.flat().length}
          </strong>
          <span>results out</span>
        </div>
      </div>
      <div className="aggregate-results" data-testid="pipeline-results">
        <span>Emitted results</span>
        <p>
          {final.outputs.flat().map(aggregateRowLabel).join(" / ") ||
            (preserveOrder
              ? "Waiting for the first complete group…"
              : "Waiting for all contributions to each final partition…")}
        </p>
      </div>
    </article>
  );
};
