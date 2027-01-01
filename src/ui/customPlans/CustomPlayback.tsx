import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  unaryFrame,
  type BoundSource,
  type UnaryRun,
} from "../../core/unaryPlan.ts";
import type { DatasetLearning } from "../../planImport/contract.ts";
import { InspectIcon } from "../common/Inspection.tsx";
import { usePlayback } from "../common/usePlayback.ts";
import { jumpTo, MilestoneMenu } from "../fullPlans/PeakComparison.tsx";
import { PlanFocus } from "../fullPlans/PeakFocus.tsx";
import {
  PlanTransport,
  useReducedMotion,
} from "../fullPlans/PlanTransport.tsx";
import { initialView } from "../fullPlans/PlanViewport.tsx";
import { usePlanInspector } from "../fullPlans/usePlanInspector.tsx";
import { RowTable } from "./Batches.tsx";
import { LearningIntro, planFocus } from "./PlanContext.tsx";
import { OperatorScene } from "./OperatorScene.tsx";
import { Overview } from "./Overview.tsx";
import { describePlan, rows } from "./presentation.ts";
import {
  physicalFrame,
  preparePhysicalPlan,
  type PhysicalRun,
} from "../../core/physical/playback.ts";
import { PhysicalTable } from "./PhysicalBatch.tsx";
import { PhysicalOperator } from "./PhysicalScene.tsx";
import { PhysicalOverview } from "./PhysicalOverview.tsx";
import { describePhysical, pressureChoices } from "./physicalPresentation.ts";

const pressureHelp =
  "Changing pressure restarts playback. Selected partial aggregates flush their states after each nonempty batch in this simulation.";

type Props = {
  learning?: DatasetLearning;
  active: boolean;
  navigationRequestId: string;
} & (
  { run: UnaryRun; source: BoundSource } | { run: PhysicalRun; source?: never }
);

