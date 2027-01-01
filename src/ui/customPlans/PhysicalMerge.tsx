import { useMemo } from "react";
import { transfer, type Batch, type Row } from "../../core/physical/types.ts";
import { COLORS, dataInk, DATA_COLORS } from "../../presentation/colors.ts";
import { MOTION, progressWithin } from "../../presentation/motion.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { InspectMark } from "../common/Inspection.tsx";
import { inspectAction } from "../common/inspectAction.ts";
import {
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { rows, short } from "./presentation.ts";

// Positions span batches. Empty batches advance neither position nor head.
function cursor(batches: Batch[], picked: number, time: number) {
  let arrived = 0;
  let head: { batch: Batch; offset: number } | undefined;
  for (const batch of batches) {
    if (batch.at + transfer > time) break;
    if (!head && arrived + batch.rows.length > picked)
      head = { batch, offset: picked - arrived };
    arrived += batch.rows.length;
  }
  return { head, arrived };
}

const pitch = 224,
  work = 182,
  bottom = 320;

export const PhysicalMerge = (props: PhysicalScene) => {
  const { stage, time, open, reduced, batchSize } = props;
  const { op, schema } = stage.node;
  const picks = useMemo(
    () =>
      stage.updates.flatMap(({ at, mergePositions }) =>
        mergePositions ? [{ at, positions: mergePositions }] : [],
      ),
    [stage],
  );
  if (op.operator !== "SortPreservingMergeExec") return null;
  const child = stage.children[0];
  const width = pitch * child.batches.length + 16;
  const center = width / 2;
  const keys = op.keys.map(
    ({ slot, descending, nullsFirst }) =>
      `${schema[slot].name}@${slot} ${descending ? "DESC" : "ASC"} NULLS ${nullsFirst ? "FIRST" : "LAST"}`,
  );
  const order = keys.join(", ");
  const key = (row: Row) =>
    op.keys.map(({ slot }) => row.cells[slot] ?? "NULL").join(" · ");

  // Seek the last committed run, never the one currently being computed.
  let lo = 0,
    hi = picks.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (picks[mid].at <= time) lo = mid + 1;
    else hi = mid;
  }
  const latest = picks[lo - 1];
  const previous = picks[lo - 2];
  const lanes = child.batches.map((batches, p) => {
    const picked = latest?.positions[p] ?? 0;
    const delta = picked - (previous?.positions[p] ?? 0);
    const { head, arrived } = cursor(batches, picked, time);
    return {
      picked,
      delta,
      head,
      arrived,
      ended: !head && time >= child.endAt[p] + transfer,
    };
  });
  const sent = stage.batches[0].filter((b) => b.at <= time);
  const last = sent.at(-1);
  const returned = sent.reduce((n, b) => n + b.rows.length, 0);
  const held = lanes.reduce((n, lane) => n + lane.picked, 0) - returned;
  const done = time >= stage.endAt[0];
  const capped = op.fetch !== undefined && returned === op.fetch;
  const ready = held > 0 && (held >= batchSize || lanes.every((l) => l.ended));
  const progress =
    latest && !reduced ? progressWithin(time, latest.at, MOTION.merge.pick) : 1;
  const builder = `${ready ? "Ready" : "Building"} · ${held} / ${batchSize}`;
  // Positions establish how many rows are committed. Preserve the model's
  // order within a grouped pick (including ties), showing only that prefix.
  const pending = stage.batches[0][sent.length];
  const output = `P0 · ${rows(returned)} returned · ${sent.length} ${sent.length === 1 ? "batch" : "batches"}`;
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        viewBox={`0 -120 ${width} ${bottom + 236}`}
        textAnchor="middle"
        role="group"
        aria-label={`${op.operator} flow`}
      >
        <g data-output-partition={0} data-returned={returned}>
          <g
            {...(sent.length > 0 &&
              inspectAction(() =>
                showRows(
                  open,
                  output,
                  schema,
                  sent.flatMap((b) => b.rows),
                ),
              ))}
            aria-label={sent.length ? "Inspect merged output P0" : undefined}
          >
            <title>{output}</title>
            <text
              x={center}
              y={-99}
              fill={dataInk(DATA_COLORS[0])}
              fontWeight={600}
            >
              {output}
              {done ? " · Done" : ""}
            </text>
            {!!sent.length && <InspectMark x={center + 174} y={-104} />}
          </g>
          <PhysicalTransfer {...props} x={center} p={0} y={-90} />
        </g>
        <rect
          x={8}
          width={width - 16}
          height={bottom}
          rx={12}
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
        />
        <text x={center} y={23} fontWeight={650}>
          {op.operator}
        </text>
        <g
          {...inspectAction(() =>
            open(
              "Merge keys",
              <ol>
                {keys.map((label, i) => (
                  <li key={i}>
                    {label} · {schema[op.keys[i].slot].type}
                  </li>
                ))}
              </ol>,
            ),
          )}
          aria-label="Inspect merge keys"
        >
          <title>{order}</title>
          <rect
            x={center - 202}
            y={31}
            width={404}
            height={24}
            rx={5}
            fill={COLORS.lane}
          />
          <text x={center - 6} y={47} fontSize={12}>
            {short(order, 50)}
          </text>
          <InspectMark x={center + 189} y={43} />
        </g>
        <g data-output-buffer={held} data-testid="merge-builder">
          {held > 0 && pending ? (
            <DataBatch
              x={center}
              y={66}
              width={288}
              height={54}
              kind={ready ? "record-batch" : "batch-fragment"}
              className="fp-batch"
              emphasis={ready ? COLORS.success : undefined}
              title={`${builder} · not returned`}
              label="Inspect merge builder"
              onInspect={() =>
                showRows(open, builder, schema, pending.rows.slice(0, held))
              }
            >
              <text x={144} y={21} fontWeight={650}>
                {builder}
              </text>
              <text x={144} y={41} fontSize={12}>
                First key · {short(key(pending.rows[0]), 26)}
              </text>
            </DataBatch>
          ) : (
            <>
              <rect
                x={center - 144}
                y={66}
                width={288}
                height={54}
                rx={6}
                data-surface="activity"
                fill={COLORS.activitySurface}
                stroke={COLORS.border}
              />
              <text x={center} y={88} fontWeight={600}>
                {capped ? "Fetch reached" : done ? "Output ended" : builder}
              </text>
              <text x={center} y={107} fill={COLORS.muted} fontSize={12}>
                {last
                  ? `Last return · ${last.id} · ${rows(last.rows.length)}`
                  : "No batch returned yet"}
              </text>
            </>
          )}
        </g>
        {lanes.map(({ head, arrived, picked, delta, ended }, p) => {
          const x = 8 + (p + 0.5) * pitch;
          const color = DATA_COLORS[p];
          const active = delta > 0 && !done;
          const waiting = !head && !ended && !capped;
          return (
            <g
              key={p}
              data-input-partition={p}
              data-merge-position={picked}
              data-picked={active || undefined}
            >
              <path
                d={`M${x} ${work}L${center} 120`}
                stroke={active ? color : COLORS.edge}
                strokeWidth={active ? 2.5 : 1}
                strokeDasharray={head ? undefined : "4 4"}
              />
              {active && held > 0 && progress < 1 && (
                <circle
                  cx={x + (center - x) * progress}
                  cy={work + (120 - work) * progress}
                  r={5}
                  fill={color}
                />
              )}
              <g transform={`translate(${x} ${work})`}>
                <rect
                  x={-105}
                  width={210}
                  height={126}
                  rx={8}
                  data-surface={waiting ? "waiting" : "activity"}
                  fill={
                    waiting ? COLORS.warningSurface : COLORS.activitySurface
                  }
                  stroke={active ? color : COLORS.border}
                />
                <text
                  y={21}
                  fontWeight={600}
                  data-testid="merge-lane"
                  fill={dataInk(color)}
                >
                  P{p} · {picked} picked · {arrived - picked}{" "}
                  {capped ? "unused" : "held"}
                </text>
                {head && !capped ? (
                  <DataBatch
                    x={0}
                    y={32}
                    width={188}
                    height={63}
                    color={color}
                    className="fp-batch"
                    title={`${head.batch.id} · Head ${key(head.batch.rows[head.offset])}`}
                    label={`Inspect P${p} head and remaining batch`}
                    onInspect={() =>
                      showRows(
                        open,
                        `P${p} · ${head.batch.id} from row ${head.offset + 1}`,
                        child.node.schema,
                        head.batch.rows.slice(head.offset),
                      )
                    }
                  >
                    <text x={94} y={17} fontSize={11} fill={COLORS.muted}>
                      {head.batch.id} · Key
                    </text>
                    {head.batch.rows
                      .slice(head.offset, head.offset + 2)
                      .map((row, i) => (
                        <text
                          key={i}
                          x={94}
                          y={36 + i * 19}
                          data-head={!i || undefined}
                          data-row-id={row.id}
                          fontSize={12}
                          fontWeight={i ? 400 : 650}
                          fill={i ? COLORS.muted : dataInk(color)}
                        >
                          {i ? "Next" : "Head"} · {short(key(row), 19)}
                        </text>
                      ))}
                  </DataBatch>
                ) : (
                  <text y={67} fill={waiting ? COLORS.warning : COLORS.muted}>
                    {capped
                      ? "No more rows needed"
                      : ended
                        ? "End of stream"
                        : "Waiting for head or end"}
                  </text>
                )}
                <text
                  y={114}
                  fill={active ? dataInk(color) : COLORS.muted}
                  fontSize={12}
                >
                  {active
                    ? `Last round · ${rows(delta)} picked`
                    : `${rows(arrived)} received`}
                </text>
              </g>
              <PhysicalTransfer
                {...props}
                stage={child}
                x={x}
                y={bottom}
                p={p}
              />
              <text x={x} y={bottom + 107} fontSize={12} fill={dataInk(color)}>
                P{p} · From {child.node.op.operator}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
