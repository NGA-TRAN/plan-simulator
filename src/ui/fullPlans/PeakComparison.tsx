import { useId, type ReactNode } from "react";
import type { Plan } from "./PeakHourPage.tsx";
import { number } from "./PeakDiagram.tsx";

function takeaway(mixed: Plan, sorted: Plan) {
  const left = mixed.snapshot;
  const right = sorted.snapshot;
  if (mixed.player.finished && sorted.player.finished)
    return `Both plans returned the same ${left.stations} station results. The sorted plan could return some before its scan finished.`;
  if (!left.rides && !right.rides)
    return "Try 75% input. Which plan can return a station’s peak while the scan is still running?";
  if (
    left.step === mixed.run.milestones.firstHour &&
    right.step === sorted.run.milestones.firstHour
  )
    return `First completed station-hour counts: sorted returns ${right.hours} after reading ${number(right.rides)} rides. Mixed returns ${left.hours} after all ${number(left.rides)} rides.`;
  if (
    left.step === mixed.run.milestones.firstStation &&
    right.step === sorted.run.milestones.firstStation
  )
    return `Sorted returns its first ${right.stations} stations after reading ${number(right.rides)} rides. Mixed returns all ${left.stations} together after ${number(left.rides)} rides.`;
  if (left.rides !== right.rides)
    return "The scans have read different numbers of rides. Choose an input percentage to compare progress in whole batches.";
  const prefix = `Both scans have read ${number(left.rides)} rides. `;
  if (left.rides === mixed.run.inputProgress.totalRows)
    return (
      prefix +
      "Reading the last batch doesn’t finish the query. Choose Jump to milestone → All results to finish both plans."
    );
  if (right.hours > left.hours)
    return (
      prefix +
      `Sorted has completed ${number(right.hours)} hourly counts because a key change closes each group. Mixed is still counting.`
    );
  return (
    prefix +
    "In sorted ranges, a change of station or hour closes the previous count. A batch boundary alone doesn’t."
  );
}

export const peakMilestones = (station: number) => [
  {
    label: "First hourly counts",
    step: (run: Plan["run"]) => run.milestones.firstHour,
  },
  {
    label: "First station results",
    step: (run: Plan["run"]) => run.milestones.firstStation,
  },
  {
    label: `Station ${station} ready`,
    step: (run: Plan["run"]) => run.milestones.stationReady.get(station),
  },
  {
    label: "All results",
    step: (run: Plan["run"]) => run.milestones.complete,
  },
];

export const PeakComparison = ({
  mixed,
  sorted,
  station,
  toggleTracker,
}: {
  mixed: Plan;
  sorted: Plan;
  station: number;
  toggleTracker: ReactNode;
}) => {
  return (
    <ComparisonControls
      both={[mixed, sorted]}
      milestones={peakMilestones(station)}
      extra={toggleTracker}
      takeaway={takeaway(mixed, sorted)}
      note="Scans return whole batches and can pass the target. Open COUNT groups show retained state across partitions, not memory in bytes."
    />
  );
};

type Comparable = Pick<Plan["run"], "inputProgress" | "stops">;
type Playback<Run> = Pick<Plan, "player" | "setView"> & {
  run: Run;
  snapshot: { step: number };
};
type Milestone<Run> = { label: string; step: (run: Run) => number | undefined };

export function jumpTo<Run extends Pick<Comparable, "stops">>(
  plans: Playback<Run>[],
  stepFor: Milestone<Run>["step"],
) {
  for (const { run, player, setView } of plans) {
    const step = stepFor(run);
    if (step === undefined) continue;
    player.seek(run.stops[step]);
    // Reveal the work once, without changing the user's follow setting.
    setView((view) => ({ ...view, jump: view.jump + 1 }));
  }
}

export const MilestoneMenu = <Run extends Pick<Comparable, "stops">>({
  plans,
  milestones,
}: {
  plans: Playback<Run>[];
  milestones: Milestone<Run>[];
}) => {
  const choices = milestones.filter(({ step }) =>
    plans.every(({ run }) => step(run) !== undefined),
  );
  return (
    <select
      aria-label={
        plans.length === 1 ? "Jump to milestone" : "Jump both to milestone"
      }
      value={choices.findIndex(({ step }) =>
        plans.every(({ run, snapshot }) => snapshot.step === step(run)),
      )}
      onChange={(e) => jumpTo(plans, choices[Number(e.target.value)].step)}
    >
      <option disabled value={-1}>
        Jump to milestone…
      </option>
      {choices.map(({ label }, i) => (
        <option key={label} value={i}>
          {label}
        </option>
      ))}
    </select>
  );
};

export const ComparisonControls = <Run extends Comparable>({
  both,
  milestones,
  extra,
  takeaway,
  note,
}: {
  both: Playback<Run>[];
  milestones: Milestone<Run>[];
  extra?: ReactNode;
  takeaway: string;
  note: string;
}) => {
  const hint = useId();
  const playing = both.some(({ player }) => player.playing);
  const finished = both.every(({ player }) => player.finished);
  const toggle = () => {
    for (const { player } of both) {
      if (playing) player.pause();
      else if (finished || !player.finished) player.togglePlay();
    }
  };
  return (
    <>
      <div className="fp-shared">
        <button className="button primary" onClick={toggle}>
          {playing ? "Pause both" : finished ? "Replay both" : "Play both"}
        </button>
        <button
          className="button secondary"
          onClick={() => jumpTo(both, () => 0)}
        >
          Reset both
        </button>
        <div
          className="fp-jumps"
          role="group"
          aria-label="Compare by input progress"
          aria-describedby={hint}
        >
          <strong>Input rows read:</strong>
          {[25, 50, 75, 100].map((percent) => (
            <button
              key={percent}
              aria-label={`${percent}% of input rows`}
              aria-pressed={both.every(
                ({ run, snapshot }) =>
                  snapshot.step === run.inputProgress.stepAt(percent),
              )}
              onClick={() =>
                jumpTo(both, (run) => run.inputProgress.stepAt(percent))
              }
            >
              {percent}%
            </button>
          ))}
        </div>
        <MilestoneMenu plans={both} milestones={milestones} />
        {extra}
      </div>
      <section className="fp-takeaway" aria-label="Streaming comparison">
        <strong>{takeaway}</strong>
        <p id={hint}>{note}</p>
      </section>
    </>
  );
};
