import type { ReactNode } from "react";
import type {
  CoalesceBatch,
  CoalesceRun,
  CoalesceState,
} from "../../../core/coalescePartitionsRecording.ts";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  COLORS,
  PARTITION_COLORS,
  dataInk,
} from "../../../presentation/colors.ts";
import { DataTable } from "../../common/OperatorFrame.tsx";
import { CoalesceDiagram } from "./CoalesceDiagram.tsx";

type View = { run: CoalesceRun; time: number };

const Rows = ({ batch }: { batch: CoalesceBatch }) => (
  <DataTable
    columns={["id", "amount", "from"]}
    rows={batch.rows.map((row) => ({
      ...row,
      from: `P${batch.source} · B${batch.number}`,
    }))}
  />
);

const Returned = ({ batches }: { batches: CoalesceBatch[] }) => (
  <>
    <h2>Returned rows · output P0</h2>
    {!batches.length && <p>No batch returned yet.</p>}
    {batches.map((batch, i) => (
      <section key={batch.at}>
        <h3>Output batch {i + 1}</h3>
        <Rows batch={batch} />
      </section>
    ))}
  </>
);

const ReturnedIds = ({ batches }: { batches: CoalesceBatch[] }) => {
  const ids = batches.flatMap((batch) => batch.rows.map((row) => row.id));
  const drop = ids.findIndex((id, i) => i > 0 && id < ids[i - 1]);
  return (
    <div
      role="group"
      aria-label="Returned IDs by source batch"
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "4px 12px",
        marginTop: 6,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span style={{ color: COLORS.muted }}>Returned IDs</span>
      {!batches.length && "—"}
      {batches.map(({ at, source, ids: batchIds }) => (
        <strong key={at} style={{ color: dataInk(PARTITION_COLORS[source]) }}>
          P{source} [{batchIds.join(", ")}]
        </strong>
      ))}
      {drop > 0 && (
        <span style={{ color: COLORS.warning, fontWeight: 600 }}>
          Not sorted: {ids[drop - 1]} → {ids[drop]}
        </span>
      )}
    </div>
  );
};

export const CoalesceInspector = ({ run, time }: View) => {
  const state = lessonSnapshot(run, time);
  return (
    <>
      <h2>Inputs received</h2>
      {state.lanes.map((lane, p) => (
        <section key={p}>
          <h3>
            P{p} · {lane.ended ? "End observed" : "End not observed"}
          </h3>
          {run.inputs[p]
            .filter((b) => b.at <= time)
            .map((batch) => (
              <Rows key={batch.at} batch={batch} />
            ))}
        </section>
      ))}
      {state.notReturned.length > 0 && (
        <p>
          Read but not returned · IDs{" "}
          {state.notReturned.map((r) => r.id).join(", ")}
        </p>
      )}
      <Returned batches={run.outputs.filter((b) => b.at <= time)} />
    </>
  );
};

function explain(
  state: CoalesceState,
  outputs: CoalesceBatch[],
  run: CoalesceRun,
  time: number,
) {
  const { returned, current, notReturned } = state;
  const last = outputs.at(-1);
  const { fetch } = run.config;
  if (returned === fetch) {
    const ids = notReturned.map((r) => r.id).join(", ");
    if (notReturned.length && last) {
      const input = run.inputs[last.source][last.number - 1];
      return last.rows.length < input.rows.length
        ? `Fetch ${fetch} reached. Only ${last.rows.length} of ${input.rows.length} rows fit. ID ${ids} was not returned.`
        : `Fetch ${fetch} reached. The next poll read ${notReturned.length > 1 ? "IDs" : "ID"} ${ids} but returned no more rows.`;
    }
    return `Fetch ${fetch} reached exactly at a batch boundary.`;
  }
  if (state.status === "complete")
    return "Each input kept its own order. The output follows batch arrival order.";
  if (current) {
    if (fetch !== null && fetch - returned < current.rows.length)
      return `Fetch ${fetch} has room for only ${fetch - returned} of P${current.source}’s ${current.rows.length} rows.`;
    const prior = last?.rows.at(-1);
    if (prior && current.rows[0].id < prior.id)
      return `P${current.source} is ready with ID ${current.rows[0].id}. ID ${prior.id} has already left.`;
    if (current.rows.length === 1)
      return `P${current.source} has just one row. It can go out as its own batch.`;
    return `P${current.source} batch ${current.number} is ready. Unlike an ordered merge, the gather doesn’t compare input heads.`;
  }
  const ended = state.lanes.filter((l) => l.ended).length;
  if (ended === state.lanes.length)
    return "All inputs ended. The output can now close.";
  if (
    ended &&
    run.events.filter((e) => e.at <= time).at(-1)?.kind === "input end"
  )
    return `${ended} of ${state.lanes.length} inputs ended. Other partitions can still return batches.`;
  if (last)
    return `Returned P${last.source} batch ${last.number} intact. Any ready partition can go next.`;
  return "IDs increase within each input. Will they still increase in the output?";
}

export const CoalesceScene = ({
  run,
  time,
  inspect,
}: View & { inspect: (content: ReactNode) => void }) => {
  const state = lessonSnapshot(run, time);
  const { partitions, fetch } = run.config;
  const outputs = run.outputs.filter((b) => b.at <= time);
  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="coalesce-lesson"
      data-partitions={partitions}
    >
      <div className="run-title">
        <div>
          <h2>{partitions} inputs → 1 output</h2>
          <span className="run-subtitle">
            Unordered gather · {fetch ? `Fetch ${fetch}` : "All rows"}
          </span>
        </div>
        <button
          className="text-button"
          onClick={() => inspect(<Returned batches={outputs} />)}
        >
          Returned rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <div className="merge-decision" aria-live="polite">
        <p>{explain(state, outputs, run, time)}</p>
        <ReturnedIds batches={outputs} />
      </div>
      <CoalesceDiagram
        inputs={run.inputs}
        outputs={outputs}
        state={state}
        time={time}
        inspect={(title, batch) =>
          inspect(
            <>
              <h2>{title}</h2>
              <Rows batch={batch} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong>{state.lanes.reduce((n, l) => n + l.received, 0)}</strong>
          <span>rows received</span>
        </div>
        <div>
          <strong>{outputs.length}</strong>
          <span>batches returned</span>
        </div>
        <div>
          <strong data-testid="coalesce-row-count">{state.returned}</strong>
          <span>rows returned</span>
        </div>
      </div>
      <p className="sort-context">
        Each bracket is one returned batch. From identifies its input partition
        and batch. Previews below the box show upcoming reads, not all input.
      </p>
    </article>
  );
};
