# SortPreservingMergeExec on a bound physical stream

[`executeMerge(node, child, batchSize, available)`](../src/core/physical/merge.ts)
merges one bounded, ordered child into P0. It preserves the schema and the
selected row objects, including duplicates and exact `bigint` states. For example, if
four Partial streams are ordered by `(station_id@0, start_hour@1)`, equal
pairs become adjacent. Their counts remain separate for Final to combine.
The merge neither groups rows nor sorts an unordered lane.

The binder supplies an ordered list of column slots, each with explicit
`descending` and `nullsFirst` flags. The executor checks lexicographic order
within and across batches in each partition, regardless of metrics. It accepts
nullable Int32 (`number`), Int64 and UInt64 (`bigint`) and Utf8 keys.
[String order](../src/core/physical/ordering.ts) compares Unicode scalar
values, not locale-sensitive collation or UTF-16 code units. Null placement is
independent of direction. Non-key cells are passed through without conversion.
Inversions, invalid key values, unsupported flags and malformed schedules fail
the run rather than producing a partial answer.

## Teaching clock and inspection

- The first round waits for `available[0]` and a head or EOF from **every**
  input. A batch or EOF arrives one `transfer` after its child timestamp.
  Empty batches neither supply heads nor signal EOF.
- Pick the least head and advance only its lane. For equal tuples, prefer
  fewer picks of that tuple, then the lower partition index, as in the
  [shared lesson](operators/SORT_PRESERVING_MERGE_EXEC.md#shared-playback).
  This deterministic choice is not a native tie-order guarantee.
- A round stops when one input batch runs out or the output reaches
  `batchSize`. Its `Merge P…` phase names the contributing lanes. It starts
  only with the necessary heads or ends and commits after `workFor` the
  number of picks. A full batch returns at that commit, even before a
  replacement head arrives. Further work waits for transfer and any missing
  head or EOF. Without fetch, a short tail returns after all ends arrive and all picks
  commit. Empty input returns no batches. P0 ends no earlier than the last
  input end plus transfer and the last return plus `stride`.
- At time `t`, use the latest update with `at <= t`. `mergePositions[p]`
  counts committed picks in lane `p` (initially zero). Skip that many rows
  among **arrived** batches to inspect the next head. No head means waiting
  unless EOF has arrived. The sum of positions minus rows returned by `t`
  is the visible prefix length of the next output batch. This avoids copying
  an ever-growing builder or recording every alternating winner.

A positive fetch is supported over a blocking [TopK](PHYSICAL_SORT.md) with
the same cap and at most one output batch per lane. Every needed batch is
available before the first pick. Stop picking and emit even a short batch
as soon as the cap is reached. Do not infer input EOF from the cap.

These are illustrative events, not native polls, elapsed times, scheduling
or worker assignments. The model assumes ample memory. It does not model
one-lane forwarding, expressions, floating-point keys, spill, general
cancellation, unbounded streams or channel backpressure.
Simulator limits: 2–8 input partitions, 1–16 keys, 100,000 rows, 10,000
batches per side, a positive safe-integer target, and nonnegative input
and availability times below `2^45` teaching units.

## Evidence and checks

Apache DataFusion **56.0.0**, revision `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0** ([lockfile](../datafusion-wasm/Cargo.lock)):
[ordering and execution](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort_preserving_merge.rs#L94-L417),
[merge and ties](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/merge.rs#L180-L680),
[batch assembly](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/builder.rs#L42-L165).

Run `node --test tests/core/physicalMerge.test.ts`. The tests reconstruct
ordered inputs for both no-fetch [native fixtures](../fixtures/merge/datafusion-56.0.json):
three synthetic four-row batches, target size 4, default pool, nullable Int32
`k` and Utf8 `v`, two partitions ascending nulls last or three descending
nulls first. They compare output batch keys and the full row multiset, not
tie order or timing. See [regeneration](../tools/reference/README.md#sortpreservingmergeexec).
Multiple keys, 64-bit boundaries, four partial streams, readiness, cursor
history and limits are synthetic model tests, not native recordings.
