import { useId, useMemo, useRef, useState } from "react";
import type {
  FullPlanLayout,
  FullPlanLessonProps,
  FullPlanMetadata,
} from "../../fullPlans/contract.ts";
import catalog from "../../fullPlans/full-plans.manifest.json" with { type: "json" };
import original from "../../fullPlans/evidence/hourly-peak-join/original.txt?raw";
import ranges from "../../fullPlans/evidence/hourly-peak-join/ranges.txt?raw";
import {
  joinPreview,
  joinPreviewFrame,
  type BranchId,
  type JoinPreview,
} from "../../core/fullPlans/joinPreview.ts";
import { pipelineSnapshot } from "../../core/fullPlans/hourlyPeak.ts";
import { usePlayback } from "../common/usePlayback.ts";
import { initialView, type View } from "./PlanViewport.tsx";
import { ComparisonControls, MilestoneMenu } from "./PeakComparison.tsx";
import { number } from "./PeakDiagram.tsx";
import { PlanTransport } from "./PlanTransport.tsx";
import {
  CountGroups,
  PressureJumps,
  PressureSetting,
  pressureNote,
} from "./CountPressure.tsx";

export const joinSample = catalog.lessons.find(
  (s) => s.id === "bike-share-hourly-peak-join",
) as FullPlanMetadata<"bike-share-hourly-peak-join">;

function summary(run: JoinPreview) {
  const labels: Record<BranchId, string> = {
    stations: "Stations",
    scan: "Rides",
    "hash-stations": "Repartition",
    "partial-count": "Partial COUNT",
    "hash-count": "Repartition",
    count: run.layout === "ranges" ? "Streaming COUNT" : "Final COUNT",
    trips: "Project",
    "hash-trips": "Repartition",
    join: "Hash join",
    max: "MAX",
    result: "Project",
  };
  const sequence = (branch?: "build" | "probe") =>
    run.outline
      .filter((entry) => entry.branch === branch)
      .reverse()
      .map(({ node }) => labels[node.id])
      .join(" → ");
  return `${sequence("build")} + (${sequence("probe")}) → ${sequence()}`;
}

export function useJoinPlan(layout: FullPlanLayout) {
  const [pressure, setPressure] = useState(false);
  const run = useMemo(
    () => joinPreview(undefined, layout, { pressure }),
    [layout, pressure],
  );
  const player = usePlayback(run.duration, run);
  const frame = joinPreviewFrame(run, player.time);
  const [selected, select] = useState<BranchId>("join");
  const [view, setView] = useState<View>(() => ({
    ...initialView(true),
    zoom: 0.9,
  }));
  const workspace = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [fromTree, setFromTree] = useState(false);
  let step = 0;
  while (step + 1 < run.stops.length && run.stops[step + 1] <= player.time)
    step++;
  const counts = useMemo(
    () =>
      run.rides.pressure ? pipelineSnapshot(run.rides, step).nodes : undefined,
    [run, step],
  );
  const seek = (time: number) => {
    player.seek(time);
    setView((prev) => ({ ...prev, jump: prev.jump + 1 }));
    const el = workspace.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight / 2)
      el.scrollIntoView({ block: "start" });
  };
  return {
    run,
    setPressure,
    player,
    frame,
    selected,
    select,
    view,
    setView,
    focused,
    setFocused,
    fromTree,
    setFromTree,
    snapshot: { step, counts },
    seek,
    workspace,
  };
}
export type JoinPlan = ReturnType<typeof useJoinPlan>;

const milestones = [
  { label: "First hourly counts", time: (run: JoinPreview) => run.firstHour },
  { label: "First match", time: (run: JoinPreview) => run.firstMatch },
  {
    label: "First batch to MAX",
    time: (run: JoinPreview) => run.firstReturn + run.transfer / 2,
  },
  {
    label: "First station results",
    time: (run: JoinPreview) => run.firstStation,
  },
  { label: "All results", time: (run: JoinPreview) => run.duration },
].map(({ label, time }) => ({
  label,
  step: (run: JoinPreview) => run.stops.indexOf(time(run)),
}));

export const JoinComparison = ({
  mixed,
  sorted,
}: {
  mixed: JoinPlan;
  sorted: JoinPlan;
}) => {
  const a = mixed.frame,
    b = sorted.frame;
  const takeaway =
    mixed.player.finished && sorted.player.finished
      ? "Both return the same 22 stations. MAX returns four batches on mixed input and eight on sorted ranges."
      : a.read === b.read && b.hours > a.hours
        ? `After ${number(b.read)} rides each: sorted has ${b.hours} completed counts and ${b.buffered} buffered matches. Mixed has ${a.hours} completed counts.${!a.returned && !b.returned ? " Neither join has returned rows to MAX yet." : ""}`
        : b.buffered && !b.returned
          ? "COUNT is streaming, but MAX is still waiting. The join has matches, not a full output batch."
          : "Compare at 75% input, then jump to the first batch to MAX. A match is not a returned batch.";
  return (
    <ComparisonControls
      both={[mixed, sorted]}
      takeaway={takeaway}
      milestones={milestones}
      note="Only rides count toward input progress. Both plans also read 24 stations. Steps illustrate execution, not elapsed time."
    />
  );
};

