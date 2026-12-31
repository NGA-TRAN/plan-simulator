export const AggregateGuide = () => (
  <div className="repartition-guide">
    <h2>Three aggregation examples</h2>
    <p>
      Single reads one input partition and produces final results directly. It
      can group by more than one column. SinglePartitioned does the same
      independently for each partition. Every group must belong to just one
      partition.
    </p>
    <p>
      Choose Compare Inputs to see the same rows in different orders. By
      default, AggregateExec groups by (stationID, time). Each row is one ride
      and time is the hour of day. COUNT(*) counts rides per pair in every view.
    </p>
    <p>
      Sorted Input orders pairs by stationID, then time. Fully Clustered Input
      keeps identical pairs together without requiring sorted order. Partially
      Clustered Input (Partial([0])) keeps only stationID together: station 1
      can appear at 09:00, 10:00, then 09:00 again. At 4u it has three hours
      open; at 6u station 2 closes them all. With Unordered Input, every pair
      stays open until that partition ends.
    </p>
    <p>
      First output counts rows consumed across all inputs when the first batch
      leaves the operator. The counts come from DataFusion; input order, group
      lifetimes and timing are modeled. Partial clustering is an input property
      rather than the Partial aggregation stage.
    </p>
    <p>
      Pipeline streaming means completed groups can produce final values while
      input continues. Non-pipeline streaming means final values wait until the
      partition&apos;s input ends. In the connected plan, sorted Partial can
      stream even when ordinary hash loses the order and FinalPartitioned must
      wait. Stage labels describe each operator separately.
    </p>
    <p>
      Solid outlined containers are RecordBatches; colored cells inside them are
      rows. Partial states also travel in RecordBatches, with a state schema.
      Dashed containers show unfinished merge or batch assembly, and individual
      routing cells remain rows.
    </p>
    <h3>One connected Partial → Repartition → FinalPartitioned plan</h3>
    <p>
      Read from bottom to top. Every scenario uses the same 28 raw rows per
      input and nine shared keys, A–I. Unordered Partial builds a hash table;
      sorted Partial finishes groups at key changes. Color families identify
      output partitions and shades identify keys, consistently through every
      stage. Partial emits states, Repartition hashes each state by its group
      key, and FinalPartitioned merges the states it actually receives. Nothing
      is precomputed as a separate Final input fixture.
    </p>
    <p>
      The teaching hash mapping is A/D/G → P0, B/E/H → P1, C/F/I → P2. These
      bucket numbers are illustrative and differ from DataFusion’s hash
      function. Repartition preserves state fields and may assemble states into
      new batches; it does not aggregate them. Ordinary hash mixes arrival
      order, so Final waits until input ends. Preserve order keeps a separate
      queue for each input/output pair and merges the smallest head key. It must
      wait when a live input has no next key available. The little input queues
      show these waits; the sorted batch below them fills before it leaves.
      Final can then finish groups at key changes.
    </p>
    <p>
      Sorted means ascending A–I within each input, with that ordering declared
      to the operators. Three distinct keys per output make early final results
      visible at the default batch size. The final key in a partition still
      waits for EOF. The pressure exercise applies to unordered Partial; sorted
      scenarios use completed-group emission.
    </p>
    <p>
      Rows per batch also sets the exchange’s batch target in this lesson. Edge
      travel and tie order are deterministic teaching timing, with eager
      consumers and ample memory; this is not a native scheduler trace. Reset or
      a tab change restarts the selected example.
    </p>
    <h3>Reading the ordering comparisons</h3>
    <p>
      For letter keys, defaults are SUM and four rows per batch. Each input has
      28 rows in seven batches. The queue pauses briefly between batches, then
      moves smoothly into the operator. Changing batch size keeps the same input
      data.
    </p>
    <p>
      Rows stack vertically inside each batch and move upward. Each partition
      uses a different shade per key; sorted input goes light to dark. Clustered
      input uses dark, light, then medium, keeping each group contiguous.
      Unordered input revisits shades. Σ is the running sum; n is the count. AVG
      divides sum by count only when producing a final value.
    </p>
    <p>
      Inside the operator, values follow their key to its group. COUNT counts
      input rows; Final adds the partial counts. MAX keeps the largest value
      seen for each key, including when merging partial maxima. SUM adds values
      and AVG tracks both sum and count. Dashed rows mark groups just emitted.
      These highlights add no processing time; DataFusion updates accumulators
      in batches. Click a value chip to inspect its source rows.
    </p>
    <h3>Sorted and clustered groups can finish early</h3>
    <p>
      After a batch introduces a new key, earlier keys are complete and can
      leave. The last group stays open across batches until its boundary or end
      of input. One long group can delay all results. Clustered groups have the
      same completion guarantee without ascending key order (for example C, C,
      A, A, B, B). These fixtures arrive sorted or clustered; AggregateExec does
      not sort them.
    </p>
    <h3>One active group is a teaching view</h3>
    <p>
      Unordered input builds a hash table. Sorted and Clustered show the one
      unfinished group per partition after completed groups have left. This
      shows logical state rather than exact memory layout. DataFusion processes
      batches, can temporarily hold several completed groups, and may still use
      hashing. Its newer no-hash path is limited to supported fully clustered
      multi-column keys.
    </p>
    <p>
      Clustered here is an explicit contiguity assumption, checked by the model.
      The audited DataFusion planner derives clustering from declared ordering;
      it does not detect arbitrary contiguous input by looking at its values.
      Clustered does not claim a sorted output.
    </p>
    <h3>Single and Final still need complete groups</h3>
    <p>
      Single and Final require exactly one input partition. Single reads raw
      values. Final merges partial states. With multiple partitions,
      SinglePartitioned and FinalPartitioned require every complete key to be in
      one partition. Sorted input alone cannot guarantee that. The separate
      SinglePartitioned tab uses disjoint ranges of letters or stations. In the
      connected plan, hash routing establishes FinalPartitioned’s key ownership.
    </p>
    <h3>Partial can release unfinished states</h3>
    <p>
      Partial works independently in each partition; a key may occur in several
      inputs, so they share the same key colors. Sorted or clustered Partial
      releases completed local groups; unordered Partial can flush under
      pressure and later emit the same key again. These are intermediate states
      for Final to merge. The exercise is enabled by default in the connected
      plan and can be switched off. Each batch builds or updates the hash table
      before pressure emits its states and clears its groups. The table is
      reused for the next batch. We hold populated groups briefly so you can see
      them before emission. The two-group trigger and 0.8-unit hold are teaching
      assumptions rather than native memory settings or measured execution
      times.
    </p>
    <p>
      DataFusion can also skip ineffective partial grouping and convert incoming
      rows directly to states. That optimization, nulls, global aggregates and
      spilling are outside this lesson. Unordered Single/Final here keep a group
      table until EOF, with ample memory.
    </p>
    <h3>Why AVG needs both fields</h3>
    <p>
      For example, [10] and [20, 30, 40] produce states (count 1, sum 10) and
      (count 3, sum 90). Final returns 100 / 4 = 25. Averaging the two means
      would incorrectly return 20. Inspect data to see the contributions in this
      lesson’s fixture.
    </p>
    <p>
      Non-null finite values, eager consumption, synthetic time and batch
      spacing. These views compare when groups complete rather than query
      performance. Small output batches are valid; not every completed group
      must become its own batch.
    </p>
    <a
      href="https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/mod.rs"
      target="_blank"
      rel="noreferrer"
    >
      DataFusion 56 source ↗
    </a>
  </div>
);
