# AggregateExec: groups, state and streaming

Status: implemented Aggregate lesson. It has three explicit
example tabs:

1. **Single**: exactly one input partition.
2. **SinglePartitioned**: two or three disjoint input partitions, with a separate
   color family per partition.
3. **Partial + Repartition + FinalPartitioned**: one connected plan at a time,
   with two or three overlapping inputs and three final partitions. Buttons
   select **Unordered input**, **Sorted input · ordinary hash**, or **Sorted
   input · preserve order**. All stages share a timeline and downstream input
   is built from actual upstream output events.

Single and SinglePartitioned default to **Group by → stationID, time**.
**Compare Inputs** shows Unordered Input, Sorted Input, Fully Clustered Input
and Partially Clustered Input. Selecting an input changes only the view;
the execution mode, grouping key and aggregation stay the same.
`AggregateExec` groups by both columns in every view; there is no separate
physical GroupBy node. `time` is an integer hour of day displayed as `HH:00`.
Partially clustered is an input guarantee, not a change to the grouping key
or aggregation mode. **Letter key** compares three orders of a single key.

## Input partitions and schemas

| Native mode | Input partitions | Reads | Emits |
| --- | --- | --- | --- |
| Single | Exactly one | Raw values | Final values |
| SinglePartitioned | Multiple; every complete group belongs to one partition | Raw values | Final values |
| Partial | One or many; the same key can appear in several partitions | Raw values | Mergeable states |
| Final | Exactly one | Partial states | Final values |
| FinalPartitioned | Multiple; every complete group belongs to one partition | Partial states | Final values |

The Single input control is fixed at one. SinglePartitioned and the connected
plan offer only two or three input partitions. Switching tabs resets playback;
the default button restores the current example. Native names remain visible
inside the operators. Sorting each input cannot repair a group split across
inputs to SinglePartitioned or FinalPartitioned.

AVG states contain **sum and count**; Final divides the combined sum by the combined
count, never averages independent averages. SUM states contain **sum only**.
Lineage/count information retained for teaching does not add fields to SUM's native
state schema. Partial output remains state even when a local group is complete.

COUNT counts non-null rows, not distinct values or lineage IDs. Final adds
the partial counts: states of 9 and 1 give 10, not 2. MAX keeps a single
maximum and merges by taking the larger value. It starts at the first value,
not zero: `max(-8, -3)` is `-3`. Each simulation models one function.

## Using a shared plan playhead

[`prepareAggregate(plan, input?)`](../../src/core/aggregatePlan.ts) accepts one
physical node: the exact mode above, function, grouping column names, partition
count (1–4) and declared order. It does not plan an exchange, rebalance inputs
or sort them. This is a host API; the standalone tabs keep their small fixtures.

- **Plan only:** `aggregateFrame(prepared, time)` returns the plan, with
  `snapshot` and `working` unknown. It does not start the standalone example.
- **Plan and data:** supply batches per partition, `endAt` per partition and
  `outputBatchSize` (1–8192, a model limit). A batch has a unique ID, partition,
  rows and commit time `at`. Optional `start` makes the batch visible as work
  during `[start, at)`. Optional `pressureAt` flushes an unordered Partial after
  that batch; no automatic pressure threshold applies. The host owns timing,
  transfers, and any mapping from local output IDs to graph IDs.
- Give each row a unique ID, lineage, and a stable nonempty string encoding the
  full key tuple. For `sorted`, the encoding must preserve ascending string
  order. Use `clustered` for declared complete-key contiguity without that
  assumption. A compressed non-null COUNT input can supply a positive integer
  `multiplicity`; otherwise each raw row counts once. Final reads typed states.
- Prepare once and call `aggregateFrame` with the shared time, including on
  rewind. `snapshot` contains open groups, outputs so far and per-partition
  completion. `prepared.run.events` retains batch boundaries. This is a
  deterministic model on a supplied schedule, not a recording of native polls.
  See [the host examples](../../tests/core/aggregatePlan.test.ts).