export const CustomPlayback = ({
  run: original,
  source,
  learning,
  active,
  navigationRequestId,
}: Props) => {
  const pressureHint = useId();
  const eligible = useMemo(
    () => ("root" in original ? pressureChoices(original) : []),
    [original],
  );
  const [scenario, setScenario] = useState<{
    selection: string;
    run: PhysicalRun;
  }>();
  const [failure, setFailure] = useState("");
  const run = scenario?.run ?? original;
  const player = usePlayback(run.duration, run);
  function changePressure(selection: string) {
    if (!("root" in original)) return;
    player.seek(0);
    setFailure("");
    if (!selection) return setScenario(undefined);
    try {
      const ids = selection === "all" ? eligible.map((s) => s.id) : [selection];
      setScenario({
        selection,
        run: preparePhysicalPlan(
          { root: original.root.node, batchSize: original.batchSize },
          ids,
        ),
      });
    } catch (error) {
      setScenario(undefined);
      setFailure(
        `Pressure scenario unavailable: ${error instanceof Error ? error.message : "unsupported playback"}. Showing the original simulation.`,
      );
    }
  }
  const { pause, time } = player;
  const visit = useRef(navigationRequestId);
  useLayoutEffect(() => {
    if (!active || visit.current !== navigationRequestId) pause();
    if (active) visit.current = navigationRequestId;
  }, [active, navigationRequestId, pause]);
  const reduced = useReducedMotion();
  const { open, dialog } = usePlanInspector(pause, active);
  const [focused, setFocused] = useState(false);
  const [restoreFocus, setRestoreFocus] = useState(false);
  const [restoreTree, setRestoreTree] = useState(false);
  const plan = useMemo(
    () =>
      "root" in run
        ? { physical: true as const, run, description: describePhysical(run) }
        : { physical: false as const, run, description: describePlan(run) },
    [run],
  );
  const [view, setView] = useState(() => ({
    ...initialView(true),
    zoom: plan.physical
      ? Math.min(1, Math.max(0.75, 950 / plan.description.width))
      : 1,
  }));
  const [selected, select] = useState(() =>
    plan.physical
      ? plan.description.nodes.find((n) => n.op === "DataSourceExec")!.id
      : "0",
  );
  const scene = useMemo(
    () =>
      plan.physical
        ? { ...plan, frame: physicalFrame(plan.run, time), time, open, reduced }
        : { ...plan, frame: unaryFrame(plan.run, time), open, reduced },
    [plan, time, open, reduced],
  );
  const { description, frame } = scene;
  const focusHint = useMemo(() => planFocus(run), [run]);
  const next = run.stops.findIndex((t) => t > time);
  const end = run.stops.length - 1;
  const step = next === -1 ? end : next - 1;
  const plans = [{ run, player, setView, snapshot: { step } }];
  const firstResult = description.milestones.find((m) => m.firstResult);
  const pressureFlush = description.milestones.find((m) => m.pressureFlush);
  const node = description.nodes[Number(selected)];
  const focus = (id: string, tree = false) => {
    select(id);
    setRestoreTree(tree);
    setFocused(true);
  };
  const back = () => {
    setRestoreFocus(true);
    setFocused(false);
  };
  const resultCount = frame.results.reduce(
    (total, part) => total + part.reduce((n, b) => n + b.rows.length, 0),
    0,
  );
  const inspectResults = () =>
    scene.physical
      ? open(
          "Results received",
          <>
            <p>
              {rows(resultCount)} · {frame.done ? "Complete" : "So far"}
            </p>
            {scene.frame.results.map((part, p) => (
              <section key={p}>
                <h3>
                  P{p} · {part.length} {part.length === 1 ? "batch" : "batches"}
                </h3>
                <PhysicalTable
                  schema={scene.run.root.node.schema}
                  data={part.flatMap((b) => b.rows)}
                />
              </section>
            ))}
          </>,
        )
      : open(
          "Results received",
          <>
            <p>
              {rows(resultCount)} · {frame.done ? "Complete" : "So far"} ·
              Source row = partition : batch : row (zero-based)
            </p>
            {scene.frame.results.map((part, p) => (
              <section key={p}>
                <h3>
                  P{p} · {part.length} {part.length === 1 ? "batch" : "batches"}
                </h3>
                {part.map((b) => (
                  <div key={b.id}>
                    <p>{b.id}</p>
                    <RowTable
                      schema={scene.run.stages.at(-1)!.schema}
                      data={b.rows}
                    />
                  </div>
                ))}
              </section>
            ))}
          </>,
        );
  return (
    <section
      className={scene.physical ? "fp-pane cp-physical" : "fp-pane"}
      aria-label="Custom plan"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (focused && e.key === "Escape") back();
      }}
    >
      {learning && <LearningIntro learning={learning} focus={focusHint} />}
      {failure && <p role="alert">{failure}</p>}
      <PlanTransport
        player={player}
        step={step}
        end={end}
        seek={(index) => player.seek(run.stops[index])}
      />
      <div className="fp-summary">
        <div className="fp-jumps">
          <MilestoneMenu plans={plans} milestones={description.milestones} />
          {pressureFlush && (
            <button onClick={() => jumpTo(plans, pressureFlush.step)}>
              Pressure flush
            </button>
          )}
          {firstResult && (
            <button onClick={() => jumpTo(plans, firstResult.step)}>
              First result
            </button>
          )}
        </div>
        {eligible.length > 0 && (
          <div className="cp-pressure-control" title={pressureHelp}>
            {eligible.length === 1 ? (
              <label className="fp-follow fp-pressure">
                <input
                  type="checkbox"
                  aria-describedby={pressureHint}
                  checked={!!scenario}
                  onChange={(e) =>
                    changePressure(e.target.checked ? "all" : "")
                  }
                />
                Memory pressure on partial aggregates
              </label>
            ) : (
              <label className="cp-pressure">
                Memory pressure on partial aggregates{" "}
                <select
                  aria-describedby={pressureHint}
                  value={scenario?.selection ?? ""}
                  onChange={(e) => changePressure(e.target.value)}
                >
                  <option value="">Off</option>
                  {eligible.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                  <option value="all">All eligible partial aggregates</option>
                </select>
              </label>
            )}
            <span hidden id={pressureHint}>
              {pressureHelp}
            </span>
          </div>
        )}
        <strong>
          {rows(resultCount)} received{frame.done ? " · Complete" : ""}
        </strong>
        <button
          className="button secondary"
          disabled={!frame.done && !frame.results.some((part) => part.length)}
          onClick={inspectResults}
        >
          <InspectIcon /> Inspect results
        </button>
      </div>
      <div className="fp-workspace">
        {focused ? (
          <PlanFocus
            node={node}
            zoomView={{ view, setView }}
            detail={node.detail}
            explanation={node.explanation}
            back={back}
            switchOperator={select}
            options={description.outline.map(({ node: n }) => ({
              id: n.id,
              label: `${Number(n.id) + 1}. ${n.op} · ${n.detail}`,
            }))}
          >
            {scene.physical ? (
              <PhysicalOperator
                stage={scene.run.stages[Number(selected)]}
                time={time}
                batchSize={run.batchSize}
                open={open}
                reduced={reduced}
              />
            ) : (
              <OperatorScene {...scene} source={source!} i={Number(selected)} />
            )}
          </PlanFocus>
        ) : scene.physical ? (
          <PhysicalOverview
            {...scene}
            {...{
              selected,
              select,
              focus,
              restoreFocus,
              restoreTree,
              view,
              setView,
            }}
            comparing={false}
            batchSize={run.batchSize}
          />
        ) : (
          <Overview
            {...scene}
            {...{
              selected,
              select,
              focus,
              restoreFocus,
              restoreTree,
              view,
              setView,
            }}
            comparing={false}
          />
        )}
      </div>
      {dialog}
    </section>
  );
};
