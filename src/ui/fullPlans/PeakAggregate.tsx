import type { ReactNode } from "react";
import {
  peakAggregateInput,
  peakGroupKey,
  type PeakEvent,
} from "../../core/fullPlans/hourlyPeak.ts";
import type { JoinPreview } from "../../core/fullPlans/joinPreview.ts";
import { COLORS, PARTITION_COLORS } from "../../presentation/colors.ts";
import { AggregateStateView } from "../common/AggregateStateFlow.tsx";
import { number, type Inspect } from "./PeakDiagram.tsx";

type Aggregate = Extract<
  JoinPreview["rides"]["nodes"][number],
  { op: "AggregateExec" }
>;
type Value = NonNullable<PeakEvent["open"]>[number];

const groupName = (row: Value) => {
  if (row.name) return `${row.station} · ${row.name}`;
  return row.hour === undefined
    ? `Station ${row.station}`
    : `Station ${row.station} · ${String(row.hour).padStart(2, "0")}:00`;
};

/** Adapt the committed group snapshot, not a second run of AggregateExec.
 * The incoming chips can already belong to the next poll. */
export const PeakAggregate = ({
  node,
  partition,
  width,
  bottom,
  event,
  previous,
  input,
  phase,
  inspect,
  open,
  pendingPressure,
}: {
  node: Aggregate;
  partition: number;
  width: number;
  bottom: number;
  event?: PeakEvent;
  previous?: PeakEvent;
  input?: PeakEvent;
  phase: number;
  inspect: Inspect;
  open: (title: string, content: ReactNode) => void;
  pendingPressure: boolean;
}) => {
  const { fn } = node;
  const groups = event?.open ?? [];
  const returned = event?.output?.values[0];
  const updated = event?.input?.values[0];
  const example =
    returned ??
    (updated &&
      groups.find((row) => peakGroupKey(row) === peakGroupKey(updated)));
  const focus = example && peakGroupKey(example);
  const sameKey = (row: Value) => peakGroupKey(row) === focus;
  const before = previous?.open?.find(sameKey);
  const contributions = event?.input?.values.filter(sameKey) ?? [];
  const values = [...(before ? [before] : []), ...contributions].map((v) =>
    number(v.trips),
  );
  const formula =
    fn === "COUNT" ? values.join(" + ") : `MAX(${values.join(", ")})`;
  const merging = node.mode === "FinalPartitioned";
  const arriving = input?.output;
  const chips =
    arriving?.values
      .slice(0, 4)
      .map((_, i) => peakAggregateInput(node, arriving, i)) ?? [];
  const lookup = chips[0]?.key;
  const activeGroup = node.clustering !== "None";
  const reason = event?.pressureFlush
    ? "pressure"
    : event?.ended
      ? "input ended"
      : node.clustering === "Partial([0])"
        ? "station change"
        : "key change";
  const total = `${number(groups.length)} open ${groups.length === 1 ? "group" : "groups"}`;
  // Keep the current lookup visible even in a 486-key table. The inspector
  // contains the entire committed table, never the next batch's result.
  const match = lookup && groups.find((row) => peakGroupKey(row) === lookup);
  const sample = new Set<Value>();
  if (match) sample.add(match);
  if (!returned && example) sample.add(example);
  for (const row of groups) {
    if (sample.size === 5) break;
    sample.add(row);
  }
  const visible = groups.filter((row) => sample.has(row));
  const inspectGroup = (row: Value) =>
    open(
      `P${partition} · ${groupName(row)}`,
      <>
        <p>
          {groupName(row)} · {fn} = {number(row.trips)} · {total}
        </p>
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>{fn}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={peakGroupKey(g)}>
                <td>{groupName(g)}</td>
                <td>{number(g.trips)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>,
    );
  return (
    <AggregateStateView
      {...{
        partition,
        width,
        bottom,
        activeGroup,
        pendingPressure,
        phase,
        fn,
        focus,
        lookup,
      }}
      x={0}
      top={96}
      maxRowWidth={width - 30}
      colorForKey={() => ({
        fill: PARTITION_COLORS[partition],
        text: COLORS.onData,
      })}
      heading={
        node.clustering === "Partial([0])"
          ? "Cluster by id"
          : activeGroup
            ? "Active group"
            : "Hash table"
      }
      groups={visible.map((row) => {
        const label = `${groupName(row)} · ${fn.toLowerCase()} ${number(row.trips)}`;
        return {
          key: peakGroupKey(row),
          label,
          description: label,
          inspect: () => inspectGroup(row),
        };
      })}
      empty={
        event?.ended
          ? "Complete"
          : event?.pressureFlush
            ? "Table cleared · 0 groups"
            : "Waiting for input"
      }
      receipt={returned ? `${groupName(returned)} · ${reason}` : undefined}
      activity={
        event
          ? event.input
            ? merging
              ? "merge"
              : "update"
            : "emit"
          : undefined
      }
      calculation={
        example
          ? {
              title: `${merging ? "Merge" : event?.input ? "Update" : node.mode === "Partial" ? "Emit state" : "Finalize"} · ${groupName(example)}`,
              value: `${values.length > 1 && formula.length <= 21 ? formula : fn} = ${number(example.trips)}`,
            }
          : arriving
            ? `Updating ${fn}…`
            : "Input key → group update"
      }
      explanation={
        groups.length > visible.length
          ? `${total} · showing ${visible.length}`
          : total
      }
      caption={
        pendingPressure
          ? "Memory pressure · flush next"
          : event?.ended
            ? "Input complete"
            : merging
              ? `Merge partial ${fn} states`
              : fn === "COUNT"
                ? "Station@hour · rides"
                : "Station · trips"
      }
      inputRows={chips}
      onSelect={() => input && inspect(input)}
    />
  );
};
