import { useState, type ReactNode } from "react";
import { lessonSnapshot } from "../../../core/lessonTrace.ts";
import {
  buildLimitRun,
  DEFAULT_GLOBAL_LIMIT,
  DEFAULT_LOCAL_LIMIT,
  type LimitConfig,
  type LimitRun,
} from "../../../core/limitRecording.ts";
import { limitMilestones } from "../../../core/streamMilestones.ts";
import { FetchSetting } from "../../common/FetchSetting.tsx";
import {
  DataTable,
  OperatorFrame,
  SelectSetting,
} from "../../common/OperatorFrame.tsx";
import { DataFusionStatus } from "../../common/DataFusionStatus.tsx";
import { useDataFusionRun } from "../../common/useDataFusionRun.ts";
import { LimitDiagram } from "./LimitDiagram.tsx";
import { limitDecision } from "./limitActivity.ts";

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
  const { lanes } = lessonSnapshot(run, time);
  const { kind, fetch, skip, partitions } = run.config;
  const local = kind === "local";
  const returned = lanes.reduce((n, l) => n + l.returned, 0);
  const read = lanes.reduce(
    (n, l, p) => n + run.supplied[p].slice(0, l.read).flat().length,
    0,
  );
  return (
    <article
      className="run-card operator-card sort-card"
      data-testid="limit-lesson"
    >
      <div className="run-title">
        <div>
          <h2>{local ? "Local limit" : "Global limit"}</h2>
          <span className="run-subtitle">
            {local
              ? `${partitions} ${partitions === 1 ? "partition" : "partitions"} · Fetch ${fetch} per partition`
              : `One stream · Skip ${skip} · ${fetch === null ? "All remaining rows" : `Fetch ${fetch}`}`}
          </span>
        </div>
        <button
          className="text-button"
          onClick={() => inspect(<Returned run={run} time={time} />)}
        >
          Returned rows <span aria-hidden="true">↗</span>
        </button>
      </div>
      <p
        className="merge-decision"
        aria-live="polite"
        data-testid="limit-decision"
      >
        {limitDecision(run, lanes, returned)}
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
        Selected rows are ready, not returned. Excluded rows were read but did
        not fit. Unrequested batches stay below the box.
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
  // Clear invalid custom text on Default, even if the count is unchanged.
  const [reset, setReset] = useState(0);
  const result = useDataFusionRun(config, buildLimitRun);
  if (!("run" in result))
    return <DataFusionStatus result={result} picker={picker} />;
  const { run } = result;
  const local = config.kind === "local";
  return (
    <OperatorFrame
      picker={picker}
      operator={run.operator}
      run={run}
      milestones={limitMilestones(run.events)}
      title={
        local
          ? config.partitions === 3 && config.fetch === 2
            ? "Why can a limit of 2 return 6 rows?"
            : "How many rows can each partition return?"
          : "How do OFFSET and LIMIT cross batch boundaries?"
      }
      subtitle={
        local
          ? "Each partition counts rows independently. Watch when each one stops reading."
          : "One stream skips rows first, then returns up to the requested count in input order."
      }
      modelNote={`DataFusion ${run.version} · Explicit physical operator · Recorded batches and stream ends · Inferred row decisions · Illustrative timing`}
      onDefault={() => {
        setReset((n) => n + 1);
        setConfig({ ...defaults });
      }}
      settings={
        <form onSubmit={(e) => e.preventDefault()}>
          {local ? (
            <SelectSetting
              label="Partitions"
              value={config.partitions}
              options={[1, 2, 3, 4]}
              onChange={(v) => setConfig({ ...config, partitions: Number(v) })}
            />
          ) : (
            <SelectSetting
              label="Skip (OFFSET)"
              value={config.skip}
              options={Array.from({ length: 25 }, (_, i) => i)}
              onChange={(v) => setConfig({ ...config, skip: Number(v) })}
            />
          )}
          <FetchSetting
            key={reset}
            value={config.fetch}
            allowAll={!local}
            allowZero
            onChange={(fetch) => setConfig({ ...config, fetch })}
          />
        </form>
      }
      guide={
        <>
          <h2>
            {local
              ? "A separate limit in every partition"
              : "One limit for the entire result"}
          </h2>
          <p>
            {local
              ? "In the default example, three partitions each return two rows. P1 needs two batches to do it. Try four partitions: P3 is empty. A local limit preserves partitioning and does not enforce a global cap."
              : "GlobalLimitExec requires a single input. With several partitions, another operator must gather or merge them first. In the default example, skip ID 7, return IDs 3 and 5 from B1, then ID 9 from B2."}
          </p>
          <h3>Which rows count?</h3>
          <p>
            {local
              ? "At 4.9u P1 has selected ID 12. The total changes from five to six when P1 returns it. Each partition stops independently."
              : "Set Skip to 4. The first batch accounts for three skips. The next batch supplies the last skip and two rows for the result."}{" "}
            The bars count skipped or returned rows, never pending selections.
          </p>
          <h3>Where does reading stop?</h3>
          <p>
            A positive fetch stops the stream even at an exact batch boundary.
            Fetch 0 can still read input: DataFusion checks it after polling and
            skipping. Inspect data shows every row, including unread ones.
          </p>
          <h3>What was recorded?</h3>
          <p>
            The lesson runs {run.operator} directly on synthetic data. Batch
            reads, returns and ends are recorded. Row decisions are inferred and
            timing is illustrative.
          </p>
        </>
      }
      inspector={(time) => <Inspector run={run} time={time} />}
    >
      {(time, inspect) => <Scene run={run} time={time} inspect={inspect} />}
    </OperatorFrame>
  );
};
