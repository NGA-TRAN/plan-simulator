import { planOutline } from "../../core/fullPlans/planOutline.ts";
import type { UnaryRun, unaryFrame } from "../../core/unaryPlan.ts";

export type Frame = ReturnType<typeof unaryFrame>;
type Stage = UnaryRun["stages"][number];
export const short = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
export const rows = (count: number) =>
  `${count} ${count === 1 ? "row" : "rows"}`;

function describe(stage: Stage, table: string) {
  switch (stage.operator) {
    case "DataSourceExec":
      return {
        name: "Scan",
        detail: `${table} · ${stage.schema.map((f) => f.name).join(", ")}`,
        explanation:
          "Each lane reads its assigned batches. A large batch is split at the batch target; its tail stays separate.",
      };
    case "FilterExec": {
      const { column, comparison, threshold } = stage.model.plan;
      return {
        name: "Filter",
        detail: `${column} ${comparison}${threshold === undefined ? "" : ` ${threshold}`}`,
        explanation:
          "Only TRUE rows pass. Matches can wait in the output buffer until a batch is returned or input ends.",
      };
    }
    case "ProjectionExec":
      return {
        name: "Project",
        detail: stage.model.plan.expressions
          .map((e) =>
            e.kind === "column" && e.input !== e.output
              ? `${e.input} → ${e.output}`
              : e.output,
          )
          .join(", "),
        explanation:
          "Reuse the input columns in the requested order and apply aliases. Each input batch produces one output batch.",
      };
  }
}

export function describePlan(run: UnaryRun) {
  const nodes = run.stages.map((stage, i) => ({
    id: String(i),
    input: i === 0 ? null : String(i - 1),
    op: stage.operator,
    ...describe(stage, run.table),
  }));
  const outline = planOutline(nodes, nodes.at(-1)!.id);
  const milestones: {
    label: string;
    step: () => number;
    firstResult?: boolean;
    pressureFlush?: boolean;
  }[] = [];
  function add(
    label: string,
    times: (number | undefined)[],
    { last = false, firstResult = false } = {},
  ) {
    const present = times.filter((t) => t !== undefined);
    const at = last ? Math.max(...present) : Math.min(...present);
    if (Number.isFinite(at)) {
      const index = run.stops.indexOf(at);
      milestones.push({ label, step: () => index, firstResult });
    }
  }
  add(
    "First scan batch",
    run.stages[0].output.batches.map((p) => p[0]?.at),
  );
  const filters = run.stages.filter((stage) => stage.operator === "FilterExec");
  filters.forEach((stage, i) => {
    const suffix = filters.length > 1 ? ` · Filter ${i + 1}` : "";
    add(
      "First match" + suffix,
      stage.model.run!.parts.map(
        (p) => p.evaluations.find((e) => e.matched)?.at,
      ),
    );
    add(
      "First filter output" + suffix,
      stage.output.batches.map((p) => p[0]?.at),
    );
    add(
      "Final flush" + suffix,
      stage.output.batches.map(
        (p, index) => p.find((b) => b.at === stage.input.endAt[index])?.at,
      ),
      { last: true },
    );
  });
  add(
    "First result",
    run.results.batches.map((p) => p.find((b) => b.rows.length)?.at),
    { firstResult: true },
  );
  if (run.results.endAt.some((at) => at < run.duration))
    add("First partition finished", run.results.endAt);
  add("All results", [run.duration]);
  milestones.sort((a, b) => a.step() - b.step());
  return { nodes, outline, milestones };
}

export type PlanDescription = ReturnType<typeof describePlan>;

export function laneState(stage: Frame["stages"][number], p: number) {
  if (stage.operator === "DataSourceExec") {
    const lane = stage.frame.lanes[p];
    return {
      ended: lane.ended,
      started: lane.read > 0,
      action: `${lane.read} / ${lane.inputs.length} ${lane.inputs.length === 1 ? "batch" : "batches"} read`,
      returned: lane.outputs.reduce((n, b) => n + b.rows!, 0),
    };
  }
  const snapshot = stage.frame.snapshot!;
  const working = stage.frame.working!.some((w) => w.partition === p);
  const batches = snapshot.outputs[p];
  const returned = batches.reduce((n, b) => n + b.rows.length, 0);
  if (stage.operator === "FilterExec") {
    const { matched, buffered, decisions } = stage.frame.snapshot!;
    return {
      ended: snapshot.ended[p],
      started: working || decisions[p].length > 0,
      action: working ? "Evaluating…" : `${matched[p]} matched`,
      returned,
      held: buffered[p].length,
    };
  }
  return {
    ended: snapshot.ended[p],
    started: working || batches.length > 0,
    action: working
      ? "Projecting…"
      : `${batches.length} ${batches.length === 1 ? "batch" : "batches"} projected`,
    returned,
  };
}
