import { planOutline } from "../../core/fullPlans/planOutline.ts";
import { physicalMilestones } from "../../core/physical/milestones.ts";
import type { IntegerOperand, Stage } from "../../core/physical/types.ts";
import {
  supportsPressure,
  type PhysicalRun,
} from "../../core/physical/playback.ts";
import { routingHeight } from "../fullPlans/PeakDiagram.tsx";

export function pressureChoices(run: PhysicalRun) {
  const choices = run.stages
    .flatMap(({ node }) => {
      const { op, id, schema } = node;
      if (op.operator !== "AggregateExec" || !supportsPressure(node)) return [];
      const keys = schema.slice(0, op.keys.length).map((f) => f.name);
      const label = `${op.measures.map((m) => m.fn).join(", ")} by ${keys.join(", ")}`;
      return [{ id, label, node }];
    })
    .reverse();
  return choices.map(({ id, label, node }) => {
    // Identically grouped aggregates can occur on opposite sides of a join.
    if (choices.filter((c) => c.label === label).length === 1)
      return { id, label };
    const branch: string[] = [];
    let parent = run.root.node;
    for (const index of node.path) {
      if (parent.op.operator === "HashJoinExec")
        branch.push(index === 0 ? "Build" : "Probe");
      parent = parent.children[index];
    }
    return { id, label: [...branch, label].join(" · ") };
  });
}

function describe({
  node: { op, schema, partitions },
  children,
  pressure,
}: Stage) {
  const names = (slots: number[]) =>
    slots.map((i) => children[0].node.schema[i].name).join(", ");
  const fetch = "fetch" in op && op.fetch != null ? ` · fetch ${op.fetch}` : "";
  switch (op.operator) {
    case "DataSourceExec":
      return {
        name: "Scan",
        detail: `${op.table} · ${schema.map((f) => f.name).join(", ")}${fetch}`,
        explanation:
          op.fetch === undefined
            ? "Read each assigned source batch in order. Split large batches at the batch target and keep each tail separate."
            : `Return at most ${op.fetch} rows per partition. Assigned batches can remain unread.`,
      };
    case "FilterExec": {
      const condition = op.predicates
        .map(
          ({ slot, comparison, threshold }) =>
            `${names([slot])} ${comparison}${threshold === undefined ? "" : ` ${threshold}`}`,
        )
        .join(" AND ");
      return {
        name: "Filter",
        detail: `${condition}${op.projection ? ` → ${names(op.projection) || "no columns"}` : ""}`,
        explanation:
          (op.predicates.length > 1
            ? "Every condition must be TRUE for a row to pass. "
            : "Only TRUE rows pass. ") +
          (op.projection
            ? op.projection.length
              ? `Keep ${names(op.projection)} from matching rows. `
              : "Keep the row count without any columns. "
            : "") +
          "Matches may wait in the output buffer until a batch is returned or the input ends.",
      };
    }
    case "ProjectionExec": {
      const operand = (arg: IntegerOperand) =>
        "slot" in arg ? names([arg.slot]) : String(arg.literal);
      const formulas = op.slots.flatMap((expr, i) => {
        if (typeof expr === "number") return [];
        const { left, binary, type } = expr;
        const formula = binary
          ? `${operand(left)} ${binary.op === "*" ? "×" : binary.op} ${operand(binary.right)}`
          : `CAST(${operand(left)} AS ${type})`;
        return [`${schema[i].name} = ${formula}`];
      });
      return {
        name: "Project",
        detail: schema.map((f) => f.name).join(", "),
        explanation: formulas.length
          ? `Compute ${formulas.join("; ")} for each row. Each input batch produces one output batch.`
          : "Reuse the selected columns in output order. Each input batch produces one output batch.",
      };
    }
    case "AggregateExec":
      if (!op.keys.length)
        return {
          name: "Aggregate",
          detail: `${op.mode} · ${op.measures.map((m) => m.fn).join(", ")} · no grouping keys`,
          explanation:
            op.mode === "Partial"
              ? "Each partition returns one state row, even if no input rows pass."
              : `${op.mode === "Final" ? "Merge partial states" : "Accumulate all rows"} into one result. With no input rows, COUNT is zero and SUM, MAX and AVG are NULL.`,
        };
      return {
        name: "Aggregate",
        detail: `${op.mode}${pressure ? " · pressure" : ""} · ${op.measures.map((m) => m.fn).join(", ")} by ${names(op.keys)}`,
        explanation: pressure
          ? "Assume the memory reservation cannot grow after each nonempty batch. Emit local states early and clear that partition’s hash table. The final aggregate merges repeated keys."
          : (op.mode === "Partial"
              ? "Accumulate local states without memory pressure. "
              : op.mode.startsWith("Final")
                ? "Merge partial states by key. "
                : "Compute grouped values in each partition. ") +
            (op.clustering === "None"
              ? "Keep groups until input ends."
              : op.clustering === "Full"
                ? "A new key completes the previous group."
                : "A change in the first key completes the previous cluster."),
      };
    case "RepartitionExec":
      return {
        name: "Repartition",
        detail: `${op.mode === "Hash" ? `Hash · ${names(op.keys)}` : "Round robin"} · ${children[0].node.partitions} → ${partitions}`,
        explanation:
          op.mode === "Hash"
            ? "Equal key tuples go to the same destination. Bucket numbers are illustrative. Each output assembles its own batches."
            : "Rotate whole input batches across destinations, with a separate cursor for each sender.",
      };
    case "HashJoinExec":
      return {
        name: "Join",
        detail: `${op.type} · ${op.mode} · ${names([op.buildKey])} = ${children[1].node.schema[op.probeKey].name}`,
        explanation: `${op.mode === "CollectLeft" ? "Build one shared index." : "Build a separate index per partition."} Probe matching keys. Only returned batches feed the next operator.${op.type === "Left" ? " Unmatched build rows are emitted after probing." : ""}`,
      };
    case "SortExec":
    case "SortPreservingMergeExec": {
      const merge = op.operator === "SortPreservingMergeExec";
      const order = op.keys
        .map(
          (k) =>
            `${names([k.slot])} ${k.descending ? "DESC" : "ASC"} NULLS ${k.nullsFirst ? "FIRST" : "LAST"}`,
        )
        .join(", ");
      return {
        name: merge ? "Merge" : "Sort",
        detail: `${order}${fetch}`,
        explanation: merge
          ? "Compare the next rows from each ordered input. Wait until each stream has a row or has ended."
          : op.inputOrdered
            ? "The input already provides this order. Forward the ordered batches."
            : op.fetch === undefined
              ? "Each partition buffers its rows and returns them in key order after its input ends."
              : `Keep the best ${op.fetch} candidates per partition and return them in key order after input ends.`,
      };
    }
    case "LocalLimitExec":
    case "GlobalLimitExec":
      return {
        name: "Limit",
        detail: `${op.operator === "LocalLimitExec" ? "Per partition" : `Skip ${op.skip}`}${fetch}`,
        explanation:
          op.operator === "LocalLimitExec"
            ? `Stop each input independently after ${op.fetch} rows.`
            : `Skip ${op.skip} rows across batches, then ${op.fetch === null ? "return the rest." : `return up to ${op.fetch} rows from this single stream.`}`,
      };
    case "CoalescePartitionsExec":
      return {
        name: "Gather",
        detail: `${children[0].node.partitions} inputs → 1 output${fetch}`,
        explanation:
          op.fetch === undefined
            ? "Forward one ready batch at a time, preserving each batch. Arrival order is illustrative, not a sort."
            : `Gather up to ${op.fetch} rows across all inputs. The last batch may be sliced. Arrival order is illustrative.`,
      };
  }
}

