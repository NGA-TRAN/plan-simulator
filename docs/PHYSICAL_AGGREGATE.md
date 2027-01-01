# AggregateExec on a bound physical stream

[`executeAggregate`](../src/core/physical/aggregate.ts) consumes one fully
scheduled child. It uses the [standalone contract](operators/AGGREGATE_EXEC.md)
for grouped mode and clustering, with a separate physical playback budget
of 1–8 partitions. The importer is responsible
for establishing distribution, ordering, expression types and state provenance.
The execution model also rejects split final groups and recurring closed runs.
It neither sorts nor exchanges rows.

## State and completion

- Single and SinglePartitioned take raw rows and emit values. Partial takes
  raw rows and emits states in the supplied output slots. Final and
  FinalPartitioned read states from the supplied input slots. A final
  COUNT adds state counts, not the number of state rows.
- COUNT(*) includes nulls. COUNT(column) skips them and returns Int64 zero
  for an all-null group. SUM and MAX ignore nulls and start with no value.
  Int32 sums widen to Int64; 64-bit integer SUM wraps at its Arrow
  width. Int64 and UInt64 values stay `bigint`. AVG on Int32 or finite
  Float64 uses nullable `(UInt64 count, Float64 sum)` states, both null
  for no values. Final divides the merged sum by the merged count.
  Non-finite values and AVG counts above the safe integer range are rejected.
  The importer can accept fewer types than the executor.
- **Global (`keys: []`)** uses one set of accumulators per lane from the
  start. Partial returns one state row at each lane's EOF (1–8 lanes).
  Single and Final require one input lane and return exactly one row at
  EOF. The plan must gather parallel states before Final. Global aggregation
  requires `clustering: "None"` and rejects the pressure exercise.
  With no input rows, `COUNT(*)` and `COUNT(x)` are zero; SUM, MAX and AVG
  are null. An all-null lane differs only in `COUNT(*)`, which counts its
  rows. Scalar AVG writes `(null, null)` in both cases, **not** `(0, null)`.
  Final ignores those pairs; `(2, -12)` and `(1, -3)` together yield `-5`.
- **Grouped** unordered aggregates normally wait for local EOF. `Full` closes the preceding tuple
  when a new one arrives. `Partial([0])` closes all tuples of the preceding
  first-key run together. Empty batches close nothing. Empty lanes emit no
  rows. Each committed update retains only open groups, reusing unchanged
  snapshots. A group keeps its ID through emission.
- The eager teaching clock uses `transfer` followed by
  `workFor(input.rows.length, batchSize)` (0.25–0.5 units). Each lane
  processes inputs in order, even on ties. EOF waits for both transfer
  and the last update. Each completed prefix and the EOF tail are sliced
  separately at the batch target, keeping at least `stride` between returns.
  This is not native packing, timing, backpressure or a poll replay.
  No skip-partial, spill, grouping sets, DISTINCT, aggregate
  filters, dynamic filter pushdown or cancellation are modeled. Floating-point
  additions are modeled in row order, not Arrow's exact reduction order.

Simulator limits per node: 100,000 rows and 10,000 batches on each side,
2,000,000 cells each for output and accumulated open-group history,
4,096 UTF-16 units per string key component and 16,000,000 across encoded
input tuples. Exceeding a limit fails the run; no truncated result is returned.

## Optional pressure on one Partial

`executeAggregate(node, child, batchSize, pressure = false)` defaults to
ample memory. Pass `true` separately for each grouped `Partial` with
`clustering: "None"` to exercise early emission on all its partitions.
Other modes and clustering guarantees reject `true`. This is a teaching
control, not a physical-plan property or a per-operator memory limit.

Each nonempty batch updates its partition's table normally. The exercise
then assumes a failed reservation resize, even for one group. One `work`
interval later, `Pressure flush` clears that table and queues its saved
states in target-sized slices (last slice may be short). The first slice
can still wait for the previous return's `stride`. The next update
or local EOF waits until at least one `work` interval after the last
return. Empty batches do not trigger pressure. A recurring key gets a
new group ID; Final must merge **all** its states. For example, two rows
with the same key followed by one more yield counts 2 and 1, not 2 and 3.
Every emitted group and slice counts against the usual playback limits.

