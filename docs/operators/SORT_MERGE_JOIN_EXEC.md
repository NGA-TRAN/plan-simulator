# SortMergeJoinExec

Standalone lesson `sort-merge-join-exec`. Two cursors walk pre-sorted,
co-partitioned input streams in key order and buffer only the active matching
key group. R/S/E/U cover the bounded profile below. C is pending. This lesson
does not change `/plan/` or its playback modes.

## Shared playback · DataFusion 56.0.0

[`prepareSortMergeJoin(plan, stream?)`](../../src/core/sortMergeJoinPlan.ts)
accepts physical `partitions`, `type` (`Inner`, `Left`, `Right`, `Full`,
`LeftSemi`, `LeftAnti`), explicit `nullsEqual`, and `left` and `right` schemas,
each with ordered `columns` and one nullable `key`. Optional `keyType` defaults
to `"int32"` (also supports `"utf8"`). Optional `direction` defaults to `"asc"`
and `nullsFirst` defaults to `true` (`ASC NULLS FIRST`, matching DataFusion 56
`SortMergeJoinExec` defaults). Optional `projection` lists zero-based positions
in the join-type-specific output schema (left then right for pair joins, left
only for semi/anti). Without the two [streams](../../src/core/planStream.ts),
`sortMergeJoinFrame(prepared, time)` returns only the plan, output columns, and
host time.

- Supply complete, bounded, per-partition sorted batches, `endAt` for both
  edges, and a positive `outputBatchSize`. Row and batch IDs must be unique
  within each edge.
- Both input partitions must already be sorted in the declared `(direction,
  nullsFirst)` order, and matchable keys (`key !== null || nullsEqual`) must be
  colocated in the same partition. Out-of-order inputs, cross-partition key
  conflicts, and unsupported physical options are rejected explicitly.
- Each partition merges independently on host timestamps. Matching duplicate
  key groups populate `snapshot.buffered[p]` while active and clear once the
  group finishes. `snapshot.building[p]` holds emitted rows not yet flushed to
  a returned batch, and `snapshot.outputs[p]` holds only returned batches.
- Seeking backward only changes which work and returns are visible.
- [Model tests](../../tests/core/sortMergeJoinPlan.test.ts) verify plan-only
  state, projection, incremental output, rewind, validation errors, and result
  multiset parity with DataFusion 56 WASM across all 6 join types and both NULL
  policies.

## Identity and evidence

Apache DataFusion **56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0**, [locked dependencies](../../datafusion-wasm/Cargo.lock).
The Rust type and printed operator name are `SortMergeJoinExec`.
The default plan prints `SortMergeJoinExec: join_type=Inner, on=[(lk@0, rk@0)]`.
Enabling `IS NOT DISTINCT FROM` adds `, NullsEqual: true`.