### Composite groups with `group_clustering_mode=Partial([0])`

For a shared plan with at least two keys, set `order: "clustered"` and
`groupClusteringMode: "Partial([0])"`. Supply both `row.key` (the full tuple)
and `row.clusterKey` (a stable nonempty string encoding just the first column).
The host supplies both encodings; the model never splits a key on a delimiter.
It rejects a full key mapped to different clusters or a cluster returning
after its run closed in the same partition.

For `(stationID, time)`, hours 9, 10, 9 for one station leave **two** groups
open. The next station closes both. After each nonempty batch all groups
before its last station are emitted in `outputBatchSize` slices, including
when multiple stations finish together. Empty batches change nothing. Local
EOF closes the last station. There is no ordering promise within a station.
Ownership for partitioned final values still applies to the **full tuple**.

This is independent of aggregation stage: Partial emits states, Single and
Final emit values. Groups and output rows retain `clusterKey` as host
metadata, not an extra accumulator field. This profile assumes ample memory;
`pressureAt` remains limited to unordered Partial. Other clustering subsets
are unsupported. Omitting `groupClusteringMode` keeps complete-key clustering
for `order: "clustered"`.

Open `/?lesson=aggregate-exec&example=stations` for the [comparison](../../src/ui/lessons/aggregate/AggregateScene.tsx).
Every order uses the same ten rides per input with stable IDs and the same
[synthetic schedule](../../src/core/stationExamples.ts): batches of 3, 2, 2
and 3 rows at 2u intervals, then EOF. P0 handles stations 1–3; P1 and P2
handle 4–6 and 7–9 starting one and two units later. The output target
(4 or 2) changes the slices, not the input or counts.

In the fully clustered input, `(2, 08:00)` appears twice together, followed
by `(3, 10:00)` and then `(2, 09:00)`: a station can return, but a closed pair
cannot. In partially clustered input the reverse holds: the same pair can
return until the station changes.

At 4u in Single, Unordered Input has five open groups, Sorted Input and Fully
Clustered Input one each, and Partially Clustered Input three (hours 9, 10 and 11 with counts 2, 2
and 1). At 6u station 2 closes those three. First output counts input rows
across partitions up to the first output event, independent of animation:
in Single, 10, 3, 3 and 7 respectively. Select an open group or a batch
to inspect its source IDs.

The browser measures the final values once per fixture using DataFusion WASM.
All 24 combinations of four orders, one to three partitions and target 2/4
matched locked native 56.0.0 result multisets (7, 14 or 21 groups). The native
example used matching session partition and batch targets, otherwise defaults,
the same non-null Int32 rows and `SELECT "stationID", "time", COUNT(*) AS agg FROM
rides GROUP BY "stationID", "time"`. This verifies values,
not optimizer choices or the modeled timing. See the separate boundary
comparison under Evidence and validation.

## Ordering contracts in the comparisons

| View | Input guarantee | Visible working state | Completion |
| --- | --- | --- | --- |
| Unordered | Keys may recur | One hash table per input partition | Single/Final wait for EOF in this ample-memory profile; Partial can flush states under pressure |
| Sorted | Complete keys are ascending and contiguous | One active group per partition | Earlier groups leave after a batch establishes their boundary |
| Fully clustered | Each complete key forms one contiguous run, without ascending order | One active group per partition | Same boundary rule; a closed group must never recur |
| Partially clustered | Only station is contiguous | All open hours for the current station | Station change or local EOF |

Clustered uses C…A…B (and F…D…E / I…G…H), whereas sorted uses A…B…C.
The model validates the claimed order across batches and rejects a returning
clustered key. Input sorting/clustering is fixture preparation, not work done by
AggregateExec. Empty grouped input emits no result; a single long group waits
until EOF. All views finish the last group at EOF.

