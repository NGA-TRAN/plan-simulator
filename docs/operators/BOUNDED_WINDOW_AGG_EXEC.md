# BoundedWindowAggExec

Standalone lesson `bounded-window-agg-exec`. This lesson demonstrates how
`BoundedWindowAggExec` computes sliding, running, and bounded-lookahead window
sums over sorted input batches, emitting completed rows before end of input
without buffering the full partition. Progress covers R, S, E, and U for the
bounded profile below. Composed-plan integration (C) is pending.

## Identity and evidence

Apache DataFusion **56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0**, [dependency lock](../../datafusion-wasm/Cargo.lock).
The Rust type and printed name are `BoundedWindowAggExec`. Its default display
prints `wdw=[...], mode=[Sorted]` (or `PartiallySorted` / `Linear`).

- [Struct, constructor `try_new`, `compute_properties`, `DisplayAs`, `required_input_ordering`, `required_input_distribution`, `maintains_input_order`, and `execute`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/windows/bounded_window_agg_exec.rs#L114-L530)
- [`BoundedWindowAggStream`, `prune_state`, `poll_next`, `compute_aggregates`, `poll_next_inner`, `prune_partition_batches`, `prune_input_batch`, and `prune_out_columns`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/windows/bounded_window_agg_exec.rs#L1182-L1556)
- [Core model and validation tests](../../tests/core/boundedWindowAgg.test.ts)
- [Shared playback model and tests](../../tests/core/boundedWindowAggPlan.test.ts)

## Shared playback

[`prepareBoundedWindowAgg(plan, stream?)`](../../src/core/boundedWindowAggPlan.ts)
accepts `partitions`, `partitionColumn` (non-null Utf8), `orderColumn` (non-null
Int32), `valueColumn` (nullable Int32), `outputColumn` (distinct from the input
columns) and `frame` (`2-preceding`, `running`, or `1-following`). The plan
alone produces no outputs, retained state or completion progress.

The optional [stream](../../src/core/planStream.ts) supplies per-partition
batches sorted by `(partitionColumn, orderColumn)`, unique batch and row IDs,
cells, optional lineage and each partition's end time. Empty partitions must be
explicit. Unsorted rows, missing cells or duplicate IDs are rejected.

`boundedWindowAggFrame(prepared, time)` previews active batches from `start`
until `at`. At `at`, each partition appends the batch, closes any prior groups
and emits all rows whose bounded frame is complete. Lookahead rows (`1-following`)
remain buffered until their following neighbor arrives, a new group closes their
group or input ends. EOF flushes any remaining buffered rows.
[Model checks](../../tests/core/boundedWindowAggPlan.test.ts) compare all six
`(partitions, frame)` configurations against the DataFusion 56.0.0 WASM
recordings.

## Scenario and settings

The [fixture and adapter](../../src/core/boundedWindowAggRecording.ts) use a
synthetic memory table `readings(grp Utf8 NOT NULL, ts Int32 NOT NULL, val Int32 NULL)`
with nine rows across two groups (`A` with timestamps 1–5 and `B` with timestamps
1–4). Row `B2` has `val = NULL`. The session uses `batchSize = 3`, default
optimizer settings, and an unbounded memory pool. Settings apply immediately
and pause playback at zero.

| Control | Kind | Default and options | Execution effect | Visual effect | Acceptance case |
| --- | --- | --- | --- | --- | --- |
| Window frame | Native SQL window frame | Default `2 preceding to current`; also `Running sum (unbounded preceding)` and `1 preceding to 1 following` | Selects `ROWS BETWEEN 2 PRECEDING AND CURRENT ROW`, `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, or `ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING` in `BoundedWindowAggExec` | Changes computed `win_sum` values, output batch boundaries, and the retained-state summary | Core frame tests and browser frame switching |
| Partitions | Scenario and session target | Default `1`; also `2` | Sets source partition count and `targetPartitions`. At 1, `SortExec` feeds one `BoundedWindowAggExec` stream containing groups `A` and `B`. At 2, `RepartitionExec` hash-partitions by `grp` and `SortExec` feeds two parallel `BoundedWindowAggExec` lanes | Switches between one lane and two side-by-side lanes inside one outer operator box | Core 6-case matrix and browser 2-partition test |
| Playback controls | Display | Paused at 0.0u, 1× speed | None; replay uses the recorded DataFusion 56.0.0 polls | Advances, rewinds, or steps through recorded events without changing results | Browser stepping, rewind, and reduced-motion tests |

In the default single-partition run (`ROWS BETWEEN 2 PRECEDING AND CURRENT ROW`),
upstream `SortExec` supplies three 3-row batches:

1. `[A1:10, A2:20, A3:30]` emits `[10, 30, 60]` immediately before batch 2 is
   read, retaining `[A2, A3]`.
2. `[A4:40, A5:50, B1:5]` emits `[90, 120, 5]` immediately. Seeing `B1` closes
   group `A` and drops its state, leaving `[B1]`.
3. `[B2:NULL, B3:25, B4:15]` emits `[5, 30, 40]`, skipping `NULL` in `SUM`.

In `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, every batch still emits
immediately, producing `[10, 30, 60]`, `[100, 150, 5]`, and `[5, 30, 45]` while
retaining only the running accumulator for the active group.

In `ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING`, batch 1 emits `[A1:30]` and holds
`[A2, A3]` waiting for lookahead. Batch 2 introduces `B1`, which closes group `A`
and flushes `[A2:60, A3:90, A4:120, A5:90]` before end of input while holding
`[B1]`. Batch 3 emits `[B1:5, B2:30]` and holds `[B3, B4]`. Input EOF flushes
`[B3:40, B4:40]`.

## Execution contract

- Single child input. `BoundedWindowAggExec` preserves schema columns in order
  and appends each window expression column at the right.
- `required_input_distribution` is `Distribution::SinglePartition` when
  `partition_keys()` is empty, or `Distribution::KeyPartitioned(partition_keys)`
  when `PARTITION BY` keys are present.
- `required_input_ordering` requires input ordered by the leading
  `ordered_partition_by_indices` followed by `order_by` expressions.
  `maintains_input_order` returns `[true]`. Output partitioning, pipeline
  behavior, and boundedness match the child plan.
- Each physical partition runs an independent `BoundedWindowAggStream` with no
  shared cross-partition state. Each stream maintains `input_buffer`,
  `partition_buffers`, `window_agg_states`, and a `PartitionSearcher`
  (`SortedSearch` in `mode=[Sorted]`).
- On each `poll_next_inner`, the stream pulls one input batch, updates
  `partition_buffers`, evaluates window expressions via `evaluate_stateful`, and
  emits any rows whose frames are ready. `prune_state` then drops closed
  partitions, slices rows before `min(window_frame_range.start, last_calculated_index)`
  from active `partition_buffers`, and slices emitted rows off `input_buffer`.
- On input EOF, the stream replaces its input with `EmptyRecordBatchStream`,
  marks remaining partitions `is_end = true`, computes and flushes any buffered
  tail rows, and returns `None` on the subsequent poll.
- Errors propagate immediately. `BoundedWindowAggExec` records `BaselineMetrics`
  (`output_rows`, `output_batches`, `output_bytes`, `elapsed_compute`, start and
  end timestamps) per partition with output row skew.
- Unsupported or omitted in this lesson: `PartiallySorted` and `Linear` input
  order modes, `RANGE` and `GROUPS` frame units, multiple window expressions in
  one operator, `WindowStateObserver`, custom SQL, cancellation, memory pool
  spilling, and native runtime metrics.

## Teaching scenario and UI

The [diagram](../../src/ui/lessons/boundedWindowAgg/BoundedWindowDiagram.tsx)
follows the [shared presentation rules](../PRESENTATION.md):

- One outer `BoundedWindowAggExec` box with a shared heading that remains
  visible during narrow-screen horizontal scrolling.
- One vertical lane per physical partition (`P0` at 1 partition; `P0` and `P1`
  side by side at 2 partitions), reading bottom to top from upstream sorted
  batches through the evaluation table and retained-state strip to emitted
  output batches above.
- Emitted output batches appear at the top edge only on their recorded output
  poll event, with the appended `win_sum` column highlighted using the shared
  `--computed` color role.
- Input batches, output batches, row order, and stream ends come directly from
  recorded DataFusion 56.0.0 WASM polls. The retained-state strip and playback
  timestamps are illustrative explanations of the pruning contract.
- Every batch supports click and keyboard inspection (`Enter` or `Space`), and
  `Escape` closes the details dialog. Reduced motion disables spatial travel.

## Validation

- [Core tests](../../tests/core/boundedWindowAgg.test.ts) verify DataFusion
  56.0.0 plan validation (`BoundedWindowAggExec` over `SortExec`, `mode=[Sorted]`),
  incremental emission before EOF, group-boundary pruning, running-sum and
  lookahead frames, row conservation across all six configurations, and explicit
  rejection of invalid settings, wrong plans, mutated window sums, reordered
  rows, error polls, and truncated recordings.
- [Browser behavior tests](../../tests/browser/boundedWindowAgg.spec.ts) verify
  picker navigation, single- and two-partition layouts, batch inspection, frame
  switching, rewind, reduced motion, and mobile scrolling.
- [Visual tests](../../tests/browser/boundedWindowAgg.visual.spec.ts) verify
  reviewed PNG baselines in both light and dark themes.
- Re-audit this contract when DataFusion, Arrow, physical optimizer rules, or
  the recording wrapper change.
