import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  inspectStation,
  peakSnapshot,
  simulateHourlyPeak,
  type PeakEvent,
  type PeakNode,
  type PeakRun,
} from "../../core/fullPlans/hourlyPeak.ts";
import { peakFrame, peakPlayback } from "../../core/fullPlans/peakPlayback.ts";
import type {
  FullPlanLayout,
  FullPlanLessonProps,
  FullPlanMetadata,
} from "../../fullPlans/contract.ts";
import catalog from "../../fullPlans/full-plans.manifest.json" with { type: "json" };
import optimizerDefaults from "../../fullPlans/evidence/hourly-peak/optimizer-defaults.json" with { type: "json" };
import original from "../../fullPlans/evidence/hourly-peak/original.txt?raw";
import ranges from "../../fullPlans/evidence/hourly-peak/ranges.txt?raw";
import { MOTION } from "../../presentation/motion.ts";
import { usePlayback } from "../common/usePlayback.ts";
import {
  initialView,
  number,
  rowCount,
  shortMode,
  PeakDiagram,
  type Inspect,
} from "./PeakDiagram.tsx";
import { PeakFocus } from "./PeakFocus.tsx";
import { PeakComparison } from "./PeakComparison.tsx";
import { ScanPlanning } from "./ScanPlanning.tsx";

const sample = catalog.lessons.find(
  (s) => s.id === "bike-share-hourly-peak",
) as FullPlanMetadata;
const otherDefaults = Object.entries(optimizerDefaults).filter(
  ([name]) => !Object.hasOwn(sample.settingsProfile.optimizer, name),
);
const clock = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

function usePlan(layout: FullPlanLayout, pressure = false) {
  const run = useMemo(
    () => peakPlayback(simulateHourlyPeak(layout, { pressure })),
    [layout, pressure],
  );
  const player = usePlayback(run.duration, run);
  const frame = useMemo(() => peakFrame(run, player.time), [run, player.time]);
  const snapshot = useMemo(
    () => peakSnapshot(run, frame.step),
    [run, frame.step],
  );
  const [view, setView] = useState(() => initialView(layout === "original"));
  const [selected, select] = useState<PeakNode["id"]>("scan");
  const [focused, setFocused] = useState(false);
  return {
    run,
    frame,
    snapshot,
    player,
    view,
    setView,
    selected,
    select,
    focused,
    setFocused,
  };
}

function explain(node: PeakNode["id"], run: PeakRun) {
  const sorted = run.layout === "ranges";
  switch (node) {
    case "scan":
      return sorted
        ? `Each station belongs to one partition. Rides within a partition are sorted by station and hour. A batch holds up to ${number(run.data.sourceBatchRows)} rides.`
        : `Planning assigns ${run.scan.flat().length} existing RecordBatches to ${run.scan.length} scan partitions without a RepartitionExec. Any partition can still contain any station.`;
    case "partial-count":
      if (run.pressure)
        return "Simulated pressure: after each batch, emit the partial counts and clear the hash table. The next batch can recreate the same station and hour.";
      return "Each partition counts rides by station and hour. The same pair can return in any batch, so counts stay open until the input stream ends.";
    case "hash-count":
      if (run.pressure)
        return `Each output combines partial counts from all four inputs into batches of ${number(run.batchSize)} rows. The last input to finish releases the remainder.`;
      return "Send partial counts for the same station and hour to one partition. Different hours for the same station can still go to different partitions.";
    case "count":
      return sorted
        ? "A change of station or hour closes the previous count. A batch boundary alone does not. End of input closes the final group."
        : "Add all partial counts for each station and hour before looking for the largest count. Taking the maximum of partial counts would lose rides.";
    case "trips":
      return sorted
        ? "Name the count trips and drop the hour. The station order and range ownership survive."
        : "Name the count trips and drop the hour. This does not bring the different hours of a station back together.";
    case "partial-max":
      return "Each partition keeps its highest hourly count per station. Other partitions may have a higher count for that station.";
    case "hash-max":
      return "Route the local maxima by station alone. All candidates for one station now share a destination.";
    case "max":
      return sorted
        ? "MAX can finish a station when it receives the first completed count for another station, or its input stream ends. Seeing a new station at the scan is not enough."
        : "Take the largest of each station’s local maxima. There is now one answer per active station.";
    case "result":
      return "Return station_id and busiest_hour_trips. The answer is the largest count, not the time of day. The query does not promise output order.";
  }
}