The title badges describe final-value emission in these examples: **pipeline
streaming** for sorted/clustered groups that can finish while input continues,
and **non-pipeline streaming** for unordered final-value aggregation. Connected
plans label each stage separately: sorted Partial and both exchanges stream,
but only the order-preserving exchange supplies sorted states to a streaming
FinalPartitioned. Unordered Partial can pass states early under pressure.

**The active-group drawing is a logical teaching view, not a byte-level memory
claim.** DataFusion processes RecordBatches and may temporarily retain several
completed groups, output buffers and scratch space. After early emission, fully
contiguous input leaves one unfinished group. Showing one active row does not mean
DataFusion universally uses no hash table. At the newer audited revision, the
hash-free `GroupValuesClustered` path requires supported **multi-column** key types;
single-column keys such as this lesson's string key still use specialized grouping
structures. Partial clustering keeps multiple hours open within a station.

**Contiguity must be known, not guessed.** The newer source explicitly defines
full clustering independently of sort order. Its AggregateExec constructor still
derives the guarantee from input ordering metadata; it does not discover arbitrary
contiguous values at runtime or expose an independently settable clustering
property here. This lesson's unsorted Clustered run supplies a declared, validated
contiguity assumption. It is not presented as an automatically planned native path
for an unordered source. The model never fabricates ascending order metadata.

## Partial aggregation

Each input partition maintains its own accumulators. Shared key colors across
inputs make the need for later merging visible. With unordered input, the table
can contain several groups. **Memory pressure does not remove hash aggregation.**
In the audited native `PartialHashAggregateStream`, `handle_input_batch` first
aggregates the batch into its hash table, then checks the memory reservation.
If growth exceeds the budget, it materializes the accumulated states for emission,
clears the groups and continues with an empty table. A later batch can recreate
the same key, so Final must merge repeated states. This is distinct from the
separate optimization that skips ineffective Partial aggregation.

The optional pressure exercise follows that build → emit → clear → rebuild cycle
after a batch leaves two or more groups. Populated tables are highlighted before
flushing; an emptied table says it is ready for input. A **0.8 synthetic-unit
hold** makes the populated groups observable before emission (shortened when
necessary to precede the next input/EOF). Native build and flush may occur in one
poll; this hold is not measured processing time. The group trigger is synthetic,
not a DataFusion group limit or byte measurement. Downstream arrivals follow the
delayed output events; no rows or states bypass the table under this exercise.
Sorted/fully clustered comparisons use completed-group emission and keep their
one unfinished group; the exercise applies only to the unordered comparison.

Native Partial can also stop ineffective grouping and convert subsequent rows to
states. The native clustered implementation distinguishes full-group clustering
from clustering on only part of the group key: the latter can flush unfinished
states under pressure, whereas full clustering first emits completed groups and
can fail if no group is complete. Single/Final cannot emit incomplete values as
successful final results; native spill/remerge paths exist. Skip, real memory
reservation failure and spilling are not simulated by these controls.

## Connected aggregation plan

`src/core/aggregatePipeline.ts` composes the existing `AggregateMachine` and
`RepartitionMachine`, preserving state schemas and row lineage. Aggregate can
consume explicitly scheduled upstream batches and EOF; Repartition receives
upstream EOF separately from its last batch. An input with no current output
must not be mistaken for an ended input.

- Every input contains A–I and 28 raw rows (seven four-row batches by default).
  Group counts in key order are P0=[2,2,2,2,2,2,2,2,12],
  P1=[8,2,2,2,2,2,2,2,6], P2=[4,2,2,2,2,2,4,2,8]. For zero-based
  partition p, key index k and occurrence i, value=(p+1)*10+k*3+i. IDs and
  values stay identical across scenarios. Unordered interleaves keys round by
  round; sorted uses ascending keys. Uneven counts make ordinary exchange mix
  earlier/later keys from differently progressing inputs.
