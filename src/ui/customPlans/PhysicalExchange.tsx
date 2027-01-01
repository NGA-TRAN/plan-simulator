import {
  transfer,
  type Exchange,
  type Row,
  type Stage,
} from "../../core/physical/types.ts";
import { COLORS, DATA_COLORS } from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import { RowBatch } from "../common/DataBatch.tsx";
import {
  RepartitionAssembly,
  RepartitionOperator,
  RepartitionRoute,
} from "../lessons/repartition/RepartitionDiagram.tsx";
import { showRows, type PhysicalScene } from "./PhysicalBatch.tsx";
import { rows, short } from "./presentation.ts";

type Props = PhysicalScene & {
  op: Exchange;
  center: (run: Stage, p: number) => number;
  bottom: number;
  span: number;
  keyNames: string;
};

export const PhysicalExchange = ({
  stage,
  op,
  batchSize,
  time,
  reduced,
  open,
  center,
  bottom,
  span,
  keyNames,
}: Props) => {
  const child = stage.children[0];
  const whole = op.mode === "RoundRobinBatch";
  const mode = whole ? "RoundRobinBatch" : `Hash · ${short(keyNames, 30)}`;
  const live = stage.updates.filter(
    (u) => u.routes && u.start <= time && time < u.at,
  );
  // Route commits belong to senders. Assembly snapshots belong to receivers,
  // including when several senders contribute to one receiver at the same time.
  const buffers = stage.batches.map((): Row[] => []);
  const received = stage.batches.map(() => 0);
  const routed = child.batches.map(() => 0);
  for (const update of stage.updates) {
    if (update.at > time) continue;
    if (update.buffered) buffers[update.partition] = update.buffered;
    for (const route of update.routes ?? []) {
      received[route.to] += route.rows.length;
      routed[update.partition] += route.rows.length;
    }
  }
  return (
    <RepartitionOperator
      x={8}
      top={0}
      width={span}
      bottom={bottom}
      mode={`${mode} · modeled routing`}
    >
      {stage.batches.map((batches, p) => {
        const x = center(stage, p);
        const held = buffers[p];
        const routing = live.some((u) => u.routes?.some((r) => r.to === p));
        const done = time >= stage.endAt[p];
        const returned = batches.filter((b) => b.at <= time);
        const sent = returned.at(-1);
        const sending = sent && time < sent.at + transfer;
        const ready =
          received[p] -
          held.length -
          returned.reduce((n, b) => n + b.rows.length, 0);
        const explanation = ready
          ? `${rows(ready)} ready · awaiting return`
          : sending
            ? `Sent ${rows(sent.rows.length)}`
            : done
              ? "All inputs ended"
              : routing
                ? "Receiving rows"
                : received[p]
                  ? "Waiting for more rows"
                  : "Waiting for first rows";
        return (
          <RepartitionAssembly
            key={p}
            x={x}
            top={82}
            width={196}
            output={p}
            held={held.length}
            target={batchSize}
            done={done}
            routing={routing}
            sent={sending ? "assembled" : undefined}
            heading={`Output P${p}${routing ? " · routing" : ""}`}
            explanation={explanation}
            title={`Output P${p} · ${explanation}`}
          >
            {held.length > 0 && (
              <RowBatch
                x={x}
                y={104}
                width={156}
                rowStep={17}
                rows={held.slice(0, 3).map((row) => ({
                  id: row.id,
                  text: short(
                    row.cells
                      .map((v) => (v === null ? "NULL" : String(v)))
                      .join(" · "),
                    25,
                  ),
                  color: DATA_COLORS[p],
                  textColor: COLORS.onData,
                }))}
                kind="batch-fragment"
                className="repartition-batch"
                label={`Inspect P${p} output buffer · ${rows(held.length)}`}
                title={`First ${Math.min(held.length, 3)} of ${rows(held.length)}`}
                onInspect={() =>
                  showRows(
                    open,
                    `P${p} · Output buffer`,
                    stage.node.schema,
                    held,
                  )
                }
              />
            )}
          </RepartitionAssembly>
        );
      })}
      {routed.map((count, p) => (
        <text key={p} x={center(child, p)} y={bottom - 16} fontWeight={600}>
          Input P{p} · {rows(count)} routed
        </text>
      ))}
      {live.map(({ partition: from, input, routes, start, at }) => {
        if (!input || !routes) return null;
        const pieces = routes.filter((r) => r.rows.length);
        const samples = pieces.map((r) => ({
          id: r.rows[0].id,
          batchId: input.id,
          key: whole
            ? rows(r.rows.length)
            : short(
                op.keys
                  .map((k) => String(r.rows[0].cells[k] ?? "NULL"))
                  .join(", "),
                12,
              ),
        }));
        const source = {
          x: center(child, from),
          bottom: bottom - 48,
          step: 22,
        };
        const progress = reduced ? 1 : progressWithin(time, start, at - start);
        return pieces.map(({ to, rows: piece }, i) => {
          const target = {
            x: center(stage, to),
            top: 192 + from * 22,
            step: 22,
          };
          const description = `Input P${from} → output P${to} · ${rows(piece.length)}`;
          return (
            <g
              key={`${input.id}-${to}`}
              data-route={`${from}-${to}`}
              data-route-input={from}
              data-route-output={to}
            >
              <path
                d={`M${source.x} ${source.bottom - (samples.length - i) * source.step} L${target.x} ${target.top}`}
                stroke={DATA_COLORS[from]}
                strokeWidth={1.5}
                opacity={0.55}
              >
                <title>{description}</title>
              </path>
              <RepartitionRoute
                rows={[samples[i]]}
                sourceRows={samples}
                {...{ source, target, progress, whole, description }}
                color={DATA_COLORS[from]}
                width={88}
                onSelect={() =>
                  showRows(open, description, child.node.schema, piece)
                }
              />
            </g>
          );
        });
      })}
      <text x={8 + span / 2} y={bottom - 38} fontSize={11} fill={COLORS.muted}>
        {whole ? "Whole input batches" : "One example key per route"}
      </text>
    </RepartitionOperator>
  );
};