export function describePhysical(run: PhysicalRun) {
  const nodes = run.stages.map((stage) => {
    const {
      node: { id, op },
      children,
    } = stage;
    return {
      id,
      op: op.operator,
      stage,
      ...describe(stage),
      input:
        children.length === 2
          ? { build: children[0].node.id, probe: children[1].node.id }
          : (children[0]?.node.id ?? null),
    };
  });
  const outline = planOutline(nodes, run.root.node.id);
  const milestones = physicalMilestones(run).map(({ step, ...event }) => ({
    ...event,
    step: () => step,
  }));
  const first = (s: Stage) =>
    Math.min(...s.batches.map((b) => b[0]?.at ?? Infinity));
  const boxes = new Map<
    Stage,
    { x: number; y: number; width: number; height: number }
  >();
  let height = 0;
  function measure(stage: Stage): number {
    const width = Math.max(
      350,
      stage.node.partitions * 196,
      stage.children.reduce((n, c) => n + measure(c), 0),
    );
    const op = stage.node.op.operator;
    const h =
      op === "RepartitionExec"
        ? 138 + routingHeight
        : op === "HashJoinExec"
          ? 160 + routingHeight
          : op === "FilterExec"
            ? 138
            : 98;
    boxes.set(stage, { width, height: h, x: 0, y: 0 });
    return width;
  }
  const width = measure(run.root);
  // Move the viewport on a stage's first activity, not every time a new
  // batch passes. Concurrent pipelines otherwise bounce between ancestors.
  const starts = outline
    .flatMap(({ node: { stage, id } }) => {
      const firstInput = stage.updates.find((u) => u.side !== "build");
      const index = stage.updates.find((u) => u.phase === "Build index");
      return [index?.start, firstInput?.start, first(stage)].flatMap((at) =>
        at !== undefined && Number.isFinite(at) ? [{ at, id }] : [],
      );
    })
    .sort((a, b) => a.at - b.at || Number(b.id) - Number(a.id));
  function position(s: Stage, x: number, y: number, span: number) {
    const box = boxes.get(s)!;
    Object.assign(box, { x, y, width: span });
    height = Math.max(height, y + box.height + 16);
    const total = s.children.reduce((n, c) => n + boxes.get(c)!.width, 0);
    for (const c of s.children) {
      const w = (boxes.get(c)!.width * span) / total;
      position(c, x, y + box.height + 90, w);
      x += w;
    }
  }
  position(run.root, 0, 136, width);
  return { nodes, outline, milestones, width, height, boxes, starts };
}
export type PhysicalDescription = ReturnType<typeof describePhysical>;