- Unordered Partial shows a separate hash table per input. Sorted Partial uses
  the existing completed-group path and active-group teaching view.
- Every emitted Partial state enters Repartition. Hash selects by **group key**;
  state fields remain unchanged. The existing router and scalar batch
  assembler are reused for ordinary exchange; a state-ID adapter carries the
  full typed payload. Ordered exchange uses separate per-input queues and a
  sorted merge with full target-sized batches plus an EOF tail. It does not use
  the ordinary coalescer's half-target bypass.
- Teaching buckets are A/D/G→P0 (blue), B/E/H→P1 (amber), C/F/I→P2 (purple).
  Each family has three shades, one per group key. Colors remain
  identical across raw rows, local accumulators, transferred states and final
  results. These bucket IDs are not native hash values.
- Exchange output batches are the actual FinalPartitioned inputs. Final merges
  each group’s states into a local hash table for unordered exchange and emits
  values after EOF. Ordered exchange feeds sorted Final, which emits completed
  groups at boundaries and the last group at EOF.
  Exchange waits for all Partial inputs; each Final stream waits for its exchange
  EOF and all in-flight states. No separate final-state fixture drives this tab.
- With two inputs, SUM results in A–I order are
  [209,74,86,98,110,122,134,146,753], counts [10,4,4,4,4,4,4,4,18].
  With three inputs, SUM is [335,141,159,177,195,213,332,249,1213], counts
  [14,6,6,6,6,6,8,6,26]. AVG divides each sum by its count. Each raw row
  contributes exactly once, and all scenarios produce identical final values.
- Partial pressure is on by default in Unordered and can be disabled. It flushes repeated
  states early; the same exchange/final pipeline still produces one complete
  result per key. The control is hidden and pressure disabled in sorted
  scenarios; changing scenarios pauses/resets playback and clears selection.

This is a finite, eager-consumer composition, not a general graph scheduler.
Synthetic batch transfers are serialized per edge partition, each taking two
units; EOF follows the last transfer by two units. The exchange adds a 1.2-unit
illustrative routing interval before outgoing transfer, so no downstream input
arrives before its state rows finish their visible route. Timing and tie order
are illustrative, not native measurements. Batch assembly follows the existing
[Repartition contract](REPARTITION_EXEC.md), with its target set to this lesson's
rows-per-batch control. There are no slow consumers, spill or native scheduling
claims. The connected plan has not been executed in the native harness.

### Sorted input through the connected plan

Source review, November 11, 2026, at the development revision recorded below.
The connected UI implements the three finite scenarios described here. The
native capabilities are source-audited; the connected plan has not been executed
in the native reference harness.

- If each input is sorted on the complete grouping key and that order is declared
  in the plan metadata, Partial can emit completed local groups before EOF.
  These outputs are still mergeable states, not final values. The clustered
  implementation preserves the existing ordering on group keys. Sorting only a
  subset of a composite group key is a different, partially clustered case.
- Ordinary hash repartition with multiple inputs removes the ordering guarantee.
  Routing rows from one ordered stream to a bucket preserves a subsequence, but
  that bucket interleaves contributions from multiple inputs without a sorted
  merge. For example, if A and C share a bucket, two sorted inputs can arrive as
  A, C, A, C. Repartition can still forward batches incrementally; loss of order
  is not itself a blocking operation. One input partition is the exception:
  native Repartition preserves its ordering without a merge.
- With ordered inputs, `RepartitionExec::with_preserve_order()` retains a stream
  per input/output pair and uses `StreamingMergeBuilder` for each output. Hash
  still colocates matching keys; the merge preserves the declared order within
  each output partition, not a global order across partitions. The merge can
  wait for input heads or EOF, and output batching can delay visible progress.
  This is a distinct execution option, not an automatic property of hashing.
