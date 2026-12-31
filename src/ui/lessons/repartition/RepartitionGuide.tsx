import { OUTPUT_BATCH_TARGET } from "../../../core/repartition.ts";
import type { RepartitionComparison } from "../../../core/repartition.ts";

export const RepartitionGuide = ({
  comparison,
}: {
  comparison: RepartitionComparison;
}) => {
  const allRows = comparison.inputs.flat().flatMap((b) => b.rows);
  return (
    <div className="repartition-guide">
      <h2>Reading the diagram</h2>
      <p>
        Each colored cell is one row, stacked vertically within its solid batch
        envelope. Dashed envelopes show unfinished assembly; hash-routing cells
        inside the operator are individual rows. Round-robin keeps the whole
        batch outlined. A, B and C are key values; batch labels identify their
        input stream. Click a batch to inspect its original row IDs.
      </p>
      <h3>Round-robin</h3>
      <p>
        Every input has its own cycle. With 2 inputs and 3 outputs, I0 routes to
        O0 → O1 → O2; I1 starts at O1 → O2 → O0. Whole input batches travel
        together. Equal batch counts only imply equal row totals when the
        batches are equally sized.
      </p>
      <h3>Hash by key</h3>
      <p>
        Rows with the same key go to the same output partition. Different keys
        can share a partition too. This example uses A→O0, B→O1 and C→O2. These
        buckets are illustrative and differ from DataFusion’s native hash
        values.
      </p>
      <h3>Why batches change</h3>
      <p>
        Small pieces assemble inside RepartitionExec, across all input streams.
        The output target is {OUTPUT_BATCH_TARGET} rows. Pieces larger than half
        the target may pass through unchanged; final partial batches flush when
        all inputs finish. Every row is kept, even if batch counts change.
      </p>
      <h3>This example</h3>
      <p>
        Each output has one buffer shared by all inputs. “Buffered” shows the
        rows still inside the operator against the target. Select a dashed
        fragment to inspect its row IDs. Sent labels describe the latest
        returned batch: a whole batch or piece, assembled rows, or an EOF tail
        after every input ends. The small input labels show actual destinations;
        Last marks an earlier batch. These cues follow the existing visual
        routing delay and add no simulation time. The six-row target is not a
        required output size.
      </p>
      <p>
        {comparison.totalRows} rows:{" "}
        {["A", "B", "C"]
          .map((key) => `${allRows.filter((r) => r.key === key).length} ${key}`)
          .join(", ")}
        . Small custom examples approximate the requested key proportions.
        Inputs arrive every two illustrative time units. Both modes use
        identical input to compare row distribution rather than speed.
      </p>
      <p>
        Finite unordered inputs, eager consumers, ample memory. Input ties
        follow input ID. DataFusion’s concurrent interleaving can differ.
        Filtering, spilling and order preservation are outside this lesson.
      </p>
      <a
        href="https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs"
        target="_blank"
        rel="noreferrer"
      >
        DataFusion 56 source ↗
      </a>
    </div>
  );
};
