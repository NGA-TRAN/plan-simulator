import { useState, type ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  buildLimitRun,
  DEFAULT_GLOBAL_LIMIT,
  DEFAULT_LOCAL_LIMIT,
  type LimitConfig,
  type LimitRun,
} from "../../../core/limitRecording.ts";
import { FetchSetting } from "../../common/FetchSetting.tsx";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { LimitDiagram } from "./LimitDiagram.tsx";

const Rows = ({ ids }: { ids: string[] }) => (
  <DataTable
    columns={["id", "amount"]}
    rows={ids.map((id) => ({ id, amount: Number(id) * 10 }))}
  />
);

type View = { run: LimitRun; time: number };
const Returned = ({ run, time }: View) => (
  <>
    <h2>Returned rows</h2>
    {run.outputs.map((batches, p) => {
      const outputs = batches.filter((b) => b.at <= time);
      return (
        <section key={p}>
          <h3>
            P{p} · {outputs.length} {outputs.length === 1 ? "batch" : "batches"}
          </h3>
          {outputs.map((b) => (
            <div key={b.number}>
              <p>From B{b.number}</p>
              <Rows ids={b.ids} />
            </div>
          ))}
        </section>
      );
    })}
  </>
);

const Inspector = ({ run, time }: View) => (
  <>
    <h2>Supplied input</h2>
    {lessonSnapshot(run, time).lanes.map((lane, p) => (
      <section key={p}>
        <h3>
          P{p} · {lane.inputEnded ? "End observed" : "End not observed"}
        </h3>
        <DataTable
          columns={["batch", "id", "status"]}
          rows={run.supplied[p].flatMap((ids, i) =>
            ids.map((id) => ({
              batch: `B${i + 1}`,
              id,
              status:
                lane.rows[id] ?? (lane.ended ? "Not requested" : "Upstream"),
            })),
          )}
        />
      </section>
    ))}
    <Returned run={run} time={time} />
  </>
);

const Scene = ({
  run,
  time,
  inspect,
}: View & { inspect: (content: ReactNode) => void }) => {
  const { lanes, status } = lessonSnapshot(run, time);
  const { kind, fetch, skip, partitions } = run.config;
  const local = kind === "local";
  const returned = lanes.reduce((n, l) => n + l.returned, 0);
  const read = lanes.reduce(
    (n, l, p) => n + run.supplied[p].slice(0, l.read).flat().length,
    0,
  );
  const unrequested = lanes.reduce(
    (n, l, p) => n + run.supplied[p].length - l.read,
    0,
  );
  const explain = () => {
    if (status === "complete")
      return `${returned} ${returned === 1 ? "row" : "rows"} returned${local ? ` across ${partitions} ${partitions === 1 ? "partition" : "partitions"}` : ""}. ${unrequested ? `${unrequested} upstream ${unrequested === 1 ? "batch was" : "batches were"} never requested.` : "Every supplied batch was read."}`;
    if (fetch === 0)
      return "Fetch is zero. Watch for an input read even though no row can be returned.";
    if (local)
      return `Each partition can return up to ${fetch} rows. A short partition cannot give its unused allowance to another.`;
    const lane = lanes[0];
    if (lane.skip)
      return `Skip ${lane.skip} more ${lane.skip === 1 ? "row" : "rows"} before returning any output. The count carries across batches.`;
    if (lane.remaining === 0)
      return "Fetch reached. This stream will not request another batch.";
    return "The offset is satisfied. Return the selected slice without combining it with the next batch.";
  };
  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="limit-lesson"
    >
      <div className="run-title">
        <div>
          <h2>
            {local
              ? `${partitions} independent ${partitions === 1 ? "stream" : "streams"}`
              : "One input → one output"}
          </h2>
          <span className="run-subtitle">
            {local
              ? `Fetch ${fetch} per partition`
              : `Skip ${skip} · ${fetch === null ? "All remaining rows" : `Fetch ${fetch}`}`}
          </span>
        </div>
        <button
          className="text-button"
          onClick={() => inspect(<Returned run={run} time={time} />)}
        >
          Returned rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <p className="merge-decision" aria-live="polite">
        {explain()}
      </p>
      <LimitDiagram
        run={run}
        lanes={lanes}
        time={time}
        inspect={(title, ids) =>
          inspect(
            <>
              <h2>{title}</h2>
              <Rows ids={ids} />
            </>,
          )
        }
      />
      <div className="run-stats">
        <div>
          <strong>{read}</strong>
          <span>rows read</span>
        </div>
        <div>
          <strong>
            {local ? lanes.filter((l) => l.ended).length : skip - lanes[0].skip}
          </strong>
          <span>{local ? "outputs ended" : "rows skipped"}</span>
        </div>
        <div>
          <strong data-testid="limit-row-count">{returned}</strong>
          <span>rows returned</span>
        </div>
      </div>
      <p className="sort-context">
        From identifies the input batch. Excluded rows were read but fell beyond
        the limit. Batches still below the box at completion were never
        requested.
      </p>
    </article>
  );
};

