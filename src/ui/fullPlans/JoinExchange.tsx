import { useId } from "react";
import type { StationExchange } from "../../core/fullPlans/joinExchange.ts";
import type { PlanBatch } from "../../core/planStream.ts";
import { repartitionSnapshot } from "../../core/repartition.ts";
import { transfer } from "../../core/fullPlans/peakPlayback.ts";
import { transferPositions } from "../../presentation/batchFlow.ts";
import { PARTITION_COLORS, dataInk } from "../../presentation/colors.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { StationRows } from "../common/StationFlow.tsx";
import { RepartitionOperator } from "../lessons/repartition/RepartitionDiagram.tsx";
import { exchangeBottom, PeakAssembly, PeakRoutes } from "./PeakExchange.tsx";
import type { OpenInspector } from "./usePlanInspector.tsx";

const x = (p: number, count: number) => 10 + ((p + 0.5) * 880) / count;

export function inspectExchangeBatch(
  open: OpenInspector,
  key: StationExchange["key"],
  batch: PlanBatch,
) {
  open(
    `RecordBatch ${batch.id}`,
    <StationRows
      title={`${batch.rows.length} rows`}
      columns={key === "id" ? ["id", "name"] : ["station_id", "trips"]}
      rows={batch.rows}
    />,
  );
}

/** One input batch per stream in these two exchanges. Only the connected
 * transfers move outside the box; the paths inside are example keys. */
export const JoinExchange = ({
  exchange,
  time,
  reduced,
  open,
}: {
  exchange: StationExchange;
  time: number;
  reduced: boolean;
  open: OpenInspector;
}) => {
  const { inputs, outputs, key, work } = exchange;
  const snapshot = repartitionSnapshot(exchange.run, time);
  const active = work.filter(
    ({ batch }) => batch.start <= time && time < batch.at,
  );
  const clip = useId().replace(/:/g, "");
  const inspect = (batch: PlanBatch) => inspectExchangeBatch(open, key, batch);
  const streams = (parts: PlanBatch[], input: boolean) =>
    parts.map((batch, p) => {
      const color = PARTITION_COLORS[p];
      const count =
        time >= (input ? batch.at + transfer : batch.at)
          ? batch.rows.length
          : 0;
      return (
        <g key={p} transform={`translate(${x(p, parts.length)},0)`}>
          <text
            y={input ? exchangeBottom - 18 : -120}
            fill={dataInk(color)}
            fontWeight="650"
          >
            {input ? "Input" : "Output"} P{p} · {count}{" "}
            {input ? "read" : "returned"}
          </text>
          <g clipPath={`url(#${clip})`}>
            {transferPositions(
              [batch],
              time,
              transfer,
              input ? exchangeBottom + 106 : 0,
              106,
              () => 45,
              reduced,
            ).map(({ y }) => (
              <DataBatch
                key={batch.id}
                x={0}
                y={y}
                width={152}
                height={45}
                color={color}
                className="fp-batch"
                data-stage={input ? "transfer" : "output"}
                data-batch-id={batch.id}
                label={`Inspect ${batch.id}`}
                onInspect={() => inspect(batch)}
              >
                <text x={76} y={17}>
                  {batch.rows.length} rows
                </text>
                <text x={76} y={34} fontSize={11}>
                  {key} = {batch.rows[0].cells[key]}…
                </text>
              </DataBatch>
            ))}
          </g>
        </g>
      );
    });
  return (
    <>
      <div className="operator-flow-scroll">
        <svg
          className="fp-streams"
          viewBox={`0 -146 900 ${exchangeBottom + 266}`}
          style={{ minWidth: 765, maxWidth: 900 }}
          textAnchor="middle"
          role="group"
          aria-label={`RepartitionExec by ${key}`}
        >
          <clipPath id={clip}>
            <rect x={-80} y={exchangeBottom} width={160} height={106} />
            <rect x={-80} y={-106} width={160} height={106} />
          </clipPath>
          <RepartitionOperator
            x={8}
            top={0}
            width={884}
            bottom={exchangeBottom}
            mode={`HASH · ${key}`}
          />
          {streams(inputs, true)}
          {streams(outputs, false)}
          {snapshot.outputs.map((state, p) => (
            <g key={p} transform={`translate(${x(p, outputs.length)},0)`}>
              <PeakAssembly
                partition={p}
                held={state.buffered.length}
                target={exchange.batchSize}
                done={state.done}
                routing={active.some(({ routes }) =>
                  routes.some((r) => r.output === p),
                )}
                sent={
                  state.done && time < outputs[p].at + transfer
                    ? state.rows.length
                    : undefined
                }
              />
            </g>
          ))}
          {active.map(({ input, batch, routes }) => (
            <PeakRoutes
              key={input}
              from={input}
              sourceX={x(input, inputs.length)}
              targetX={(to) => x(to, outputs.length)}
              routes={routes.map((route) => ({
                to: route.output!,
                sample: route.rows![0],
                count: route.rows!.length,
              }))}
              progress={
                reduced ? 1 : (time - batch.start) / (batch.at - batch.start)
              }
              inspect={() => inspect(inputs[input])}
            />
          ))}
        </svg>
      </div>
      <p className="fp-note">
        One station ID per route during routing · illustrative hash
        destinations. Both exchanges use the same station assignment.
      </p>
    </>
  );
};
