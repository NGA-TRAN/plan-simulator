import { useId, type ReactNode } from "react";
import type { StationExchange } from "../../core/fullPlans/joinExchange.ts";
import type { PlanBatch } from "../../core/planStream.ts";
import { transfer } from "../../core/fullPlans/peakPlayback.ts";
import { transferPositions } from "../../presentation/batchFlow.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../presentation/colors.ts";
import { DataBatch, RowBatch } from "../common/DataBatch.tsx";
import { StationRows } from "../common/StationFlow.tsx";
import { repartitionRouteRows } from "../lessons/repartition/repartitionPresentation.ts";

const x = (p: number, count: number) => 10 + ((p + 0.5) * 880) / count;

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
  open: (title: string, content: ReactNode) => void;
}) => {
  const { inputs, outputs, key, work } = exchange;
  const clip = useId().replace(/:/g, "");
  const columns = key === "id" ? ["id", "name"] : ["station_id", "trips"];
  const inspect = (batch: PlanBatch) =>
    open(
      `RecordBatch ${batch.id}`,
      <StationRows
        title={`${batch.rows.length} rows`}
        columns={columns}
        rows={batch.rows}
      />,
    );
  const streams = (parts: PlanBatch[], input: boolean) =>
    parts.map((batch, p) => {
      const color = PARTITION_COLORS[p];
      const count =
        time >= (input ? batch.at + transfer : batch.at)
          ? batch.rows.length
          : 0;
      return (
        <g key={p} transform={`translate(${x(p, parts.length)},0)`}>
          <text y={input ? 292 : 61} fill={dataInk(color)} fontWeight="650">
            {input ? "Input" : "Output"} P{p} · {count}{" "}
            {input ? "read" : "returned"}
          </text>
          <g clipPath={`url(#${clip})`}>
            {transferPositions(
              [batch],
              time,
              transfer,
              input ? 416 : 0,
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
          viewBox="0 -110 900 535"
          style={{ minWidth: 765, maxWidth: 900 }}
          textAnchor="middle"
          role="group"
          aria-label={`RepartitionExec by ${key}`}
        >
          <clipPath id={clip}>
            <rect x={-80} y={310} width={160} height={106} />
            <rect x={-80} y={-106} width={160} height={106} />
          </clipPath>
          <rect
            x={8}
            y={0}
            width={884}
            height={310}
            rx={12}
            data-surface="operator"
            fill={COLORS.operatorSurface}
            stroke={COLORS.operatorBorder}
          />
          <text x={450} y={28} fontSize={16} fontWeight="650">
            RepartitionExec · Hash({key})
          </text>
          {streams(inputs, true)}
          {streams(outputs, false)}
          {work.map(({ input, batch, routes }) => {
            const progress = Math.min(
              1,
              Math.max(0, (time - batch.start) / (batch.at - batch.start)),
            );
            const active = time >= batch.start && time < batch.at;
            const samples = routes.map((e) => e.rows![0]);
            const source = {
              x: x(input, inputs.length),
              bottom: 270,
              step: 20,
            };
            return routes.map((route, i) => {
              const output = route.output!;
              const color = PARTITION_COLORS[input];
              const target = {
                x: x(output, outputs.length),
                top: 78 + input * 20,
                step: 20,
              };
              const row = samples[i];
              const [point] = repartitionRouteRows(
                [row],
                samples,
                reduced ? 1 : progress,
                source,
                target,
              );
              return (
                <g key={`${input}-${output}`} data-route={`${input}-${output}`}>
                  <path
                    d={`M${source.x} ${source.bottom - (samples.length - i) * 20} L${target.x} ${target.top}`}
                    stroke={active ? color : COLORS.edge}
                    opacity={active ? 0.7 : 0.25}
                    strokeDasharray={active ? undefined : "4 4"}
                  />
                  {active && (
                    <RowBatch
                      kind="row"
                      className="repartition-batch"
                      x={point.x}
                      y={point.y}
                      rowStep={20}
                      width={46}
                      label={`Inspect P${input} → P${output}`}
                      rows={[
                        {
                          id: row.id,
                          key: row.key,
                          text: row.key,
                          color,
                          textColor: COLORS.onData,
                        },
                      ]}
                      onInspect={() => inspect(inputs[input])}
                    />
                  )}
                </g>
              );
            });
          })}
        </svg>
      </div>
      <p className="fp-note">
        One station ID per route during routing · illustrative hash
        destinations. Both exchanges use the same station assignment.
      </p>
    </>
  );
};