const BatchTable = ({
  event,
  node,
  pending,
}: {
  event: PeakEvent;
  node: PeakNode;
  pending?: boolean;
}) => {
  const batch = event.output!;
  const { values, rows } = batch;
  const hourly = values[0].hour !== undefined;
  return (
    <>
      <p>
        {pending ? "Not yet read" : `Step ${event.step}`} · {node.op} · P
        {event.partition} · {rowCount(rows)}
      </p>
      {event.node === "scan" && (
        <p>
          {"source" in batch &&
            `Input partition ${batch.source} → scan partition ${event.partition}. `}
          Contributions grouped within this batch, not final hourly counts.
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>station_id</th>
            {hourly && <th>start_hour</th>}
            <th>
              {node.op === "ProjectionExec"
                ? node.alias
                : node.id === "scan"
                  ? "Rides in batch"
                  : node.stage === "count"
                    ? "COUNT"
                    : "MAX"}
            </th>
          </tr>
        </thead>
        <tbody>
          {values.map((row, i) => (
            <tr key={i}>
              <td>{row.station}</td>
              {hourly && <td>{clock(row.hour!)}</td>}
              <td>{number(row.trips)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
};

const inputBatchCount = (run: PeakRun) =>
  run.data.sourceBatches.reduce((total, n) => total + n, 0);

function summaryLabel(node: PeakNode) {
  switch (node.op) {
    case "DataSourceExec":
      return "Scan";
    case "ProjectionExec":
      return "Project";
    case "RepartitionExec":
      return "Repartition";
    case "AggregateExec":
      if (node.clustering === "Full") return `Streaming ${node.fn}`;
      return `${node.mode === "Partial" ? "Partial" : "Final"} ${node.fn}`;
  }
}

const PlanSummary = ({ run }: { run: PeakRun }) => (
  <span className="fp-sequence" role="group" aria-label="Plan summary">
    {run.nodes.map((node, i) => (
      <Fragment key={node.id}>
        <span title={`${node.op} · ${shortMode(node)}`}>
          {i > 0 && " → "}
          {summaryLabel(node)}
        </span>
        {node.id === "trips" && <br />}
      </Fragment>
    ))}
  </span>
);

const QueryDetails = ({ run }: { run: PeakRun }) => (
  <>
    <p>
      Bike share v{sample.dataset.version} · {sample.presetId} · DataFusion{" "}
      {run.engineVersion}
    </p>
    <pre>{sample.sql.text}</pre>
    <h3>{run.data.label}</h3>
    <p>
      {inputBatchCount(run)} input batches · {number(run.data.sourceBatchRows)}{" "}
      rows per full batch
    </p>
    {run.data.rangeLayout && (
      <p>
        Station ranges start at {[1, ...run.data.cuts!].join(", ")}. The last
        batch in each range contains{" "}
        {run.data.lastBatchRows.map(number).join(" / ")} rides respectively.
      </p>
    )}
    <h3>Settings</h3>
    <p>
      Target partitions: {sample.settingsProfile.targetPartitions} · Batch size:{" "}
      {number(sample.settingsProfile.batchSize)} · rangeLayout:{" "}
      {String(run.data.rangeLayout)} · Preview rows:{" "}
      {sample.settingsProfile.previewRows}
    </p>
    <p className="fp-optimizer">
      Optimizer override:{" "}
      <code>
        subset_repartition_threshold ={" "}
        {sample.settingsProfile.optimizer.subset_repartition_threshold}
      </code>{" "}
      (default: {optimizerDefaults.subset_repartition_threshold}). Zero removes
      the minimum partition count for accepting a subset of the grouping keys.
    </p>
    <p>
      {run.data.rangeLayout
        ? "Partitioning by station_id alone keeps every (station_id, start_hour) group together. These four ranges also meet the default threshold."
        : "This setting has no effect on the mixed plan. The input is not partitioned by station, so DataFusion still needs two hash exchanges: first by station and hour, then by station."}
    </p>
    <details className="fp-defaults">
      <summary>Other optimizer defaults ({otherDefaults.length})</summary>
      <p>
        Query Engine exposes these DataFusion {run.engineVersion} settings. Not
        every setting affects this query.
      </p>
      <table>
        <thead>
          <tr>
            <th>datafusion.optimizer</th>
            <th>Default</th>
          </tr>
        </thead>
        <tbody>
          {otherDefaults.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">
                <code>{name}</code>
              </th>
              <td>{String(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
    <h3>Native physical plan</h3>
    {run.pressure && (
      <p>
        Simulated memory pressure affects only Partial COUNT in this lesson. It
        is not a Query Engine setting or a measured memory limit.
      </p>
    )}
    <pre>{run.layout === "ranges" ? ranges : original}</pre>
    <p>
      Plan from Query Engine {sample.provenance.packageVersion}. Batch timing,
      hash destinations and operator activity are illustrative. A batch travels
      to the next operator before work begins. Steps let you inspect the work
      and its results while other batches continue through the plan.
    </p>
  </>
);

type StationSelection = {
  station: number;
  follow: (station: number) => void;
  hour: number;
  chooseHour: (hour: number) => void;
};

const StationTracker = ({
  run,
  step,
  station,
  follow,
  hour,
  chooseHour,
  seek,
}: StationSelection & {
  run: PeakRun;
  step: number;
  seek: (step: number) => void;
}) => {
  const { peak, hours } = inspectStation(run, station, step);
  const { parts, trips } = hours[hour];
  const hourReady = run.events.find(
    (e) =>
      e.node === "count" &&
      e.output?.values.some(
        (row) => row.station === station && row.hour === hour,
      ),
  )?.step;
  const readyAt = run.milestones.stationReady.get(station);
  const scale = Math.max(1, ...hours.map((h) => h.trips ?? 0));
  const hasClosed = peak !== null || step === run.milestones.complete;
  const mixed = run.layout === "original";
  const countsClosed = hasClosed || (mixed && step >= run.milestones.firstHour);
  function detail() {
    if (mixed && parts.length > 4)
      return `${parts.length} partial counts · ${number(trips ?? parts.reduce((a, b) => a + b, 0))} rides${trips === null ? " so far" : ""}`;
    if (trips !== null)
      return `${parts.length > 1 ? parts.map(number).join(" + ") + " = " : ""}${number(trips)} rides`;
    if (countsClosed) return "No group for this hour";
    if (!parts.length) return "Waiting for counts";
    if (mixed) return `${parts.map(number).join(" + ")} · partial`;
    return `${number(parts.reduce((a, b) => a + b, 0))} read so far`;
  }
  function takeaway() {
    if (countsClosed && trips === null)
      return "No rides means no group. The query does not return a zero.";
    if (peak !== null)
      return `Station ${station} is complete. MAX picked the largest hourly count, not a winning hour.`;
    if (mixed && run.pressure && !countsClosed)
      return "The same station and hour can appear in several partial batches from one partition. Final COUNT adds every contribution.";
    if (mixed)
      return countsClosed
        ? "All hourly counts are complete. Now the local maxima must meet by station."
        : "Each partition counts independently. A station-hour total combines the partial counts for that pair across partitions.";
    if (step === run.milestones.firstStation) {
      const ready = [...run.milestones.stationReady]
        .filter(([, s]) => s === step)
        .map(([id]) => id);
      return `Stations ${ready.join(", ")} are ready. Station ${station} is still pending. Partitions can finish groups independently.`;
    }
    if (trips !== null)
      return "This hour is complete. MAX waits for a finished count from the next station or the end of its input stream.";
    return parts.length
      ? "The hour is open. The next batch can still contain rides for this hour."
      : "Watch for the next station or hour. A change of key closes the previous hourly count.";
  }
  return (
    <section className="fp-panel fp-tracker" aria-label="Station tracker">
      <div className="fp-heading">
        <h2>Follow a station</h2>
        <select
          aria-label="Follow station"
          value={station}
          onChange={(e) => follow(Number(e.target.value))}
        >
          {Array.from({ length: 24 }, (_, i) => (
            <option key={i} value={i + 1}>
              Station {i + 1}
            </option>
          ))}
        </select>
      </div>
      <div className="fp-tracker-body">
        <div className="fp-readout">
          <span>Hourly ride counts</span>
          <strong className={peak !== null ? "fp-ready" : ""}>
            {peak !== null
              ? `Peak ${number(peak)}`
              : hasClosed
                ? "No station result"
                : "Peak pending"}
          </strong>
        </div>
        <div className="fp-bars" role="group" aria-label="Select an hour">
          {hours.map((h, i) => (
            <button
              key={i}
              aria-label={`${clock(i)} · ${h.trips ?? (countsClosed ? "No group" : "Pending")}`}
              aria-pressed={i === hour}
              tabIndex={i === hour ? 0 : -1}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const next = (i + (e.key === "ArrowRight" ? 1 : 23)) % 24;
                chooseHour(next);
                const bars =
                  e.currentTarget.parentElement?.querySelectorAll("button");
                bars?.[next].focus();
              }}
              title={`${clock(i)} · ${h.trips ?? (countsClosed ? "No group" : "Pending")}`}
              onClick={() => chooseHour(i)}
            >
              {h.trips !== null && (
                <span style={{ height: `${(100 * h.trips) / scale}%` }} />
              )}
            </button>
          ))}
        </div>
        <div className="fp-ticks">
          {["00", "06", "12", "18", "23"].map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className="fp-hour" aria-live="polite">
          <b>{clock(hour)}</b> {detail()}
        </div>
        <p>{takeaway()}</p>
        <div className="fp-jumps">
          {hourReady !== undefined && (
            <button onClick={() => seek(hourReady)}>{clock(hour)} ready</button>
          )}
          <button onClick={() => seek(run.milestones.firstStation)}>
            First station results
          </button>
          {readyAt !== undefined && (
            <button onClick={() => seek(readyAt)}>
              Station {station} ready
            </button>
          )}
          <button onClick={() => seek(run.milestones.complete)}>
            All results
          </button>
        </div>
      </div>
    </section>
  );
};

type LessonProps = Omit<FullPlanLessonProps, "theme" | "id">;
export type Plan = ReturnType<typeof usePlan>;

const openGroups = (partitions: Plan["snapshot"]["nodes"][string]) =>
  number(partitions.reduce((total, p) => total + p.open.length, 0));

export const PeakHourLesson = ({
  active,
  layout,
  onLayoutChange,
  onOpenInQueryEngine,
  navigationRequestId,
}: LessonProps) => {
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);
  const [pressure, setPressure] = useState(false);
  const plans = {
    ranges: usePlan("ranges"),
    original: usePlan("original", pressure),
  };
  const [comparing, compare] = useState(false);
  const [tree, showTree] = useState<FullPlanLayout>();
  const [related, link] = useState<PeakNode["stage"]>();
  const [station, follow] = useState(1);
  const [hour, chooseHour] = useState(0);
  const [tracking, setTracking] = useState(false);
  const group = useId();
  const both = [plans.original, plans.ranges];
  const pauseMixed = plans.original.player.pause;
  const pauseRanges = plans.ranges.player.pause;
  const pause = useCallback(() => {
    pauseMixed();
    pauseRanges();
  }, [pauseMixed, pauseRanges]);
  const previous = useRef({ layout, navigationRequestId });
  // A host can change the layout without a click, or queue a request while
  // hidden. Never key the player state by either value.
  useLayoutEffect(() => {
    const request =
      active &&
      navigationRequestId !== undefined &&
      navigationRequestId !== previous.current.navigationRequestId;
    if (request) compare(false);
    if (request || !active || layout !== previous.current.layout) pause();
    if (active) previous.current = { layout, navigationRequestId };
  }, [active, navigationRequestId, layout, pause]);
  if (!active) return null;
  const single = (next: FullPlanLayout) => {
    pause();
    compare(false);
    if (next !== layout) onLayoutChange(next);
  };
  const tracker = { station, follow, hour, chooseHour };
  const toggleTracker = (
    <button
      className="text-button"
      aria-expanded={tracking}
      onClick={() => setTracking(!tracking)}
    >
      {tracking ? "Hide station tracker" : "Follow a station"}
    </button>
  );
  return (
    <div className="fp-shell">
      <div className={`fp-page${comparing ? " fp-compare" : ""}`}>
        <div className="fp-intro">
          <div>
            <h1>Peak hour counts</h1>
            <p>
              {comparing
                ? `Same SQL and ${number(sample.rideCount)} rides. Compare when results appear, not elapsed time.`
                : "Count rides by station and hour, then find each station’s highest count."}
            </p>
            <p>
              Execution is simulated from the DataFusion physical plan and
              operator behavior, not recorded from a query run.
            </p>
          </div>
          <div className="fp-layout-choice">
            {!comparing && (
              <>
                <strong>Data layout:</strong>
                <div
                  role="radiogroup"
                  aria-label="Data layout"
                  className="fp-layout"
                >
                  {both.map(({ run }) => (
                    <label key={run.layout}>
                      <input
                        type="radio"
                        name={group}
                        checked={layout === run.layout}
                        onChange={() => single(run.layout)}
                      />
                      {run.data.label}
                    </label>
                  ))}
                </div>
              </>
            )}
            <button
              className="button secondary"
              onClick={() => {
                pause();
                link(undefined);
                compare(!comparing);
              }}
            >
              {comparing ? "Single plan" : "Compare plans by layout"}
            </button>
          </div>
        </div>
        {comparing && (
          <PeakComparison
            mixed={plans.original}
            sorted={plans.ranges}
            station={station}
            toggleTracker={toggleTracker}
          />
        )}
        <div className="fp-plans">
          {(comparing ? both : [plans[layout]]).map((plan) => (
            <PlanPane
              key={plan.run.layout}
              plan={plan}
              treeOpen={tree === plan.run.layout}
              toggleTree={() =>
                showTree(tree === plan.run.layout ? undefined : plan.run.layout)
              }
              reduced={reduced}
              expand={comparing ? () => single(plan.run.layout) : undefined}
              related={comparing ? related : undefined}
              link={link}
              pause={pause}
              setPressure={setPressure}
              tracker={tracking ? tracker : undefined}
              toggleTracker={!comparing && toggleTracker}
              onOpenInQueryEngine={onOpenInQueryEngine}
            />
          ))}
        </div>
        <p className="fp-note">
          DataFusion {plans[layout].run.engineVersion} physical plan · Modeled
          batches and teaching steps, not recorded timing or worker activity.
        </p>
      </div>
    </div>
  );
};

const PlanPane = ({
  plan,
  treeOpen,
  toggleTree,
  reduced,
  expand,
  related,
  link,
  pause,
  setPressure,
  tracker,
  toggleTracker,
  onOpenInQueryEngine,
}: {
  plan: Plan;
  treeOpen: boolean;
  toggleTree: () => void;
  reduced: boolean;
  expand?: () => void;
  related?: PeakNode["stage"];
  link: (stage: PeakNode["stage"]) => void;
  pause: () => void;
  setPressure: (value: boolean) => void;
  tracker?: StationSelection;
  toggleTracker: ReactNode;
  onOpenInQueryEngine?: LessonProps["onOpenInQueryEngine"];
}) => {
  const { run, player, view, setView, selected, select, focused, setFocused } =
    plan;
  const { layout, pressure } = run;
  const { playing } = player;
  const end = run.milestones.complete;
  const { frame, snapshot } = plan;
  const { step } = frame;
  const seek = (next: number) => player.seek(run.stops[next]);
  const [restoreFocus, setRestoreFocus] = useState(false);
  const [fromTree, setFromTree] = useState(false);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<{ title: string; content: ReactNode }>();
  const open = (title: string, content: ReactNode) => {
    pause();
    setPanel({ title, content });
    dialog.current?.showModal();
  };
  const node = run.nodes.find((n) => n.id === selected)!;
  const inspect: Inspect = (event, pending) =>
    open(
      `RecordBatch ${event.output!.id}`,
      <BatchTable
        event={event}
        node={run.nodes.find((n) => n.id === event.node)!}
        pending={pending}
      />,
    );
  const selectNode = (id: PeakNode["id"]) => {
    select(id);
    if (expand) link(run.nodes.find((n) => n.id === id)!.stage);
  };
  const focus = (id: PeakNode["id"], tree = false) => {
    setFromTree(tree);
    selectNode(id);
    setFocused(true);
  };
  const back = () => {
    setRestoreFocus(true);
    setFocused(false);
  };
  const queryActions = (
    <div className="fp-query-actions">
      <button
        className="text-button"
        onClick={() => open("SQL & plan", <QueryDetails run={run} />)}
      >
        View SQL &amp; plan
      </button>
      {onOpenInQueryEngine && (
        <button
          className="text-button"
          onClick={() => {
            pause();
            onOpenInQueryEngine({
              version: 1,
              lessonId: sample.id,
              sampleVersion: sample.sampleVersion,
              datasetId: sample.dataset.id,
              datasetVersion: sample.dataset.version,
              presetId: sample.presetId,
              settingsProfileId: sample.settingsProfile.id,
              layout,
            });
          }}
        >
          Open in Query Engine
        </button>
      )}
    </div>
  );
  return (
    <section
      className="fp-pane"
      aria-label={run.data.label}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (focused && e.key === "Escape" && !dialog.current?.open) back();
      }}
    >
      {expand ? (
        <div className="fp-pane-title">
          <div>
            <h2>{run.data.label}</h2>
            <p>
              <PlanSummary run={run} />
            </p>
          </div>
          <button className="button secondary" onClick={expand}>
            Expand
          </button>
        </div>
      ) : (
        <div className="fp-plan-line">
          <div>
            <strong>Plan: </strong>
            <PlanSummary run={run} />
          </div>
          {queryActions}
        </div>
      )}
      <section className="fp-panel fp-transport" aria-label="Playback controls">
        <button className="button primary" onClick={player.togglePlay}>
          {playing ? "Pause" : player.finished ? "Replay" : "Play"}
        </button>
        <button className="button secondary" onClick={() => seek(0)}>
          Reset
        </button>
        <button
          className="button secondary"
          aria-label="Previous step"
          disabled={!step}
          onClick={() => seek(step - 1)}
        >
          ←
        </button>
        <button
          className="button secondary"
          aria-label="Next step"
          disabled={step === end}
          onClick={() => seek(step + 1)}
        >
          Next →
        </button>
        <div className="fp-seek">
          <input
            aria-label="Teaching step"
            type="range"
            min={0}
            max={end}
            value={step}
            onChange={(e) => seek(e.target.valueAsNumber)}
          />
          <output>
            Step {step} / {end}
          </output>
        </div>
        <select
          aria-label="Playback speed"
          value={player.speed}
          onChange={(e) => player.setSpeed(Number(e.target.value))}
        >
          {MOTION.playback.speeds.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </section>
      <div className="fp-summary">
        <section aria-label="Progress">
          <strong>
            {number(snapshot.rides)} / {number(run.inputProgress.totalRows)}
          </strong>{" "}
          rides read
          {expand ? (
            " · "
          ) : (
            <>
              {" · "}
              {inputBatchCount(run)} input batches ·{" "}
              {run.data.lastBatchRows.some(
                (rows) => rows < run.data.sourceBatchRows,
              ) && "up to "}
              {number(run.data.sourceBatchRows)} rows each
              <br />
            </>
          )}
          <strong>{snapshot.hours}</strong> completed hourly counts ·{" "}
          <strong>{snapshot.stations}</strong> stations ready
          <span className="fp-open-groups">
            Open COUNT groups:{" "}
            <strong>
              {layout === "original"
                ? `${openGroups(snapshot.nodes["partial-count"])} Partial · ${openGroups(snapshot.nodes.count)} Final`
                : openGroups(snapshot.nodes.count)}
            </strong>
          </span>
        </section>
        {layout === "original" && (
          <>
            {!focused && (
              <button
                className="text-button"
                onClick={() =>
                  open(
                    "How did two input partitions become four?",
                    <ScanPlanning run={run} />,
                  )
                }
              >
                How did two input partitions become four?
              </button>
            )}
            <details className="fp-what-if" open={pressure || undefined}>
              <summary>What if?{pressure && " · Pressure on"}</summary>
              <label className="fp-follow fp-pressure">
                <input
                  type="checkbox"
                  checked={pressure}
                  onChange={(e) => {
                    player.seek(0);
                    setPressure(e.target.checked);
                    if (!focused) {
                      setRestoreFocus(false);
                      setView((prev) => ({
                        ...prev,
                        top: undefined,
                        follow: true,
                      }));
                    }
                  }}
                />
                Simulate memory pressure
              </label>
              <p>
                When a Partial hash aggregate can’t grow its memory reservation,
                DataFusion can automatically emit partial states early. Here we
                assume this happens after every input batch for Partial COUNT.
                This is a teaching exercise, not an observed event or a Query
                Engine setting. Changing it resets only this plan.
              </p>
            </details>
          </>
        )}
        {toggleTracker}
        {expand && queryActions}
      </div>
      {run.pressure && (
        <div className="fp-exercise fp-jumps">
          <span>
            Teaching exercise: Partial COUNT flushes after each batch.
            Repartition buffers the rows until a batch fills or input ends.
          </span>
          <button
            onClick={() => seek(run.events.find((e) => e.pressureFlush)!.step)}
          >
            First flush
          </button>
          <button
            onClick={() => {
              // The next routing round starts just after this return.
              // Stop with the first full batch clear of the operator edge.
              const first = run.events.find(
                (e) =>
                  e.node === "hash-count" && e.output?.rows === run.batchSize,
              )!;
              player.seek((first.at + first.until) / 2);
            }}
          >
            First full batch
          </button>
        </div>
      )}
      <div className="fp-workspace">
        {focused ? (
          <PeakFocus
            key={layout}
            {...{ run, node, frame, snapshot, inspect, open, back, reduced }}
            switchOperator={(id) => {
              selectNode(id);
              setView((prev) => ({ ...prev, follow: false }));
            }}
            explanation={explain(selected, run)}
          />
        ) : (
          <PeakDiagram
            key={`${layout}-${run.pressure}`}
            run={run}
            frame={frame}
            reduced={reduced}
            snapshot={snapshot}
            view={view}
            setView={setView}
            selected={selected}
            select={selectNode}
            treeOpen={treeOpen}
            toggleTree={toggleTree}
            comparing={!!expand}
            related={related}
            focus={focus}
            restoreFocus={restoreFocus}
            restoreTree={fromTree}
            inspect={inspect}
          />
        )}
        {tracker && <StationTracker {...{ run, step, seek }} {...tracker} />}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setPanel(undefined)}
      >
        <div className="fp-heading">
          <h2 id={titleId}>{panel?.title}</h2>
          <button
            className="button secondary"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <div className="fp-dialog-body">{panel?.content}</div>
      </dialog>
    </section>
  );
};