type Props = { picker: ReactNode };
export const LocalLimitLesson = ({ picker }: Props) => (
  <LimitLesson picker={picker} defaults={DEFAULT_LOCAL_LIMIT} />
);
export const GlobalLimitLesson = ({ picker }: Props) => (
  <LimitLesson picker={picker} defaults={DEFAULT_GLOBAL_LIMIT} />
);

const LimitLesson = ({
  picker,
  defaults,
}: Props & { defaults: LimitConfig }) => {
  const [config, setConfig] = useState(defaults);
  const [draft, setDraft] = useState(config);
  // Reset any unsubmitted custom text, even when the applied count is unchanged.
  const [reset, setReset] = useState(0);
  const result = useDataFusionRun(config, buildLimitRun);
  const apply = (next: LimitConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  const local = config.kind === "local";
  return (
    <OperatorFrame
      picker={picker}
      operator={run.operator}
      run={run}
      title={
        local
          ? config.partitions === 3 && config.fetch === 2
            ? "Why can a limit of 2 return 6 rows?"
            : "How many rows can each partition return?"
          : "How do OFFSET and LIMIT cross batch boundaries?"
      }
      subtitle={
        local
          ? "Each partition has its own row count. Follow the lanes to see when each stops reading."
          : "One stream skips rows first, then returns up to the requested count in input order."
      }
      modelNote={`DataFusion ${run.version} · Explicit physical operator · Recorded batches and stream ends · Inferred row decisions · Illustrative timing`}
      onDefault={() => {
        setReset((n) => n + 1);
        apply(defaults);
      }}
      settings={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          {local ? (
            <SelectSetting
              label="Partitions"
              value={draft.partitions}
              options={[1, 2, 3, 4]}
              onChange={(v) => setDraft({ ...draft, partitions: Number(v) })}
            />
          ) : (
            <SelectSetting
              label="Skip (OFFSET)"
              value={draft.skip}
              options={Array.from({ length: 25 }, (_, i) => i)}
              onChange={(v) => setDraft({ ...draft, skip: Number(v) })}
            />
          )}
          <FetchSetting
            key={reset}
            value={draft.fetch}
            allowAll={!local}
            allowZero
            onChange={(fetch) => setDraft({ ...draft, fetch })}
          />
          <button className="button secondary">Apply</button>
        </form>
      }
      guide={
        <>
          <h2>
            {local
              ? "A separate limit in every lane"
              : "One limit for the entire result"}
          </h2>
          <p>
            {local
              ? "In the default example, three partitions each return two rows. P1 needs two batches to do it. Try four partitions: P3 is empty. A local limit preserves partitioning and does not enforce a global cap."
              : "GlobalLimitExec requires a single input. With several partitions, another operator must gather or merge them first. In the default example, skip ID 7, return IDs 3 and 5 from B1, then ID 9 from B2."}
          </p>
          <h3>Read from bottom to top</h3>
          <p>
            Inspect an input or output with a click, Enter or Space. The box
            shows the most recent batch. Selected rows count as output only when
            their batch is returned. The operator preserves input order; it does
            not sort.
          </p>
          <h3>Where does reading stop?</h3>
          <p>
            Once a positive fetch is met, even exactly at a batch boundary, the
            limit releases its input. That does not prove another task was
            cancelled. With zero fetch the physical stream can still read before
            checking the count.
          </p>
          <h3>What was recorded?</h3>
          <p>
            Apply runs an explicit {run.operator} over a synthetic memory table.
            SQL LIMIT alone could be pushed into a different operator or
            optimized away. Batch reads, returns and ends are recorded. Row
            decisions and counter changes explain those polls. Lane spacing is
            illustrative, not worker timing.
          </p>
        </>
      }
      inspector={(time) => <Inspector run={run} time={time} />}
    >
      {(time, inspect) => <Scene run={run} time={time} inspect={inspect} />}
    </OperatorFrame>
  );
};
