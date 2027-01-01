export const SortMergeJoinGuide = ({
  sql,
  probeSide,
}: {
  sql: string;
  probeSide: "left" | "right";
}) => (
  <>
    <h2>Two cursors on sorted inputs</h2>
    <p>
      Read the diagram from bottom to top. Upstream hash repartitioning puts
      matching keys into the same partition, and upstream SortExec orders each
      partition in ASC NULLS FIRST order. Each SortMergeJoinExec partition then
      walks its left and right streams with two cursors.
    </p>
    <p>
      At each step the operator compares the active left key and right key. The
      smaller key cannot match any later row on the other side, so its cursor
      moves forward. When both keys are equal, the operator pairs the matching
      rows and emits completed output batches incrementally before reading the
      remaining input batches.
    </p>

    <h3>Duplicate keys and bounded buffering</h3>
    <p>
      Duplicate keys on both sides require every left row for a key to pair with
      every right row for that key. DataFusion designates one side as the
      streamed side and the other as the buffered side. In this configuration
      the {probeSide} side is streamed and the{" "}
      {probeSide === "left" ? "right" : "left"} side is buffered.
    </p>
    <p>
      In the default Inner join, partition P1 receives key 2 twice on both sides
      (L2a, L2b and R2a, R2b). The operator holds [R2a, R2b] in its key buffer
      while the left cursor visits L2a and then L2b, emitting four pairs. Once
      the streamed cursor passes key 2, the operator releases that buffer.
    </p>

    <h3>Outer joins, semi joins, and NULL keys</h3>
    <p>
      Inner joins drop unmatched rows. Left, Right, and Full outer joins emit
      unmatched rows padded with NULLs on the missing side. For a Right join,
      DataFusion streams the right input and buffers the left input so right
      input order stays intact. LeftSemi and LeftAnti use DataFusion’s bitwise
      merge stream, keeping or dropping each left row at most once without
      multiplying duplicates from the right side.
    </p>
    <p>
      SortExec places NULL keys first in ASC NULLS FIRST order. Under standard
      SQL equality (=), NULL keys never match, so Ln and Rn stay separate. Under
      IS NOT DISTINCT FROM, DataFusion enables NullsEqual and pairs NULL with
      NULL.
    </p>

    <h3>Comparison with HashJoinExec</h3>
    <p>
      HashJoinExec builds a hash table over its entire build input before
      emitting any probe output. SortMergeJoinExec requires pre-sorted inputs
      from upstream SortExec nodes, then streams output as matching key groups
      resolve and buffers only the current matching key group. When inputs are
      already sorted or when memory is tight, sort-merge join avoids holding a
      full hash table in memory and can spill buffered key groups to disk.
    </p>

    <h3>Recorded execution details</h3>
    <p>
      <code>{sql}</code>
    </p>
    <p>
      DataFusion 56.0.0 runs this query in the browser with{" "}
      <code>datafusion.optimizer.prefer_hash_join = false</code>. Sorted input
      batches, output batches, and stream ends come directly from the recorded
      run. The cursor pointers, comparison badges, and key buffer labels explain
      those recorded batches and do not measure native memory bytes or elapsed
      CPU time.
    </p>
  </>
);
