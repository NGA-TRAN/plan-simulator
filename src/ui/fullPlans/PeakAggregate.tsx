import type { ReactNode } from "react";
import {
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
type Batch = NonNullable<PeakEvent["input"]>;

// The join's MAX groups by (id, name), not just the station ID.
const keyOf = (row: Value) =>
  row.name === undefined ? peakGroupKey(row) : `${row.station} · ${row.name}`;
const groupName = (row: Value) => {
  if (row.name !== undefined) return keyOf(row);
  return row.hour === undefined
    ? `Station ${row.station}`
    : `Station ${row.station} · ${String(row.hour).padStart(2, "0")}:00`;
};

/** Show operands for one key, including non-adjacent states and losing MAX
 * candidates. Only an observed open group or return can supply the result. */
function calculation(
  fn: Aggregate["fn"],
  key: string,
  batch: Batch,
  before?: Value,
  after?: Value,
) {
  const values = batch.values
    .filter((row) => keyOf(row) === key)
    .map((row) => number(row.trips));
  const terms = before ? [number(before.trips), ...values] : values;
  const formula =
    fn === "MAX"
      ? `MAX(${terms.join(", ")})`
      : terms.length === 1
        ? `COUNT +${terms[0]}`
        : terms.join(" + ");
  const result = after ? ` = ${number(after.trips)}` : "";
  const full = formula + result;
  const compact =
    full.length <= 30
      ? full
      : `${fn} · ${before ? `${number(before.trips)} and ` : ""}${values.length} inputs${result}`;
  return { values, full, compact };
}

/** Committed state and the next lookup can share a checkpoint. Keep both
 * examples in the sample, but only point at the key being looked up now. */
export const PeakAggregate = ({
  node,
  partition,
  width,
  bottom,
  totals,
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
  totals: { inputRows: number; outputRows: number };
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
  const merging = node.mode === "FinalPartitioned";
  const arriving = input?.output;
  const first = arriving?.values[0];
  const lookup = first && keyOf(first);
  const updated =
    event?.input?.values[0] ??
    (event?.pressureFlush ? previous?.input?.values[0] : undefined);
  // At EOF the output order can differ from the last batch's input order.
  const outputs = event?.output?.values;
  const committed = updated ?? outputs?.[0];
  const lastKey = committed && keyOf(committed);
  const returned = outputs?.find((r) => keyOf(r) === lastKey);
  const focus = lookup ?? lastKey;
  const match = groups.find((g) => keyOf(g) === focus);
  const lastGroup = groups.find((g) => keyOf(g) === lastKey);
  const lastResult = lastGroup ?? returned;
  const prior = (key: string) => previous?.open?.find((g) => keyOf(g) === key);
  const pending =
    arriving && lookup ? calculation(fn, lookup, arriving, match) : undefined;
  const last =
    event?.input && lastKey && lastResult
      ? calculation(fn, lastKey, event.input, prior(lastKey), lastResult)
      : undefined;
  const activeGroup = node.clustering !== "None";
  const stateCount = (n: number) =>
    `${number(n)} ${fn === "COUNT" ? "partial count" : "MAX state"}${n === 1 ? "" : "s"}`;
  function emptyLabel() {
    if (event?.ended) {
      if (!merging) return "Complete";
      return `${stateCount(totals.inputRows)} → ${number(totals.outputRows)} ${totals.outputRows === 1 ? "group" : "groups"}`;
    }
    if (event?.pressureFlush) return "Table cleared · 0 groups";
    if (!arriving) return "Waiting for input";
    return merging ? `Merging ${stateCount(arriving.rows)}` : "No open groups";
  }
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
  const sample = new Set<Value>();
  if (match) sample.add(match);
  if (lastGroup) sample.add(lastGroup);
  for (const row of groups) {
    if (sample.size === 5) break;
    sample.add(row);
  }
  const visible = groups.filter((row) => sample.has(row));
  const inspectGroup = (row: Value) => {
    const key = keyOf(row);
    const change =
      event?.input && calculation(fn, key, event.input, prior(key), row);
    open(
      `P${partition} · ${groupName(row)}`,
      <>
        <p>
          {groupName(row)} · {fn} = {number(row.trips)} · {total}
        </p>
        {change && change.values.length > 0 && (
          <p>
            Last committed batch {event?.input?.id} · {change.full}
          </p>
        )}
        {key === lookup && pending && <p>Not yet committed · {pending.full}</p>}
        <table>
          <caption>All open groups · committed state</caption>
          <thead>
            <tr>
              <th>Group</th>
              <th>{fn}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={keyOf(g)}>
                <td>{groupName(g)}</td>
                <td>{number(g.trips)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>,
    );
  };
  const rides = !merging && fn === "COUNT";
  const unit = merging ? "states" : rides ? "rides" : "hourly counts";
  const batch = arriving ?? event?.input;
  const example = pending ?? last;
  const values = example?.values ?? [];
  // Scan entries are already weighted by the rides for that hour. MAX and
  // Final inputs are individual values or partial states, including repeats.
  const shown = rides ? values[0] : number(values.length);
  const preview = rides
    ? `+${shown} rides`
    : values.length > 4
      ? `${values.slice(0, 2).join(", ")}, …`
      : values.join(", ");
  const chip =
    example && batch && focus && !event?.ended
      ? {
          kind: "contribution" as const,
          id: `${batch.id} · ${focus}`,
          key: focus,
          label: `${focus} · ${preview}`,
          description: `${batch.id} · ${focus} · ${unit}`,
          inspect: () =>
            open(
              `P${partition} · ${groupName(batch.values[0])}`,
              <>
                <p>
                  {pending ? "Not yet committed" : "Last committed batch"} ·{" "}
                  {batch.id} · {unit} for this key: {values.join(", ")}
                </p>
                <p>
                  {pending &&
                    (match
                      ? `Committed ${fn}: ${number(match.trips)}`
                      : "New key")}
                  {pending && " · "}
                  {example.full}
                </p>
                {input && (
                  <button
                    className="button secondary"
                    onClick={() => inspect(input)}
                  >
                    Inspect full input batch
                  </button>
                )}
              </>,
            ),
        }
      : undefined;
  const action = merging ? "Merge" : "Update";
  const equation = pending
    ? returned && last
      ? {
          title: `Now · ${lookup} · ${pending.compact}`,
          value: `Returned · ${lastKey} · ${last.compact}`,
        }
      : { title: `${action} pending · ${lookup}`, value: pending.compact }
    : lastResult
      ? {
          title: `${last ? `Last ${action.toLowerCase()}` : node.mode === "Partial" ? "State returned" : "Value returned"} · ${lastKey}`,
          value: last ? last.compact : `${fn} = ${number(lastResult.trips)}`,
        }
      : event?.ended
        ? "Aggregation complete"
        : merging
          ? fn === "COUNT"
            ? "Add partial counts for each group"
            : "Take the maximum for each group"
          : "Input key → group update";
  return (
    <AggregateStateView
      {...{
        partition,
        width,
        bottom,
        activeGroup,
        pendingPressure,
        fn,
        focus,
        lookup,
      }}
      lookupLabel={merging && first ? groupName(first) : lookup}
      receiptKey={returned && lastKey}
      phase={arriving ? phase : 1}
      x={0}
      top={96}
      maxRowWidth={width - 30}
      colorForKey={(key) =>
        key === focus || (returned && key === lastKey)
          ? { fill: PARTITION_COLORS[partition], text: COLORS.onData }
          : { fill: COLORS.surface, text: COLORS.ink }
      }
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
          key: keyOf(row),
          label,
          description: label,
          inspect: () => inspectGroup(row),
        };
      })}
      empty={emptyLabel()}
      receipt={
        returned
          ? merging
            ? `${groupName(returned)} → ${number(returned.trips)}`
            : `${keyOf(returned)} → ${number(returned.trips)} · ${reason}`
          : undefined
      }
      activity={
        arriving || event?.input
          ? merging
            ? "merge"
            : "update"
          : returned
            ? "emit"
            : undefined
      }
      calculation={equation}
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
            : pending &&
                last &&
                !returned &&
                lastKey !== lookup &&
                last.compact.length <= 23
              ? `Last · ${lastKey} · ${last.compact}`
              : batch
                ? `${arriving ? "One key" : "Last input"} · ${shown} of ${number(batch.rows)} ${unit}`
                : ""
      }
      inputRows={chip ? [chip] : []}
      onSelect={() => input && inspect(input)}
    />
  );
};
