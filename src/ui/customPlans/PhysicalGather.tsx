import { transfer } from "../../core/physical/types.ts";
import {
  COLORS,
  dataInk,
  PARTITION_COLORS,
} from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import {
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { rows } from "./presentation.ts";

const bottom = 296;

export const PhysicalGather = (props: PhysicalScene) => {
  const { stage, time, open, reduced } = props;
  const { op, schema } = stage.node;
  if (op.operator !== "CoalescePartitionsExec") return null;
  const child = stage.children[0];
  const width = Math.max(460, child.batches.length * 226);
  const center = width / 2;
  const laneX = (p: number) => ((p + 0.5) * width) / child.batches.length;
  const done = time >= stage.endAt[0];
  const sent = stage.batches[0].filter((b) => b.at <= time);
  const total = sent.reduce((n, b) => n + b.rows.length, 0);
  const committed = stage.updates.filter((u) => u.at <= time);
  const last = committed.at(-1);
  const active = stage.updates[committed.length];
  const moving = active?.start <= time ? active.input : undefined;
  const fraction =
    !moving || reduced
      ? 0.5
      : progressWithin(time, active.start, active.at - active.start);
  const stopped =
    done || (op.fetch !== undefined && total >= op.fetch && !active);
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        viewBox={`0 -120 ${width} ${bottom + 236}`}
        textAnchor="middle"
        role="group"
        aria-label="CoalescePartitionsExec flow"
      >
        <text x={center} y={-98} fontWeight={600}>
          P0 · {rows(total)} returned{done ? " · Done" : ""}
        </text>
        <PhysicalTransfer {...props} x={center} y={-90} p={0} />
        <rect
          x={8}
          width={width - 16}
          height={bottom}
          rx={12}
          data-surface="operator"
          data-testid="flow-operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
        />
        <text x={center} y={24} fontWeight={650}>
          CoalescePartitionsExec
          {op.fetch !== undefined && ` · Fetch ${op.fetch}`}
        </text>
        <text x={center} y={46} fontSize={13} fill={COLORS.muted}>
          One stream · One batch at a time · No sorting
        </text>
        {last?.input ? (
          <DataBatch
            x={center}
            y={58}
            width={294}
            height={36}
            color={PARTITION_COLORS[last.input.partition]}
            label={`Inspect last input ${last.input.id}`}
            onInspect={() =>
              showRows(open, last.input!.id, schema, last.input!.rows)
            }
          >
            <text x={147} y={23} fontSize={13}>
              P{last.input.partition} ·{" "}
              {rows(last.input.rows.length - (last.excluded ?? 0))} forwarded
              {!!last.excluded && ` · ${last.excluded} excluded`}
            </text>
          </DataBatch>
        ) : (
          <text x={center} y={80} fill={COLORS.muted}>
            {done ? "No input" : "Waiting for first batch"}
          </text>
        )}
        {child.batches.map((lane, p) => {
          const x = laneX(p);
          const color = PARTITION_COLORS[p];
          const selected = moving?.partition === p;
          const consumed = committed.filter((u) => u.input?.partition === p);
          const forwarded = committed
            .slice(0, sent.length)
            .filter((u) => u.input?.partition === p).length;
          // Child returns can arrive concurrently. Do not count an unconsumed
          // head as forwarded, even when the parent has already stopped.
          const arrived = lane.filter((b) => b.at + transfer <= time);
          const waiting = arrived.slice(consumed.length + Number(selected));
          const head = waiting[0];
          return (
            <g key={p} data-input-partition={p}>
              <path
                d={`M${x} 225 L${center} 98`}
                stroke={color}
                strokeWidth={selected ? 3 : 1.5}
                opacity={selected ? 1 : 0.5}
              />
              {head ? (
                <DataBatch
                  x={x}
                  y={225}
                  width={186}
                  height={34}
                  color={color}
                  label={`Inspect ${head.id} · ${stopped ? "not consumed" : "ready"}`}
                  onInspect={() => showRows(open, head.id, schema, head.rows)}
                >
                  <text x={93} y={22} fontSize={12}>
                    {stopped ? "Not consumed" : "Ready"} ·{" "}
                    {rows(head.rows.length)}
                    {waiting.length > 1 && ` +${waiting.length - 1}`}
                  </text>
                </DataBatch>
              ) : (
                <text x={x} y={247} fill={COLORS.muted} fontSize={13}>
                  {selected
                    ? "In progress"
                    : stopped || child.endAt[p] + transfer <= time
                      ? "Done"
                      : "Waiting"}
                </text>
              )}
              <text x={x} y={281} fontWeight={600} fill={dataInk(color)}>
                P{p} · {forwarded} forwarded
              </text>
              <PhysicalTransfer
                {...props}
                stage={child}
                p={p}
                x={x}
                y={bottom}
              />
              <text x={x} y={bottom + 108} fontSize={12}>
                P{p} · From {child.node.op.operator}
              </text>
            </g>
          );
        })}
        {moving && (
          <DataBatch
            x={center + (laneX(moving.partition) - center) * (1 - fraction)}
            y={190 - 92 * fraction}
            width={166}
            height={34}
            color={PARTITION_COLORS[moving.partition]}
            data-gather-input={moving.id}
            label={`Inspect moving input ${moving.id}`}
            onInspect={() => showRows(open, moving.id, schema, moving.rows)}
          >
            <text x={83} y={22} fontSize={13} fontWeight={600}>
              P{moving.partition} · {rows(moving.rows.length)}
            </text>
          </DataBatch>
        )}
      </svg>
    </div>
  );
};
