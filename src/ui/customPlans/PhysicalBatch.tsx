import { useState } from "react";
import {
  transfer,
  type Stage,
  type Field,
  type Row,
} from "../../core/physical/types.ts";
import { COLORS, PARTITION_COLORS } from "../../presentation/colors.ts";
import { flightPositions } from "../../presentation/batchFlow.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import type { OpenInspector } from "../fullPlans/usePlanInspector.tsx";
import { rows, short } from "./presentation.ts";

export type PhysicalScene = {
  stage: Stage;
  time: number;
  reduced: boolean;
  open: OpenInspector;
  batchSize: number;
};
export const PhysicalTable = ({
  schema,
  data,
  annotation,
}: {
  schema: Field[];
  data: readonly Row[];
  /** Inspector-only row reference, never a physical output slot. */
  annotation?: { title: string; value: (row: Row, index: number) => string };
}) => {
  const [page, setPage] = useState(0);
  const start = page * 100;
  if (!schema.length)
    return (
      <p>
        {rows(data.length)} · No columns projected. The batch still carries its
        row count.
      </p>
    );
  return (
    <>
      <p>
        {rows(data.length)}{" "}
        {data.length > 100 && (
          <>
            · {start + 1}–{Math.min(data.length, start + 100)}{" "}
            <button
              className="button secondary"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>{" "}
            <button
              className="button secondary"
              disabled={start + 100 >= data.length}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </>
        )}
      </p>
      <table>
        <thead>
          <tr>
            {annotation && <th>{annotation.title}</th>}
            {schema.map((f, i) => (
              <th key={i}>
                {f.name}@{i} <small>{f.type}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.slice(start, start + 100).map((r, index) => (
            <tr key={index}>
              {annotation && <td>{annotation.value(r, start + index)}</td>}
              {r.cells.map((v, i) => (
                <td key={i}>{v === null ? <em>NULL</em> : String(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
};
export function showRows(
  open: OpenInspector,
  title: string,
  schema: Field[],
  data: readonly Row[],
) {
  open(title, <PhysicalTable schema={schema} data={data} />);
}

export const PhysicalTransfer = ({
  stage,
  time,
  open,
  reduced,
  p,
  x,
  y,
  height = 90,
}: Omit<PhysicalScene, "batchSize"> & {
  p: number;
  x: number;
  y: number;
  height?: number;
}) => {
  const live = stage.batches[p]
    .filter((b) => b.at <= time && time < b.at + transfer)
    .map((batch) => ({ batch, until: batch.at + transfer }));
  return (
    <g transform={`translate(${x} ${y})`} textAnchor="middle">
      <path
        d={`M0 ${height}V5 M-4 10L0 5L4 10`}
        stroke={COLORS.edge}
        fill="none"
        strokeWidth="1.5"
      />
      <svg x={-85} width={170} height={height} overflow="hidden">
        {flightPositions(live, time, height, reduced).map(
          ({ flight: { batch }, height: h, y, opacity }) => {
            const label = `${stage.node.op.operator} · ${batch.id} · ${rows(batch.rows.length)}`;
            const first = batch.rows[0];
            return (
              <DataBatch
                key={batch.id}
                x={85}
                y={y}
                opacity={opacity}
                height={h}
                width={166}
                color={PARTITION_COLORS[p]}
                className="fp-batch"
                label={`Inspect ${label}`}
                title={label}
                data-transfer={stage.node.id}
                data-batch-id={batch.id}
                onInspect={() =>
                  showRows(open, label, stage.node.schema, batch.rows)
                }
              >
                <text x={83} y={14} fontWeight={600} fontSize="11">
                  {batch.id} · {rows(batch.rows.length)}
                </text>
                {first && (
                  <text x={83} y={28} fontSize="11" fill={COLORS.muted}>
                    {first.cells.length
                      ? short(
                          first.cells.map((v) => v ?? "NULL").join(" · "),
                          19,
                        )
                      : "No columns"}
                    {first.cells.length > 0 && batch.rows.length > 1
                      ? " …"
                      : ""}
                  </text>
                )}
              </DataBatch>
            );
          },
        )}
      </svg>
    </g>
  );
};
