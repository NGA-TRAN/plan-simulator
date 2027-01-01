import type { PlanRow } from "../../core/planStream.ts";
import type { Field, UnaryRun } from "../../core/unaryPlan.ts";
import { COLORS, PARTITION_COLORS } from "../../presentation/colors.ts";
import { flightPositions } from "../../presentation/batchFlow.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import type { OpenInspector } from "../fullPlans/usePlanInspector.tsx";
import { rows, short, type Frame } from "./presentation.ts";

export const RowTable = ({
  schema,
  data,
}: {
  schema: Field[];
  data: readonly PlanRow[];
}) => {
  return (
    <table>
      <thead>
        <tr>
          <th>Source row</th>
          {schema.map((f) => (
            <th key={f.name}>{f.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.map((row) => (
          <tr key={row.id}>
            <td>{row.id}</td>
            {schema.map((f) => (
              <td key={f.name}>{row.cells[f.name] ?? <em>NULL</em>}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export function inspectRows(
  open: OpenInspector,
  title: string,
  schema: Field[],
  data: readonly PlanRow[],
) {
  open(
    title,
    <>
      <p>
        {rows(data.length)} · Source row = partition : batch : row (zero-based)
      </p>
      <RowTable schema={schema} data={data} />
    </>,
  );
}

export type SceneProps = {
  run: UnaryRun;
  frame: Frame;
  open: OpenInspector;
  reduced: boolean;
};
export const edgeHeight = 90;

/** One shared view of the connection in overview and at either endpoint.
 * Place simultaneous returns in producer order, never on top of each other. */
export const Transfers = ({
  run,
  frame,
  open,
  reduced,
  from,
  p,
  x,
  y,
}: SceneProps & { from: number; p: number; x: number; y: number }) => {
  const stage = run.stages[from];
  const live = frame.flights.filter(
    (f) => f.from === from && f.partition === p,
  );
  const positions = flightPositions(live, frame.time, edgeHeight, reduced);
  return (
    <g transform={`translate(${x} ${y})`} textAnchor="middle">
      <path
        d={`M0 ${edgeHeight}V5 M-4 10L0 5L4 10`}
        stroke={COLORS.edge}
        fill="none"
        strokeWidth="1.5"
      />
      <svg x={-90} y={0} width={180} height={edgeHeight} overflow="hidden">
        {positions.map(({ flight: { batch }, height, y, opacity }) => {
          const label = `${stage.operator} · ${batch.id} · ${rows(batch.rows.length)}`;
          const first = batch.rows[0];
          return (
            <DataBatch
              key={batch.id}
              x={90}
              y={y}
              opacity={opacity}
              height={height}
              width={166}
              color={PARTITION_COLORS[p]}
              className="fp-batch"
              label={`Inspect ${label}`}
              title={label}
              data-transfer={String(from)}
              data-batch-id={batch.id}
              onInspect={() =>
                inspectRows(open, label, stage.schema, batch.rows)
              }
            >
              <text
                x={83}
                y={height < 32 ? height / 2 + 4 : 14}
                fontWeight={600}
                fontSize="11"
              >
                {batch.id} · {rows(batch.rows.length)}
              </text>
              {height >= 32 && first && (
                <text x={83} y={28} fontSize="11" fill={COLORS.muted}>
                  {short(
                    stage.schema
                      .map((f) => first.cells[f.name] ?? "NULL")
                      .join(" · "),
                    19,
                  )}
                  {batch.rows.length > 1 ? " …" : ""}
                </text>
              )}
            </DataBatch>
          );
        })}
      </svg>
    </g>
  );
};