This uses the [standalone lesson's](operators/AGGREGATE_EXEC.md#partial-aggregation)
build, emit, clear and rebuild cycle, but that lesson's automatic exercise
waits for two groups. Neither trigger nor the visible delay is native.
The simulator does not compute byte sizes, model pool contention or infer
pressure events from metrics. Changing batch boundaries can also change
floating-point rounding.

## Evidence

DataFusion 56.0.0, revision `7e7ae72a820e2bf87da1205b96639fba334ed2f7`:
[modes](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/mod.rs#L274-L324),
[completed prefixes](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/order/partial.rs#L126-L169),
[clustered emission](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_single_stream.rs#L293-L397),
[COUNT](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/count.rs#L648-L754),
[SUM](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/sum.rs#L265-L305),
[MAX](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/min_max.rs#L93-L126)
and [AVG](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/average.rs#L1095-L1217).

**Global path.** [True no-grouping dispatch](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/mod.rs#L1333-L1337)
uses `AggregateStream`, not the grouped hash table. The stream
[consumes input until EOF](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/aggregate_stream.rs#L367-L432)
and [materializes state or evaluated scalars](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/aggregate_stream.rs#L540-L570)
even without an update. See scalar [COUNT](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/count.rs#L598-L639),
[SUM](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/sum.rs#L460-L505),
[MAX](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate-common/src/min_max.rs#L444-L476)
and [AVG](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/functions-aggregate/src/average.rs#L609-L664).

**Shared budget, local response.** In that revision, each unordered
Partial partition [registers its own consumer and reservation](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L201-L260)
with the [task's runtime memory pool](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/execution/src/task.rs#L120-L123).
The runtime [defaults to unbounded](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/execution/src/runtime_env.rs#L481-L482).
[`with_memory_limit`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/execution/src/runtime_env.rs#L410-L423)
uses a shared greedy pool; a configured [FairSpillPool](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/execution/src/memory_pool/pool.rs#L223-L245)
instead limits each spill-capable consumer to a share. Other consumers
sharing the runtime can affect a request. A refusal does not broadcast
a flush to the whole plan. The Partial consumer's `can_spill` flag means
it can respond to pressure, not that it writes these states to disk.

With [`enable_migration_aggregate = true`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/mod.rs#L1357-L1395),
no soft limit and no skip decision, `PartialHashAggregateStream`
[updates before checking the reservation](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L378-L417).
On `ResourcesExhausted` it [takes all states and resumes](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L295-L339)
with [reset accumulators and keys](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/aggregate_hash_table/common.rs#L361-L397).
We model the [sliced output path](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L419-L461)
where the reset table and materialized states fit. Native execution can
instead return the entire batch at once or fail if even the table cannot
fit. [Clustered Partial](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_partial_stream.rs#L305-L327)
has different rules: full clustering requires completed groups under
pressure; partial clustering can release unfinished states.

After [building the pinned WASM recorder](../datafusion-wasm/README.md),
run `node --test tests/core/physicalAggregate.test.ts`. The synthetic
global cases use nullable Int32, batch size 1024 and target partitions
matching the 1, 2 or 4 input lanes, otherwise default settings. They check
Single, per-lane Partial states and Final against DataFusion 56, including
an empty lane, an all-null lane and unequal weights. The model supplies
the gather. The grouped two-partition case uses the same session settings.
It compares per-lane Partial states and the complete final result as
multisets against DataFusion 56, including unequal AVG weights, negative
MAX and an all-null group. The test supplies a teaching redistribution
between stages; it does not validate exchange placement or native scheduling.
Separate model tests check pressure timing, repeated states, merged values
and budgets. The pressure path is source-audited, not a native pressure trace.
