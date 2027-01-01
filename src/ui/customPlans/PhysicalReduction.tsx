import type {
  Aggregate,
  Row,
  Stage,
  Update,
  Value,
} from "../../core/physical/types.ts";
import { COLORS, DATA_COLORS, dataInk } from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";
import { AggregateStateView } from "../common/AggregateStateFlow.tsx";
import { AggregateOperator } from "../lessons/aggregate/AggregateDiagram.tsx";
import {
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { PhysicalExchange } from "./PhysicalExchange.tsx";
import { rows, short } from "./presentation.ts";

const cell = (v: Value) => (v === null ? "NULL" : String(v));
// Quoting string cells also distinguishes a literal "NULL" from a null key.
const keyName = (values: Value[]) =>
  values
    .map((v) => (typeof v === "string" ? JSON.stringify(v) : cell(v)))
    .join(", ") || "All";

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
  const merging = mode === "Final" || mode === "FinalPartitioned";
  const ended = time >= stage.endAt[p];
  const inputKey = (row: Row) => keyName(keys.map((k) => row.cells[k]));
  const groupKey = (row: Row) => keyName(row.cells.slice(0, keys.length));
  // Partial state slots need not be in expression order. AVG has two of
  // them; use the actual count and sum, never a reconstructed average.
  const values = (row: Row, before?: Row) => {
    return measures.map(({ fn, states }, i) => {
      const slots = mode === "Partial" ? states : [keys.length + i];
      const name = slots.length === 2 ? `${fn}(n,Σ)` : fn;
      const read = (r: Row) => slots.map((s) => cell(r.cells[s])).join(", ");
      return `${name} ${before ? `${read(before)} → ` : ""}${read(row)}`;
    });
  };

  // Only committed snapshots belong in the table. A later input may already
  // be looking up a key while the last update is still explained below it.
  let last: Update | undefined;
  let previous: Update | undefined;
  let work: Update | undefined;
  for (const update of stage.updates) {
    if (update.partition !== p || update.start > time) continue;
    if (time < update.at) work = update;
    else if (update.groups) {
      previous = last;
      last = update;
    }
  }
  const groups = last?.groups ?? [];
  const input = work?.input;
  const incoming = input?.rows.slice(0, 4) ?? [];
  const lookup = incoming.length ? inputKey(incoming[0]) : undefined;
  const latest = stage.batches[p].filter((b) => b.at <= time).at(-1);
  const returned =
    latest && last && latest.at >= last.at ? latest.rows[0] : undefined;
  const updated = last?.input?.rows.at(-1);
  const latestKey = updated && inputKey(updated);
  const example =
    returned ?? (updated && groups.find((g) => groupKey(g) === latestKey));
  const focus = example && groupKey(example);
  const before = previous?.groups?.find((g) => groupKey(g) === focus);
  const sample = new Set(groups.slice(0, 4));
  const match = lookup && groups.find((g) => groupKey(g) === lookup);
  if (match) sample.add(match);
  if (example && !returned) sample.add(example);

  // The Basic Operator's source chips are key-only when clusterKey is set.
  // The numeric field here is the row ordinal, never a coerced state value.
  const chipKeys = incoming.map(inputKey);
  const chipKey = (key: string) =>
    key.length > 9 && chipKeys.includes(key)
      ? `K${chipKeys.indexOf(key) + 1}`
      : key;
  const chips = incoming.map((row, i) => ({
    kind: "raw" as const,
    id: row.id,
    lineage: [row.id],
    key: chipKey(chipKeys[i]),
    clusterKey: chipKeys[i],
    value: i + 1,
  }));
  const description = (key: string) =>
    chipKey(key) === key ? key : `${chipKey(key)}: ${key}`;
  const phase =
    work && !reduced
      ? progressWithin(time, work.start, work.at - work.start)
      : 1;
  const total = global
    ? "All rows · no grouping keys"
    : `${groups.length} open ${groups.length === 1 ? "group" : "groups"}`;
  const action = merging ? "merge" : "update";
  const activity = input
    ? action
    : returned
      ? "emit"
      : last?.input
        ? action
        : undefined;
  const calculation = example && values(example, returned ? undefined : before);
  const countIndex =
    measures.length === 2 ? measures.findIndex((m) => m.fn === "COUNT") : -1;
  const primary = countIndex === 0 ? 1 : 0;
  const limit = Math.floor((width - 44) / 6);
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
      colorForKey={() => ({ fill: DATA_COLORS[p], text: COLORS.onData })}
      groups={[...sample].map((row) => {
        const key = groupKey(row);
        const measuresText = values(row).join(" · ");
        const name = short(
          description(key),
          Math.max(7, limit - measuresText.length - 3),
        );
        return {
          key: chipKey(key),
          label: short(`${name} · ${measuresText}`, limit),
          description: `${key} · ${measuresText}`,
          inspect: () =>
            showRows(
              open,
              `P${p} · ${key} · ${total}`,
              stage.node.schema,
              groups,
            ),
        };
      })}
      empty={
        ended
          ? "Complete"
          : last?.phase === "Pressure flush"
            ? "States flushed"
            : last && !global
              ? "No open groups"
              : "Waiting for input"
      }
      focus={focus && chipKey(focus)}
      lookup={lookup && chipKey(lookup)}
      receipt={
        returned && focus
          ? short(
              `${focus} · ${mode === "Partial" ? "state" : "value"} returned`,
              limit,
            )
          : undefined
      }
      activity={activity}
      fn={measures[primary].fn}
      inputRows={chips}
      onSelect={() =>
        input &&
        showRows(
          open,
          `P${p} · ${input.id}`,
          stage.children[0].node.schema,
          input.rows,
        )
      }
      calculation={
        calculation
          ? {
              title: short(
                `Last ${returned ? "return" : action} · ${focus}`,
                limit,
              ),
              value: short(
                countIndex >= 0
                  ? calculation[primary]
                  : calculation.join(" · "),
                limit,
              ),
              countUpdate:
                countIndex >= 0
                  ? short(calculation[countIndex], limit)
                  : undefined,
            }
          : ended
            ? "Aggregation complete"
            : merging
              ? "Merge partial states"
              : global
                ? "Update the accumulator"
                : "Input key → group update"
      }
      explanation={
        sample.size < groups.length
          ? `${total} · showing ${sample.size}`
          : total
      }
      caption={
        ended
          ? "Input complete"
          : input
            ? `${merging ? "Merging" : "Reading"} ${rows(input.rows.length)}${lookup ? ` · ${short(description(lookup), 15)}` : ""}`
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