- FinalPartitioned can then emit completed groups while consuming further
  ordered states. Without that guarantee, the current unordered final profile
  must retain groups until its partition reaches EOF. Sorting after an ordinary
  exchange could restore order, but a full finite sort introduces a blocking
  stage. Sorted emission does not universally imply a hash-free implementation;
  the state-structure qualifications above still apply.

The comparison uses three keys per output bucket: with only two, default
four-row batches can hide early final output. In the two-input default, sorted
Final first emits A at 13.2 units, before the last raw batch at 14 and Partial
EOF at 16. Ordinary hash Final still waits until its partition's EOF. All
times are synthetic. The ordered merge reads only arrived queue heads, waits
for missing live inputs, and never sorts future scheduled rows. Its visible
queues show one head plus the total queued count; inspecting a head reveals
the full queue. Equal-key tie order is deterministic, not native scheduling.

## Fixtures and presentation

- Letter-key defaults (`?lesson=aggregate-exec&example=letters`): **SUM**, **4 rows per batch**, **28 raw rows per input**. The seven
  full batches are two more than the previous default's five batches. The
  Single/SinglePartitioned base stream contains A=10,30,50,10; B=20,15,25;
  C=5,7 repeated three times, plus
  A=10. Single returns SUM A=310/B=180/C=36, or AVG A=310/13/B=20/C=6.
  The connected fixture is specified above. The original nine-row native
  reference is unchanged and explicitly uses its original function/batch
  settings independently of UI defaults.
- Each letter-key SinglePartitioned input has three groups: disjoint ranges A–C, D–F and G–I,
  colored blue, amber and purple. These are declared teaching assignments.
- In these two comparisons, shades identify increasing keys: sorted flows light
  to dark; clustered keeps identical shades together in a different order;
  unordered revisits shades. The connected plan instead uses three distinct
  color families with three shades each so both final partition ownership and
  distinct groups within each partition are visible.
- Rows stack vertically within batches with a 22-unit stride and 18-unit height
  (20 for two-line states). Width is 112 units for letters, up to 150 for station pairs, 120 in
  the pipeline and 88 during ordinary hash routing; ordered merge heads and
  their incoming routes use 52-unit compact tokens. The connected plan flows upward from
  Partial through Repartition to FinalPartitioned. Output clips at operator
  boundaries; inspectable batches preserve state values and raw-row lineage.
  Single and SinglePartitioned use an 80-unit output window; moving the operator
  upward gives their input queues 310 units of height. Station inputs show all
  four batches at the start, with fixed column headers.
  Their output motion and emission times are unchanged.
  Input queues pause for 0.2 synthetic units after each batch (200 ms at 1×),
  then move smoothly, maintaining position across batch boundaries. The first
  batch starts immediately; input arrival times and results are unchanged.
  Connected hash routing uses the standalone Repartition
  presenter's row interpolation: colored state rows split into output lanes, and
  retained fragments appear as vertical rows in the output assembly buffers.
- Controls: changing the function, input partition count, rows per batch (1–4)
  or Partial pressure immediately rebuilds the example and pauses it at zero.
  The timeline slider is the playhead for all views and stages in the lesson.
  Changing playback speed preserves the position. Only Single/SinglePartitioned have focused
  ordering views. Wide multiple-input diagrams scroll inside their card on mobile.
- The old standalone Final and Partial fixtures remain available in the headless
  model for native-reference checks; they are no longer separate UI tabs.

### Inside the operator

The existing operator boxes show a logical explanation of the most recently
consumed batch. Source chips follow their key to a group entry; one key is
highlighted at a time. SUM displays the previous sum plus the batch contribution;
AVG also displays the count update. Final merges states (sum for SUM; sum/count
for AVG) and divides only when producing a final AVG value. Partial emits those
states without division. Clicking a chip opens the existing source-row inspector.

The presenter reads before/after group snapshots and emitted rows from the trace;
it does not schedule new work or recompute aggregate results. Actual live groups
remain distinct from dashed receipts for groups just emitted at a key change,
pressure flush or EOF. A receipt is an explanation of completed output, not an
extra live group. Boxes have additional space for this explanation while batch
sizes, input/output events and counters keep their existing meaning.

