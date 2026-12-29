# WindowAggExec

Standalone lesson `window-agg-exec`. R/S/E/U cover the bounded profile below.
Step C remains pending until composition with upstream sort and repartition
lessons is scheduled.

## Identity and evidence

Apache DataFusion **56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0**, [dependency lock](../../datafusion-wasm/Cargo.lock).
The Rust type and printed operator name are `WindowAggExec`.
Contrast modes inside this lesson run `BoundedWindowAggExec` over the same
synthetic table so learners can compare full-partition buffering with
incremental streaming output.

- [WindowAggExec struct, constructor, properties, display, distribution, ordering, and execute](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/windows/window_agg_exec.rs#L40-L320)
- [WindowAggStream buffering, concat_batches, partition ranges, compute_aggregates, and poll_next_inner](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/windows/window_agg_exec.rs#L433-L554)
- [Baseline metrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr-common/src/metrics/baseline.rs#L39-L86)
- [Upstream cardinality test](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/windows/window_agg_exec.rs#L557-L598)

## Scenario and controls

The [fixture and adapter](../../src/core/windowAggRecording.ts) run SQL over a
synthetic memory table `sales(id Int32 NOT NULL, dept Utf8 NOT NULL, amount
Int32 NULL)` with six rows across two batches of three rows (session
`batchSize = 3`, unbounded memory pool, default optimizer rules):

- Batch 1 contains `(1, A, 20)`, `(2, B, 30)`, `(3, A, 20)`.
- Batch 2 contains `(4, A, 10)`, `(5, B, NULL)`, `(6, A, 40)`.

| Control | Kind | Default and valid values | Execution and visual effect |
| --- | --- | --- | --- |
| Window function | SQL / native | `SUM(amount) OVER (PARTITION BY dept)` (default), `SUM(amount) OVER ()`, `NTILE(2) OVER (PARTITION BY dept ORDER BY id)`, plus three `BoundedWindowAggExec` contrast modes (`SUM` running frame, `ROW_NUMBER`, `RANK`) | Selects between `WindowAggExec` (full-partition buffering until EOF) and `BoundedWindowAggExec` (incremental streaming output). Re-records a fresh DataFusion 56 WASM run. |
| Partitions | Scenario and session target | `1` (default) or `2` (locked to `1` for `SUM(amount) OVER ()`) | With `PARTITION BY dept` and `2` partitions, DataFusion inserts `RepartitionExec(Hash([dept], 2))` and `SortExec`, running two independent `WindowAggExec` lanes. |
| Playback, theme, reduced motion | Display | Paused at `1×`, system theme | Changes inspection timing and presentation only. Event order and row values remain fixed. |

In the default single-partition run for `SUM(amount) OVER (PARTITION BY dept)`,
upstream `SortExec` supplies two batches of three rows. Because `dept = A` has
four rows, `A` spans both input batches. `WindowAggExec` buffers all six rows
until input EOF, evaluates `dept = A` (`90`) and `dept = B` (`30`, ignoring the
`NULL` amount), and emits one six-row batch.

In the two-partition run, `P0` receives `dept = B` (2 rows in 1 batch) and `P1`
receives `dept = A` (4 rows across 2 batches). Each lane buffers until its own
input EOF and emits one combined batch independently.

In the `BoundedWindowAggExec` contrast modes (`SUM` with `ROWS BETWEEN
UNBOUNDED PRECEDING AND CURRENT ROW`, `ROW_NUMBER`, and `RANK`), DataFusion
emits output rows as each input batch arrives without waiting for input EOF.

## Execution contract

- One child input, schema extended by appending one column per window
  expression (`create_schema`).
- `required_input_ordering` requires the child to be ordered by `PARTITION BY`
  columns (if present), followed by `ORDER BY` columns (if present).
- `input_distribution_requirements` requests `Distribution::SinglePartition`
  when `partition_keys()` is empty, or `Distribution::KeyPartitioned` on the
  partition keys when repartitioning is allowed.
- `output_partitioning` preserves the input partition count.
- `maintains_input_order` returns `[true]`. `cardinality_effect` is `Equal`.
- `EmissionType::Final`. `WindowAggStream::poll_next_inner` loops over
  `self.input.poll_next_unpin(cx)` and pushes every `RecordBatch` into
  `self.batches: Vec<RecordBatch>` without returning output.
- On input EOF (`None`), the stream replaces `self.input` with
  `EmptyRecordBatchStream`, concatenates all buffered batches with
  `concat_batches`, returns `None` immediately when the concatenated row count
  is zero, splits contiguous `PARTITION BY` ranges via
  `evaluate_partition_ranges`, evaluates each window expression per partition
  slice, appends the computed columns, emits one combined `RecordBatch`, sets
  `self.finished = true`, and returns `None` on the next poll.
- Child errors propagate immediately without emitting unfinished rows.
- `WindowAggStream` does not register a `MemoryReservation` and does not spill
  to disk in DataFusion 56.0.0. Peak memory in a physical partition grows with
  the entire materialized input of that partition.
- Metrics expose `BaselineMetrics` (`output_rows`, `output_batches`,
  `output_bytes`, `elapsed_compute`, start/end timestamps) plus
  `with_output_rows_skew()`. This lesson counts recorded poll events and does
  not estimate memory bytes, wall time, or thread placement.
- Unsupported in this lesson: arbitrary SQL, custom user-defined window
  functions, multi-expression mixed `WindowAggExec` plans, unbounded streams,
  injected cancellation, and spill behavior.

## Teaching scenario and UI

Follow the [operator layout and batch flow checklist](../PRESENTATION.md#operator-layout-and-batch-flow):

- One outer operator box carries the operator name and window clause heading.
- Parallel physical partitions (`P0`, `P1`) sit side by side inside the box and
  scroll horizontally as one diagram on narrow viewports.
- Pending input batches sit below the box and travel upward into the operator on
  their recorded read events.
- Inside each partition work area, the partition buffer table displays buffered
  rows with `dept` group badges (`KEY_COLORS`) and the window result column
  (`—` until computed, then highlighted with `COLORS.computed`).
- Returned output batches emerge at the upper edge only on their recorded output
  event and move upward. Clicking or pressing Enter or Space on any batch opens
  the data inspector; Escape closes it. Reduced motion disables spatial travel
  while preserving all snapshots and states.

Recorded poll batches, row order, stream ends, and computed window values come
directly from DataFusion 56.0.0 WASM. The explicit `compute` step between input
EOF and output emission, plus the fixed display spacing between events, are
teaching illustrations.

## Validation

- [Core tests](../../tests/core/windowAggRecording.test.ts) validate all six
  modes across single and two-partition layouts, empty input, independent SQL
  value checking, blocking invariants (rejecting `WindowAggExec` output before
  input EOF), and malformed or truncated recordings.
- [Browser behavior tests](../../tests/browser/windowAgg.spec.ts) verify
  buffering before EOF, combined batch output, partition switching, contrast
  with `BoundedWindowAggExec`, keyboard batch inspection, rewind, and mobile
  layout.
- [Visual tests](../../tests/browser/windowAgg.visual.spec.ts) check light and
  dark themes in Playwright's Linux Docker image.

Re-audit on DataFusion, Arrow, optimizer, or recorder changes.
