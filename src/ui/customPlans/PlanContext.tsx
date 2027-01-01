import type { PhysicalRun } from "../../core/physical/playback.ts";
import type { UnaryRun } from "../../core/unaryPlan.ts";
import type {
  DatasetLearning,
  ResolvedInputs,
} from "../../planImport/contract.ts";

type Input = Extract<ResolvedInputs, { status: "available" }>;

// Catalog objectives describe the dataset. Only the bound tree determines
// what the viewer can actually follow in this particular submission.
export function planFocus(run: PhysicalRun | UnaryRun) {
  if ("root" in run) {
    const ops = run.stages.map((s) => s.node.op);
    const join = ops.find((op) => op.operator === "HashJoinExec");
    if (join)
      return join.mode === "CollectLeft"
        ? "Watch the join build one index shared by the probe partitions."
        : "Watch each probe partition use its own build index.";
    if (ops.some((op) => op.operator === "SortPreservingMergeExec"))
      return "Watch the merge choose the next row across ordered partitions.";
    if (ops.some((op) => op.operator === "SortExec"))
      return "Compare the input order with the rows returned by the sort.";
    if (
      ops.some((op) => op.operator === "RepartitionExec" && op.mode === "Hash")
    )
      return "Follow rows with the same key to the same destination.";
    if (
      ops.some(
        (op) => op.operator === "AggregateExec" && op.clustering === "Full",
      )
    )
      return "Watch a change of key close a group in the ordered input.";
    if (
      ops.some((op) => op.operator === "AggregateExec" && op.mode === "Final")
    )
      return "Watch the final aggregate combine partial states.";
    if (
      ops.some(
        (op) =>
          op.operator === "GlobalLimitExec" || op.operator === "LocalLimitExec",
      )
    )
      return "Compare the rows received and returned by the limit.";
  }
  if (
    run.stages.some(
      (s) => ("node" in s ? s.node.op.operator : s.operator) === "FilterExec",
    )
  )
    return "Compare the rows tested by the filter with the rows it returns.";
  return "Follow a source batch through to the result.";
}

export const LearningIntro = ({
  learning,
  focus,
}: {
  learning: DatasetLearning;
  focus: string;
}) => {
  return (
    <details className="cp-learning">
      <summary>
        <strong>{learning.focus}</strong> · {learning.description}
      </summary>
      <p>{focus}</p>
      <strong>Learning goals for this dataset</strong>
      <ul>
        {learning.objectives.map((text, i) => (
          <li key={i}>{text}</li>
        ))}
      </ul>
    </details>
  );
};

export const SourceLayout = ({ input }: { input: Input }) => {
  return (
    <>
      <h3>Source layout</h3>
      {input.tables.map(({ name, partitions }) => (
        <p key={name}>
          <strong>{name}</strong> ·{" "}
          {partitions
            .map(
              ({ batches }, p) =>
                `P${p}: ${batches.reduce((n, b) => n + b.length, 0).toLocaleString("en-US")} rows in ${batches.length} ${batches.length === 1 ? "batch" : "batches"}`,
            )
            .join(" · ")}
        </p>
      ))}
      <h3>Planned scans</h3>
      {input.scans.map((scan) => {
        const order = input.nodes?.find(
          (node) => node.path.join(".") === scan.path.join("."),
        )?.ordering;
        return (
          <p key={scan.path.join(".")}>
            <strong>{scan.table}</strong> ·{" "}
            {scan.partitions
              .map(
                ({ index, batches }) =>
                  `P${index}: ${batches.length} ${batches.length === 1 ? "batch" : "batches"}`,
              )
              .join(" · ")}{" "}
            ·{" "}
            {order
              ? `${order.scope === "global" ? "Global order" : "Order per partition"}: ${order.keys.map((k) => `${k.expression} ${k.descending ? "DESC" : "ASC"} NULLS ${k.nullsFirst ? "FIRST" : "LAST"}`).join(", ")}`
              : "No declared order"}
          </p>
        );
      })}
    </>
  );
};