In Basic Operators a boundary may also finish keys absent from the new batch.
Those keys get their own completion explanations, without a path from an
unrelated input. Chips are visible even at the first instant of a lookup.

In Query Plans the example follows the first key in the current physical input
batch. The chip summarizes **all** rows or partial states for that key in this
batch, not just adjacent ones. Inspect the chip for these inputs, or the
highlighted entry for the inputs processed for that group since the last
pressure flush. A pending lookup shows the previously committed group; only
the committed snapshot or returned row supplies the new value. When there
are more than five groups the sample keeps the matching entry visible.
A global aggregate has one accumulator, not a new group named “All”.
The curated plans use their own batch summaries, including weighted ride
counts. These are illustrations, not per-row traces of native execution.

Highlights use the playback clock, last at most 1.2 synthetic units and finish by
the next input, output or lifecycle event in that partition. The pressure exercise
therefore shows every batch key within its existing 0.8-unit hold. Seeking and
pausing reproduce the same display. No highlight appears before input arrives.
The paths and sequential key focus are teaching animation: DataFusion updates
accumulators in batches, not one animated row or worker at a time. This display
adds no queue or processing latency. The existing pinned native fixtures remain
the value/schema oracle; native animation timing is not asserted.

Source basis: DataFusion 55.2.0's
[`group_aggregate_batch`](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/aggregates/grouped_hash_stream.rs#L839)
interns group keys into group indices, then calls `update_batch` for raw inputs or
`merge_batch` for intermediate states. The source hash was rechecked against the
existing manifest on November 18. Supported lesson modes and synthetic timing
remain those specified above; no new native execution is claimed.

## Evidence and validation

**DataFusion 56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`:
[physical modes](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/mod.rs#L274-L324),
[COUNT update and merge](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/count.rs#L610-L754),
[MAX](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/min_max.rs#L93-L126),
[contiguous groups](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_single_stream.rs)
and [unordered Partial pressure](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L292-L343).

For partial clustering, see [inference from input properties](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/mod.rs#L1012-L1047),
[run tracking and completed prefix](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/order/partial.rs#L16-L262),
[Partial state emission](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_partial_stream.rs#L298-L353)
and [Final emission](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_final_stream.rs).
The [composite COUNT test](../../tests/core/aggregateRecording.test.ts)
ran with the locked native example and WASM: two Int32 columns, three
four-row batches, target partitions 1, batch size 4, otherwise defaults.
`ORDER BY fk LIMIT 100` on the 12-row input provided first-key ordering to
Single grouped by `(fk, qty)`. The plan declared `Partial([0])`. It emitted
2 groups after input batch two, 4 after batch three and 2 at EOF. The test
compares the multiset at each boundary using the actual sorted child batches.

The [four-partition test](../../tests/core/aggregateRecording.test.ts) uses
non-null Utf8 keys and Float64 values, target partitions 4, batch size 1024,
one batch per partition, otherwise recorder defaults. The same query and
fixture ran in `datafusion-wasm/examples/native.rs` and WASM: Partial → hash
exchange → FinalPartitioned, returning `(a, 3, -3)` and `(b, 2, 0)` for
`key, COUNT(val), MAX(val)`. The test feeds the recorded exchange states to
the model separately for each function and compares unordered results.
Standalone lessons use DataFusion 56 WASM for final values; their ordering
comparisons, early emissions, pressure triggers and timing remain modeled.

Existing native reference: **DataFusion 55.2.0**, commit
`500744d5c25499055e3b2ca46b022bc425989203`, Arrow 59.2.0. The
[native fixture](../../fixtures/aggregate/datafusion-55.2.json) covers 36
Single/Partial/Final, SUM/AVG, sorted/unordered, 1–3 partition cases, plus an
unequal-weight AVG case. It records consumed input batches at each emitted result.
The original fixture remains unchanged and is still compared directly; expanded
lesson inputs are separate from this oracle. The harness enables migration
aggregation, disables skip-partial, and uses eager consumers and ample memory.
See [native instructions](../../tools/reference/README.md) and
[55.2 source hashes](../research/aggregate-55.2-sources.json).

Additional **source audit**, not a new native execution claim: development commit
`32dd1d2c5caf8563cdfd471ee5cbce77e9031376` (November 8, 2026), read from exact git
objects in the local Apache DataFusion checkout. Reproducible paths, hashes and
source links are recorded in [the clustering manifest](../research/aggregate-clustering-sources.json).
Relevant findings:

- [Modes, distribution requirements, clustering inference and dispatch](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/aggregates/mod.rs).
- [Clustering contracts, including unsorted contiguous runs](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/aggregates/order/mod.rs).
- [Completion tracking](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/aggregates/order/full.rs).
- [Hash-free schema gate](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/aggregates/group_values/multi_group_by/clustered.rs).
- [Clustered Partial emission and memory rules](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/aggregates/clustered_partial_stream.rs).
- [Repartition ordering properties and per-output streaming merge](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/repartition/mod.rs).
  Audited November 11: `execute`, `maintains_input_order_helper`,
  `eq_properties_helper`, and `with_preserve_order`. The clustered Partial source
  explicitly describes Partial → order-preserving hash exchange → clustered
  Final; this establishes capability, not that every SQL plan chooses it.
- [Streaming merge head readiness and batch emission](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/sorts/merge.rs).
  `initialize_all_partitions` waits for a head/EOF from every input;
  `create_stream` selects the next minimum, emits at the configured batch size,
  and waits for a new head when its winning cursor is exhausted. The simulator
  models scalar non-null ascending keys, with no byte limit, fetch or spill.
- [Unordered Partial flush/skip and Final spill](https://github.com/apache/datafusion/blob/32dd1d2c5caf8563cdfd471ee5cbce77e9031376/datafusion/physical-plan/src/aggregates/hash_stream.rs).
  Rechecked November 11: lines 107–115 describe memory-limited Partial;
  284–320 materialize states on memory exhaustion; 379–415 aggregate into the
  hash table before checking growth. The local git-object SHA256 matches the
  existing manifest. This is a source audit, not a new native pressure trace.

Connected model tests verify state/lineage conservation across both edges, unequal-
weight AVG, SUM schema, key colocation, upstream readiness and EOF, deterministic
replay, both input counts, batch sizes and the pressure exercise.
Additional tests compare all three scenarios across SUM/AVG, both input counts,
and all four batch sizes. They verify sorted exchange output, genuinely mixed
ordinary output, early final completion, identical IDs/values/results, queue
readiness, empty inputs, EOF tails, one-input ordering and cancellation. Browser
and visual checks cover scenario switching, stage labels, merge waits, active
groups, early results, nine-key tables and mobile controls.

Model tests additionally verify clustered encounter-order output, false-contiguity
rejection, one unfinished group after each batch, disjoint versus shared key
ownership, identical input IDs between comparisons, state conservation, weighted
AVG, pending pressure emission before subsequent input/EOF, cancellation and
completion. Browser checks cover the visible table build/flush/rebuild cycle,
stage navigation, shades,
vertical rows, hash/active-state drawings, motion, optional details and mobile.
Reviewed PNGs cover the ordering comparisons, disjoint SinglePartitioned inputs,
connected hash routing and state merging, mobile pressure and the optional guide.

Native clustered-unsorted planning/emission has not been executed by the harness.
Byte-exact allocation, native concurrent scheduling, SQL optimization, nulls,
global aggregates, DISTINCT, filters, grouping sets, UDAFs, spill and PartialReduce
remain outside this finite, non-null teaching profile.
