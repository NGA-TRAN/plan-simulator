import type { Aggregate, Stage } from "../../core/physical/types.ts";
import { COLORS, DATA_COLORS, dataInk } from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import { AggregateStateView } from "../common/AggregateStateFlow.tsx";
import { AggregateOperator } from "../lessons/aggregate/AggregateDiagram.tsx";
import {
  PhysicalTransfer,
  PhysicalTable,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { PhysicalExchange } from "./PhysicalExchange.tsx";
import { rows, short } from "./presentation.ts";
import {
  aggregateExample,
  contributingRows,
  groupKey,
  groupValues,
} from "./aggregateExample.ts";

const AggregateLane = ({
  stage,
  time,
  reduced,
  open,
  op,
  p,
  x,
  width,
  bottom,
}: PhysicalScene & {
  op: Aggregate;
  p: number;
  x: number;
  width: number;
  bottom: number;
}) => {
  const { keys, measures, clustering, mode } = op;
  const global = !keys.length;
  const merging = mode.startsWith("Final");
  const ended = time >= stage.endAt[p];
  const {
    groups,
    sample,
    work,
    last,
    input,
    pending,
    key,
    matching,
    before,
    after,
    returned,
    lines,
    contribution,
  } = aggregateExample(stage, op, p, time);
  const schema = stage.children[0].node.schema;
  const limit = Math.floor((width - 50) / 6.2);
  const action = merging ? "merge" : "update";
  const heading =
    !global && !before && input && !merging
      ? pending
        ? "Creating"
        : "Created"
      : pending
        ? merging
          ? "Merging"
          : "Updating"
        : input
          ? merging
            ? "Merged"
            : "Updated"
          : "Returned";
  const inspectInput = () => {
    if (!input) return;
    open(
      `P${p} · ${input.id} · ${key}`,
      <>
        <p>
          {heading} · {lines.join(" · ")}
        </p>
        {before && <p>Before: {groupValues(op, before).join(" · ")}</p>}
        {after && <p>After: {groupValues(op, after).join(" · ")}</p>}
        <h3>
          {merging ? "Partial states" : "Input rows"} for this{" "}
          {global ? "accumulator" : "key"}
        </h3>
        <PhysicalTable schema={schema} data={matching} />
        {input.rows.length > matching.length && (
          <details>
            <summary>Entire batch · {rows(input.rows.length)}</summary>
            <PhysicalTable schema={schema} data={input.rows} />
          </details>
        )}
      </>,
    );
  };
  const chips =
    input && key
      ? [
          {
            kind: "contribution" as const,
            key,
            id: input.id,
            label: short(`${short(key, 12)} · ${contribution}`, limit),
            description: `${input.id} · ${key} · ${contribution}`,
            inspect: inspectInput,
          },
        ]
      : [];
  const phase =
    pending && work && !reduced
      ? progressWithin(time, work.start, work.at - work.start)
      : 1;
  const total = global
    ? "All rows · no grouping keys"
    : `${groups.length} open ${groups.length === 1 ? "group" : "groups"}`;
  const closed = last?.phase === "End of input";
  const equation = (i: number) => {
    const line = lines[i];
    if (!line || line.length <= limit) return line;
    const result = after && groupValues(op, after)[i];
    return short(result && input ? `${result} · see input` : line, limit);
  };
  return (
    <AggregateStateView
      partition={p}
      {...{ x, width, bottom, phase }}
      top={96}
      maxRowWidth={width - 24}
      pendingPressure={work?.phase === "Pressure flush"}
      activeGroup={clustering !== "None"}
      heading={
        global
          ? "Accumulator"
          : clustering === "Partial([0])"
            ? `Cluster by ${short(stage.children[0].node.schema[keys[0]].name, 21)}`
            : clustering === "Full"
              ? "Active group"
              : "Hash table"
      }
      colorForKey={(name) =>
        name === key
          ? { fill: DATA_COLORS[p], text: COLORS.onData }
          : { fill: COLORS.surface, text: COLORS.ink }
      }
      groups={sample.map((row) => {
        const key = groupKey(op, row);
        const measuresText = groupValues(op, row).join(" · ");
        const name = short(key, Math.max(7, limit - measuresText.length - 3));
        return {
          key,
          label: short(`${name} · ${measuresText}`, limit),
          description: `${key} · ${measuresText}`,
          inspect: () =>
            open(
              `P${p} · ${key} · ${total}`,
              <>
                <p>{measuresText}</p>
                <h3>
                  {merging ? "Partial states merged" : "Input rows processed"}{" "}
                  for this {global ? "accumulator" : "key"}
                </h3>
                <PhysicalTable
                  schema={schema}
                  data={contributingRows(stage, op, p, time, key)}
                />
                <details>
                  <summary>All current groups · {groups.length}</summary>
                  <PhysicalTable schema={stage.node.schema} data={groups} />
                </details>
              </>,
            ),
        };
      })}
      empty={
        ended || closed
          ? "Complete"
          : global
            ? "Initial accumulator"
            : last?.phase === "Pressure flush"
              ? "States flushed"
              : pending || last
                ? "No open groups"
                : "Waiting for input"
      }
      scalar={global}
      focus={key}
      lookup={pending ? key : undefined}
      lookupLabel={key && short(key, limit - 8)}
      receipt={
        returned && key
          ? short(
              `${short(key, 12)} · ${mode === "Partial" ? "state" : "value"} returned`,
              limit,
            )
          : undefined
      }
      activity={input ? action : returned ? "emit" : undefined}
      fn={measures[0].fn}
      inputRows={chips}
      onSelect={inspectInput}
      calculation={
        key && lines.length
          ? {
              title: short(`${heading} · ${key}`, limit),
              value: equation(0),
              countUpdate: equation(1),
            }
          : ended || closed
            ? "Aggregation complete"
            : merging
              ? "Merge partial states"
              : global
                ? "Update the accumulator"
                : "Input key → group update"
      }
      explanation={
        sample.length < groups.length
          ? `${total} · showing ${sample.length}`
          : total
      }
      caption={
        ended || closed
          ? "Input complete"
          : input
            ? `${matching.length} of ${input.rows.length} ${merging ? "states" : "rows"} · ${global ? "all rows" : "one key"}`
            : (last?.phase ?? "Waiting for input")
      }
    />
  );
};

export const PhysicalReduction = (props: PhysicalScene) => {
  const { stage, time, reduced, open } = props;
  const { op } = stage.node;
  if (op.operator !== "AggregateExec" && op.operator !== "RepartitionExec")
    return null;
  const child = stage.children[0];
  // Leave a separate vertical slot per route at both ends of an exchange.
  const bottom =
    op.operator === "RepartitionExec"
      ? Math.max(390, 240 + 22 * (child.batches.length + stage.batches.length))
      : 390;
  const pitch =
    op.operator === "AggregateExec"
      ? op.measures.length > 1
        ? 310
        : 254
      : 220;
  const span = Math.max(
    360,
    Math.max(child.batches.length, stage.batches.length) * pitch,
  );
  const width = span + 16;
  const center = (run: Stage, p: number) =>
    8 + ((p + 0.5) * span) / run.batches.length;
  const field = (slot: number) => {
    const { name } = child.node.schema[slot];
    return child.node.schema.some((f, i) => i !== slot && f.name === name)
      ? `${name}@${slot}`
      : name;
  };
  const keyNames = op.keys.map(field).join(", ");
  const edge = { time, reduced, open, height: 90 };
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        viewBox={`0 -116 ${width} ${bottom + 232}`}
        textAnchor="middle"
        role="group"
        aria-label={`${op.operator} partitions`}
      >
        {op.operator === "AggregateExec" ? (
          <>
            <AggregateOperator
              x={8}
              top={0}
              width={span}
              bottom={bottom}
              mode={op.mode}
              keys={short(keyNames || "()", 42)}
              expression={short(
                op.measures
                  .map((m) =>
                    op.mode.startsWith("Final")
                      ? `Merge ${m.fn}`
                      : `${m.fn}(${m.slot === null ? "*" : field(m.slot)})`,
                  )
                  .join(" · "),
                47,
              )}
            />
            {stage.batches.map((_, p) => (
              <AggregateLane
                key={p}
                {...props}
                op={op}
                p={p}
                bottom={bottom}
                x={center(stage, p)}
                width={span / stage.batches.length - 12}
              />
            ))}
          </>
        ) : (
          <PhysicalExchange
            {...props}
            {...{ op, center, bottom, span, keyNames }}
          />
        )}
        {stage.batches.map((batches, p) => {
          const x = center(stage, p);
          const returned = batches.reduce(
            (count, batch) =>
              count + (batch.at <= time ? batch.rows.length : 0),
            0,
          );
          return (
            <g key={p} data-output-partition={p}>
              <text x={x} y={-98} fill={dataInk(DATA_COLORS[p])}>
                P{p} · {rows(returned)} returned
                {time >= stage.endAt[p] ? " · Done" : ""}
              </text>
              <PhysicalTransfer {...edge} stage={stage} p={p} x={x} y={-90} />
            </g>
          );
        })}
        {child.batches.map((_, p) => {
          const x = center(child, p);
          return (
            <g key={p} data-input-partition={p}>
              <PhysicalTransfer
                {...edge}
                stage={child}
                p={p}
                x={x}
                y={bottom}
              />
              <text x={x} y={bottom + 108} fill={dataInk(DATA_COLORS[p])}>
                P{p} · From {child.node.op.operator}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
