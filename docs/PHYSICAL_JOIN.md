# Imported HashJoinExec

The [physical adapter](../src/core/physical/join.ts) runs the supplied build
and probe edges through the [shared join model](operators/HASH_JOIN_EXEC.md).
It uses one nullable Int32 or Utf8 equality key per side, ordinary NULL
inequality, Inner or Left, bounded in-memory inputs, no prefetch, no dynamic
filter, residual predicate or fetch, and the plan's `execution.batch_size`.
Only the key enters the name-based model. Its ordered source IDs select the
original typed cells by slot (build then probe), preserving duplicate names,
repeated slots and exact Int64 payloads.

DataFusion 56.0.0, revision `7e7ae72a820e2bf87da1205b96639fba334ed2f7`:

- [HashJoinExec::execute](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/exec.rs#L1647-L1805)
  shares one build in CollectLeft; Partitioned pairs corresponding lanes.
  The model rejects observed cross-lane equal keys in Partitioned. This does
  not certify a hash function or the placement of unseen keys.
- [Stream transitions](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L562-L709)
  can complete without polling the probe: empty build for either type, or
  NULL-only build for Inner. The adapter rejects the run if any lane skips.
  Showing a fully scheduled probe subtree in that case would imply reads
  that never happened. Cancellation across exchanges is not modeled.
- [Final build rows](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L1043-L1161)
  join the output buffer at local probe EOF or once at the last shared EOF.
  The highest lane wins a tie in this model.

The clock is illustrative. A batch or EOF arrives one transfer after
departure; one work step commits collection, indexing, probing or finalization.
An exchange can accumulate earlier, but the probe edge cannot depart before
its index is ready. Returns are spaced by at least one stride. `buffered`
contains only rows still being assembled. `readyRows` contains rows in
completed batches awaiting departure, using the shared model's actual
assembly boundaries, not a division by the batch target. A batch leaves
that queue when it is returned, before the downstream transfer completes.
The match counter excludes unmatched build rows. These events do not claim
native polling order, backpressure or measured timing.

In the overview, solid arrows connect each probe input to its output lane;
dotted lines point from the build to the lanes that use its index. In
details, collecting a batch does not add its rows to the retained table
until the update commits. `#1`, `#2`, etc. identify rows in one build
table, not hash buckets or output columns. The preview can pin a matching
row beyond the first five. Inspect the build for the full logical index,
or the probe for each committed lookup, including misses and duplicates.
References come from the shared join model before projection. A pending
probe never borrows a previous batch's matches.

[Focused tests](../tests/core/physicalJoin.test.ts) include the documented
native Int32 CollectLeft case (`target_partitions=1`, `batch_size=4`,
projection `[3, 0, 1]`), comparing the multiset and batch sizes `4, 3, 1`
for those inputs only. The row and cell limits protect the teaching trace;
they are not DataFusion memory settings.