- [Constructor, probe side, order preservation, properties, distribution, ordering and execute](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/sort_merge_join/exec.rs#L103-L625)
- [Stream factory selecting materializing or bitwise stream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/sort_merge_join/exec.rs#L923-L1006)
- [MaterializingSortMergeJoinStream for Inner, Left, Right and Full joins](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/sort_merge_join/materializing_stream.rs)
- [BitwiseSortMergeJoinStream for Semi, Anti and Mark joins](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/sort_merge_join/bitwise_stream.rs)
- [SortMergeJoinMetrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/sort_merge_join/metrics.rs)

Supported in this lesson are six join types (`Inner`, `Left`, `Right`, `Full`,
`LeftSemi`, `LeftAnti`), nullable `Int32` equality keys, `NullEquality`
(`=` versus `IS NOT DISTINCT FROM`), and 2 or 3 hash-partitioned streams.

Omitted from this lesson are `RightSemi`, `RightAnti`, `LeftMark`, `RightMark`,
non-equi residual `JoinFilter` predicates, composite keys, descending sort
options, embedded projections inside `SortMergeJoinExec`, memory-pool spilling,
injected cancellation, and unbounded streams.

## Scenario and controls

The [fixture and adapter](../../src/core/sortMergeJoinRecording.ts) register two
synthetic memory tables with distinct key column names so recorded join output
batches preserve both sides without JSON key collisions:

- `l(lk Int32 nullable, lv Utf8 not null)` with 7 rows `[(NULL, Ln), (1, L1), (2, L2a), (2, L2b), (4, L4), (5, L5), (7, L7)]`
- `r(rk Int32 nullable, rv Utf8 not null)` with 7 rows `[(NULL, Rn), (2, R2a), (2, R2b), (3, R3), (4, R4), (6, R6), (7, R7)]`

The session runs with `batchSize = 3`, `datafusion.optimizer.prefer_hash_join = false`,
and the default unbounded memory pool. DataFusion 56 selects `SortMergeJoinExec`
when `target_partitions >= 2`, `repartition_joins = true`, and
`prefer_hash_join = false`. At `target_partitions = 1`, DataFusion's planner
chooses `HashJoinExec` in `CollectLeft` mode instead, so this lesson offers 2
or 3 partitions.

| Control | Kind | Default and values | Execution effect | Visual effect |
| --- | --- | --- | --- | --- |
| Join type | SQL and native operator | `Inner` (`Inner`, `Left`, `Right`, `Full`, `LeftSemi`, `LeftAnti`) | Selects `MaterializingSortMergeJoinStream` or `BitwiseSortMergeJoinStream`, sets `probe_side`, and controls unmatched row emission. | Updates streamed/buffered labels, output schema columns, and returned rows. |
| NULL keys | SQL and native operator | `Unmatched (=)` or `Equal (IS NOT DISTINCT FROM)` | Sets `NullEquality::NullEqualsNothing` or `NullEquality::NullEqualsNull`. | Toggles whether `Ln` and `Rn` match at the head of their partition. |
| Partitions | Session target | `2` (`2`, `3`) | Sets `target_partitions` for upstream `Hash` repartitioning, `SortExec`, and `SortMergeJoinExec`. | Displays 2 or 3 parallel partition lanes side by side. |
| Playback | Display | Paused at 1× | No effect on the recorded SQL run. | Controls time, stepping, seeking, theme, and reduced motion. |

In the default 2-partition `Inner` run with `=`:

- Partition P0 receives left `[NULL:Ln, 1:L1, 7:L7]` and right
  `[NULL:Rn, 6:R6, 7:R7]`. `NULL` keys do not match, keys `1` and `6` are
  skipped, and key `7` emits `L7 × R7`.
- Partition P1 receives left `[2:L2a, 2:L2b, 4:L4]`, `[5:L5]` and right
  `[2:R2a, 2:R2b, 3:R3]`, `[4:R4]`. Key `2` buffers `[R2a, R2b]` while the left
  cursor scans `L2a` and `L2b`, emitting the first 3-row output batch before
  right batch 2 (`[4:R4]`) or left batch 2 (`[5:L5]`) arrives.

## Execution contract

`SortMergeJoinExec` takes two children (`left` and `right`). It requires
co-partitioned `KeyPartitioned` distribution on the join keys and matching
lexicographic sort order (`SortOptions`) on both children. In DataFusion 56,
default `SortOptions` orders keys `ASC NULLS FIRST`. At `execute(partition)`,
the operator asserts equal input partition counts and opens independent left
and right streams for that partition. There is no shared cross-partition state.

`SortMergeJoinExec::probe_side` assigns the streamed side and buffered side by
join type:

- `Right`, `RightSemi`, `RightAnti`, and `RightMark` stream the right input and
  buffer the left input. Output preserves right input order (`[false, true]`).
- `Inner`, `Left`, `LeftSemi`, `LeftAnti`, and `LeftMark` stream the left input
  and buffer the right input. Output preserves left input order (`[true, false]`).
- `Full` streams the left input and buffers the right input, and preserves
  neither input order (`[false, false]`) because unmatched buffered rows emit
  when a buffered key group is discarded or at exhaustion.

Emission is `EmissionType::Incremental`. Unlike [`HashJoinExec`](HASH_JOIN_EXEC.md),
which drains its entire build side into a hash table before probing,
`SortMergeJoinExec` advances two sorted cursors and retains only the buffered
batches covering the active matching key group. When a key group finishes, its
buffered batches are released. Under memory pressure, `SMJStream[p]` registers
a spillable memory reservation and spills buffered batches through `SpillManager`.
Spilling is omitted from this unbounded-pool lesson.

For `LeftSemi` and `LeftAnti`, DataFusion's optimizer pushes projection down so
the right `SortExec` supplies only `rk` without `rv`, and `SortMergeJoinExec`
runs `BitwiseSortMergeJoinStream`, emitting each matching or non-matching left
row at most once regardless of right-side duplicates.

Recorded metrics per partition in upstream source include `join_time` (time),
`input_batches` (batches), `input_rows` (rows), `peak_mem_used` (bytes),
spill metrics, and `BaselineMetrics` (`output_rows`, `output_batches`,
`output_bytes`, `elapsed_compute`). This lesson derives displayed counts from
completed recorded polls rather than aggregate metrics.

## Reading and checking playback

The [diagram](../../src/ui/lessons/sortMergeJoin/SortMergeJoinDiagram.tsx)
draws one outer `SortMergeJoinExec` box containing one work area per partition,
with aligned left and right sorted batch previews below and each partition's
returned output batches above.

Recorded facts are the DataFusion `56.0.0` plan topology, `SortExec` output
batches and ends, and `SortMergeJoinExec` output batches and ends. Inferred
teaching steps are the cursor pointers, comparison badges, and bounded key
buffer labels that explain each recorded output batch. The adapter rejects
wrong engine versions, plans without `SortMergeJoinExec` (such as `HashJoinExec`),
mismatched join types or null-equality settings, out-of-order inputs, output
mismatches against an independent relational oracle, and truncated recordings.

Keyboard users can inspect any input or output batch with Enter or Space and
close dialogs with Escape. Reduced motion disables batch travel while preserving
snapshots. Narrow viewports scroll all partition lanes horizontally together.

## Validation

- [Core tests](../../tests/core/sortMergeJoin.test.ts) verify the default
  incremental emission and duplicate key buffer, all 24 combinations of join
  type, NULL equality, and partition count against a relational oracle, NULL
  row-count deltas, and explicit rejection of invalid configs, `HashJoinExec`
  plans, version mismatches, corrupted rows, and truncated recordings.
- [Browser behavior tests](../../tests/browser/sortMergeJoin.spec.ts) verify
  navigation, stepping, batch inspection, join-type and NULL-policy controls,
  3-partition switching, rewind, and mobile horizontal scrolling.
- [Visual reference tests](../../tests/browser/sortMergeJoin.visual.spec.ts)
  check fixed frames in light mode, dark mode, and mobile viewport.

Re-audit this contract on DataFusion, Arrow, optimizer, or recorder changes.