const QueryDetails = ({ run }: { run: JoinPreview }) => {
  const { settingsProfile: profile, sql, provenance } = joinSample;
  const mixed = run.layout === "original";
  return (
    <>
      <p>
        Bike share v1 · {joinSample.presetId} · DataFusion{" "}
        {provenance.dataFusionVersion}
      </p>
      <pre>{sql.text}</pre>
      <h3>{run.rides.data.label}</h3>
      <p>
        {mixed
          ? "The scan assigns 80 ride batches to four partitions. Stations start as one batch. Both branches repartition by station before joining."
          : "The station and ride ranges start at 1, 3, 9 and 16. Rides are ordered by station and hour. Both branches already agree on partition ownership."}
      </p>
      <h3>Settings</h3>
      <p>
        Target partitions: {profile.targetPartitions} · Batch size:{" "}
        {number(profile.batchSize)} · rangeLayout: {String(!mixed)} · Preview
        rows: {profile.previewRows}
      </p>
      <p className="fp-optimizer">
        Optimizer override:{" "}
        <code>
          hash_join_single_partition_threshold ={" "}
          {profile.optimizer.hash_join_single_partition_threshold}
        </code>
        . With this sample, zero gives a partitioned join instead of the default
        shared build. Other settings use Query Engine defaults.
      </p>
      <h3>Native physical plan</h3>
      {run.rides.pressure && <p>{pressureNote}</p>}
      <pre>{mixed ? original : ranges}</pre>
      <p>
        Query Engine {provenance.packageVersion}. Operator timing and hash
        destinations are illustrative.
      </p>
    </>
  );
};

const Results = ({ frame }: { frame: JoinPlan["frame"] }) => (
  <>
    <p>
      {frame.results.length} stations returned so far. Stations 23 and 24 have
      no rides and do not match the inner join. Displayed by ID; SQL does not
      specify row order.
    </p>
    <table>
      <thead>
        <tr>
          <th>id</th>
          <th>name</th>
          <th>busiest_hour_trips</th>
        </tr>
      </thead>
      <tbody>
        {[...frame.results]
          .sort((a, b) => a.station - b.station)
          .map((row) => (
            <tr key={row.station}>
              <td>{row.station}</td>
              <td>{row.name}</td>
              <td>{number(row.trips)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  </>
);

export type PaneActions = {
  pause: () => void;
  expand?: () => void;
  onOpenInQueryEngine?: FullPlanLessonProps["onOpenInQueryEngine"];
};
export const JoinControls = ({
  plan,
  pause,
  expand,
  onOpenInQueryEngine,
}: PaneActions & { plan: JoinPlan }) => {
  const {
    run,
    frame,
    player,
    seek,
    snapshot: { step },
  } = plan;
  const { layout } = run;
  const dialog = useRef<HTMLDialogElement>(null);
  const [results, setResults] = useState(false);
  const title = useId();
  const open = (showResults: boolean) => {
    pause();
    setResults(showResults);
    dialog.current?.showModal();
  };
  const sample = joinSample;
  return (
    <>
      {expand && (
        <div className="fp-pane-title">
          <h2>{run.rides.data.label}</h2>
          <button className="button secondary" onClick={expand}>
            Expand
          </button>
        </div>
      )}
      <div className="fp-plan-line">
        <div role="group" aria-label="Plan summary">
          <strong>Plan: </strong>
          {summary(run)}
        </div>
        <div className="fp-query-actions">
          <button className="text-button" onClick={() => open(false)}>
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
      </div>
      <PlanTransport
        player={player}
        step={step}
        end={run.stops.length - 1}
        seek={(i) => player.seek(run.stops[i])}
      />
      <div className="fp-summary" aria-label="Join progress">
        <section>
          <strong>{number(frame.read)}</strong> / {number(sample.rideCount)}{" "}
          rides read · <strong>{frame.hours}</strong> hourly counts ·{" "}
          <strong>{frame.results.length}</strong> stations ready
          <br />
          <strong>{frame.matched}</strong> matched ·{" "}
          <strong>{frame.buffered}</strong> buffered ·{" "}
          <strong>{frame.returned}</strong> returned to MAX
          {plan.snapshot.counts && <CountGroups nodes={plan.snapshot.counts} />}
        </section>
        <div className="fp-jumps">
          {!expand && (
            <>
              <button onClick={() => seek(run.firstMatch)}>First match</button>
              <button onClick={() => seek(run.firstReturn + run.transfer / 2)}>
                First batch to MAX
              </button>
              <MilestoneMenu plans={[plan]} milestones={milestones} />
            </>
          )}
          <button onClick={() => open(true)}>View results</button>
        </div>
        {layout === "original" && (
          <PressureSetting
            pressure={run.rides.pressure}
            onChange={(enabled) => {
              player.seek(0);
              plan.setPressure(enabled);
              if (!plan.focused)
                plan.setView((prev) => ({
                  ...prev,
                  top: undefined,
                  follow: true,
                }));
            }}
          />
        )}
      </div>
      <PressureJumps
        run={run.rides}
        seek={seek}
        explanation="Partial COUNT flushes after each batch. Final COUNT still waits for all contributions before sending hourly counts to the join."
      />
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="fp-heading">
          <h2 id={title}>{results ? "Station results" : "SQL & plan"}</h2>
          <button
            className="button secondary"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <div className="fp-dialog-body">
          {results ? <Results frame={frame} /> : <QueryDetails run={run} />}
        </div>
      </dialog>
    </>
  );
};
