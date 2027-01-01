import {
  transfer,
  type Stage,
  type Update,
} from "../../core/physical/types.ts";
import { COLORS, dataInk, DATA_COLORS } from "../../presentation/colors.ts";
import { DataBatch } from "../common/DataBatch.tsx";
import { InspectMark } from "../common/Inspection.tsx";
import { inspectAction } from "../common/inspectAction.ts";
import {
  PhysicalTable,
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { rows, short } from "./presentation.ts";

function limitLanes(stage: Stage, time: number) {
  const lanes = stage.batches.map(() => ({
    skipped: 0,
    selected: 0,
    excluded: 0,
    latest: undefined as Update | undefined,
  }));
  for (const update of stage.updates) {
    const { input, partition, start, at, skipped = 0, excluded = 0 } = update;
    if (!input || time < start || time < input.at + transfer) continue;
    const lane = lanes[partition];
    lane.latest = update;
    if (time < at) continue;
    lane.skipped += skipped;
    lane.excluded += excluded;
    lane.selected += input.rows.length - skipped - excluded;
  }
  return lanes;
}

const pitch = 264,
  bottom = 314;

function limitStatus(
  working: boolean,
  ready: number,
  ended: boolean,
  reached: boolean,
) {
  if (working) return "Reading batch";
  if (ready) return `${rows(ready)} ready`;
  if (reached) return "Limit reached";
  return ended ? "Done" : "Waiting for input";
}

export const PhysicalLimit = (props: PhysicalScene) => {
  const { stage, time, open } = props;
  const { op, schema } = stage.node;
  if (op.operator !== "GlobalLimitExec" && op.operator !== "LocalLimitExec")
    return null;
  const child = stage.children[0];
  const local = op.operator === "LocalLimitExec";
  const lanes = limitLanes(stage, time);
  const width = Math.max(392, pitch * lanes.length + 16);
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        viewBox={`0 -120 ${width} ${bottom + 236}`}
        textAnchor="middle"
        role="group"
        aria-label={`${op.operator} flow`}
      >
        <rect
          x={8}
          width={width - 16}
          height={bottom}
          rx={12}
          data-surface="operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
        />
        <text x={width / 2} y={23} fontWeight={650}>
          {op.operator}
        </text>
        <text x={width / 2} y={43} fill={COLORS.muted} fontSize={12}>
          {local ? "Per partition" : `Skip ${op.skip}`} ·{" "}
          {op.fetch === null ? "No fetch cap" : `Fetch ${op.fetch}`}
        </text>
        {lanes.map(({ skipped, selected, excluded, latest }, p) => {
          const x = (width * (p + 0.5)) / lanes.length;
          const color = DATA_COLORS[p];
          const sent = stage.batches[p].filter((b) => b.at <= time);
          const returned = sent.reduce((n, b) => n + b.rows.length, 0);
          const ready = selected - returned;
          const remaining = op.fetch === null ? null : op.fetch - selected;
          const ended = time >= stage.endAt[p];
          const input = latest?.input;
          const working = !!latest && time < latest.at;
          const status = limitStatus(
            working,
            ready,
            ended,
            remaining === 0 && (ended || returned > 0),
          );
          const skip = latest?.skipped ?? 0;
          const size = input?.rows.length ?? 0;
          const stop = size - (latest?.excluded ?? 0);
          const sections = !size
            ? []
            : working
              ? [{ label: "Reading", start: 0, end: size, ink: COLORS.muted }]
              : [
                  {
                    label: "Skipped",
                    start: 0,
                    end: skip,
                    ink: COLORS.warning,
                  },
                  {
                    label: ready ? "Selected" : "Returned",
                    start: skip,
                    end: stop,
                    ink: ready ? COLORS.accent : COLORS.success,
                  },
                  {
                    label: "Excluded",
                    start: stop,
                    end: size,
                    ink: COLORS.muted,
                  },
                ].filter((s) => s.end > s.start);
          const output = `P${p} · ${rows(returned)} returned`;
          return (
            <g
              key={p}
              transform={`translate(${x} 0)`}
              role="group"
              aria-label={`Partition ${p}`}
            >
              <g data-output-partition={p} data-returned={returned}>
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
                  aria-label={
                    sent.length ? `Inspect P${p} returned rows` : undefined
                  }
                >
                  <title>{output}</title>
                  <text
                    y={-99}
                    fill={dataInk(color)}
                    fontWeight={600}
                    data-testid="limit-returned"
                  >
                    {output}
                  </text>
                  {!!sent.length && <InspectMark x={106} y={-104} />}
                </g>
                <PhysicalTransfer {...props} p={p} x={0} y={-90} />
              </g>
              <rect
                x={-124}
                y={56}
                width={248}
                height={246}
                rx={8}
                data-surface="activity"
                fill={COLORS.activitySurface}
                stroke={COLORS.border}
              />
              <text
                y={78}
                fill={dataInk(color)}
                fontWeight={650}
                data-testid="limit-phase"
              >
                P{p} · {status}
              </text>
              <text
                y={99}
                fontSize={12}
                fill={COLORS.muted}
                data-testid="limit-skipped"
              >
                {local
                  ? "Independent fetch"
                  : `Skipped ${skipped} · ${op.skip - skipped} left to skip`}
              </text>
              <text y={119} fontSize={12} fontWeight={600}>
                {remaining === null
                  ? "No fetch cap"
                  : `${remaining} left to fetch`}{" "}
                · {excluded} excluded
              </text>
              {input ? (
                <DataBatch
                  x={0}
                  y={134}
                  width={226}
                  height={154}
                  color={color}
                  className="fp-batch"
                  title={`${input.id} · ${rows(size)}`}
                  label={`Inspect P${p} ${working ? "input" : "batch slices"} · ${input.id}`}
                  onInspect={() => {
                    if (working || !size)
                      return showRows(
                        open,
                        input.id,
                        child.node.schema,
                        input.rows,
                      );
                    open(
                      `${input.id} · Batch slices`,
                      sections.map(({ label, start, end }) => (
                        <section key={label}>
                          <h3>
                            {label} ·{" "}
                            {start === end - 1
                              ? `Row ${end}`
                              : `Rows ${start + 1}–${end}`}
                          </h3>
                          <PhysicalTable
                            schema={child.node.schema}
                            data={input.rows.slice(start, end)}
                          />
                        </section>
                      )),
                    );
                  }}
                >
                  <text x={113} y={19} fontWeight={600} fontSize={12}>
                    {working ? "Input" : "Latest"} · {input.id} · {rows(size)}
                  </text>
                  {!size && (
                    <text x={113} y={87} fill={COLORS.muted}>
                      Empty batch
                    </text>
                  )}
                  {sections.map(({ label, start, end, ink }, i) => {
                    const { cells } = input.rows[start];
                    const sample = cells.length
                      ? cells.map((v) => v ?? "NULL").join(" · ")
                      : "No columns";
                    return (
                      <g
                        key={label}
                        transform={`translate(10 ${27 + i * 41})`}
                        data-decision={label}
                      >
                        <rect
                          width={209}
                          height={38}
                          rx={4}
                          fill={COLORS.lane}
                        />
                        <text
                          x={8}
                          y={15}
                          fontSize={12}
                          textAnchor="start"
                          fontWeight={600}
                          fill={ink}
                        >
                          {label}
                        </text>
                        <text x={201} y={15} fontSize={12} textAnchor="end">
                          {rows(end - start)}
                        </text>
                        <text x={8} y={31} fontSize={11} textAnchor="start">
                          #{start + 1} · {short(sample, 22)}
                        </text>
                      </g>
                    );
                  })}
                </DataBatch>
              ) : (
                <text y={210} fill={COLORS.muted}>
                  {ended ? "No input batch" : "Waiting for a batch"}
                </text>
              )}
              <g data-input-partition={p}>
                <PhysicalTransfer
                  {...props}
                  stage={child}
                  p={p}
                  x={0}
                  y={bottom}
                />
                <text y={bottom + 107} fill={dataInk(color)} fontSize={12}>
                  P{p} · From {child.node.op.operator}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
