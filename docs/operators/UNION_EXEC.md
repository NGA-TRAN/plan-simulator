# UnionExec

Standalone lesson `union-exec`. Combines multiple input plans by concatenating
their partitions without merging or sorting rows. R/S/E/U cover the bounded
profile below. C is pending standalone review.

## Identity and evidence

Apache DataFusion **56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0**, [dependency lock](../../datafusion-wasm/Cargo.lock).
The Rust type and printed physical operator name are `UnionExec`. No aliases.

- [`coerce_schema`, `UnionExec`, `try_new`, `owning_input`, `compute_properties`, and `execute`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/union.rs#L65-L390)
- [`InterleaveExec` contrast in the same module](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/union.rs#L560-L660)
- [`ObservedStream`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L520-L593)
  and [baseline metrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr-common/src/metrics/baseline.rs#L39-L86)

## Scenario and settings

The [fixture and adapter](../../src/core/unionRecording.ts) use synthetic
in-memory tables with identical schema `(id Int32 NOT NULL, amount Int32 NOT NULL)`,
where `amount = id × 10`. Table `a` supplies IDs 1–5 across up to 2 partitions
(`[[1, 2], [3]]` in `A·P0` and `[[4, 5]]` in `A·P1`). Table `b` supplies IDs
10–12 in `B·P0` (`[[10, 11, 12]]`) and an empty second partition `B·P1` (`[]`).
Optional table `c` supplies IDs 20–21 in `C·P0` (`[[20, 21]]`).

| Control | Kind | Default and valid values | Execution effect | Visual effect |
| --- | --- | --- | --- | --- |
| Input A partitions | Scenario | `2` (`1` or `2`) | Sets partition count of `a` (`DataSourceExec`). | Adds or removes lane `A·P1` and shifts downstream output partition indices. |
| Input B partitions | Scenario | `1` (`1` or `2`) | Sets partition count of `b`. Selecting `2` adds empty partition `B·P1`. | Adds an output lane mapped to `B·P1`, confirmed empty only after its input end event. |
| Input C | Scenario / SQL | `0` (`Off` or `1 partition`) | Switches between 2-way `a UNION ALL b` and 3-way `a UNION ALL b UNION ALL c`. | Shows DataFusion flattening 3 inputs into one `UnionExec` with 3 children. |
| Playback | Display | Paused at 1× | Changing any setting records the new query immediately and pauses at zero. Seek, speed, theme, and reduced motion leave the recording unchanged. | Controls playback position and batch motion. |

Session settings use `batchSize = 4`, `targetPartitions = max(4, totalPartitions)`,
default optimizer settings, and the unbounded recording memory pool.

In the default 2 + 1 run (`SELECT id, amount FROM a UNION ALL SELECT id, amount FROM b`),
`UnionExec` exposes 3 output partitions:

- `P0 ← A·P0` returns `[1, 2]` and `[3]` (3 rows)
- `P1 ← A·P1` returns `[4, 5]` (2 rows)
- `P2 ← B·P0` returns `[10, 11, 12]` (3 rows)

Each lane streams independently. `P1` and `P2` finish before `P0` finishes its
second batch.

## Execution contract

- **Inputs and schema:** `UnionExec::try_new` requires at least 2 children to
  construct a `UnionExec` (0 inputs is an error; 1 input returns that single
  child directly). All inputs must have the same number of columns and matching
  `DataType` at each column index. When field names, nullability, or metadata
  differ, `coerce_schema` wraps the child in a zero-copy `ProjectionExec` using
  `CastExpr`.
- **Partitioning and mapping:** Output partitioning is
  `Partitioning::UnknownPartitioning(sum of input partition counts)`. No input
  distribution or ordering is required. `UnionExec::execute(partition, ctx)`
  locates the single owning `(input_index, local_partition)` by subtracting each
  child's partition count in order (`owning_input`), executes only that child
  partition, and wraps it in `ObservedStream` for baseline metrics. Out-of-range
  partition indices return an execution error.
- **Data flow, ordering, and completion:** Each output partition forwards whole
  `RecordBatch`es intact from its single owning child partition. There is no
  buffering, batch coalescing, sorting, or cross-partition communication.
  `calculate_union` computes the meet of child equivalence and ordering
  properties; within any output partition, input batch and row order are
  preserved, while there is no global order across output partitions.
  Boundedness and emission type are derived from the children.
- **Contrast with sibling operators:**
  [CoalescePartitionsExec](COALESCE_PARTITIONS_EXEC.md) gathers multiple
  partitions of a single child into 1 output partition. `InterleaveExec`
  requires every child to share an identical `Hash` or `Range` partitioning and
  interleaves same-indexed partitions so the output partition count equals a
  single input's partition count. `UnionExec` accepts differing partition
  counts and sums them into independent output streams.
- **Optimizer pushdowns and omitted features:** Upstream `UnionExec` supports
  projection pushdown (`try_swapping_with_projection`), heterogeneous filter
  pushdown (`handle_child_pushdown_result`), and limit copy-to-children
  (`LimitBehavior::CopyToChildren`). This standalone lesson models direct
  `UNION ALL` execution over bounded `DataSourceExec` memory tables. Schema
  coercion projections, `UNION` (distinct via `AggregateExec`), pushdowns,
  unbounded streams, injected errors, cancellation, and spill are outside the
  current fixture.
- **Metrics:** Each output partition records `BaselineMetrics` (`output_rows`,
  `output_batches`, `output_bytes`, `elapsed_compute`, and start/end
  timestamps) via `ObservedStream`. The lesson counts rows and batches from
  completed poll events rather than aggregated metrics.

## Teaching scenario and UI

The [diagram](../../src/ui/lessons/union/UnionDiagram.tsx) follows the
[shared batch flow rules](../PRESENTATION.md#operator-layout-and-batch-flow).
One outer `UnionExec` box spans all output partitions side by side, reading
bottom to top. Each lane aligns its pending input preview below, its partition
mapping and status (`P0 ← A·P0`) inside, and its emitted output stream above.
Input-plan brackets at the bottom group lanes by child plan (`Input A`,
`Input B`, `Input C`), and input-plan colors carry straight through from input
to output.

Per-lane completed polls are recorded directly from DataFusion 56.0.0 WASM.
Because the single-threaded browser runtime drains `try_join_all` partitions
sequentially when memory streams are immediately ready, the adapter assigns
independent per-lane teaching clocks staggered by 0.1 display units (`1.0u` per
input batch, `1.0u` per output batch, `0.5u` per stream end). This spacing is
illustrative and makes every event individually reachable on the playback
slider. It is not measured execution time or worker scheduling.

Click any batch or press Enter or Space to inspect its rows. Press Escape to
close the dialog. Reduced motion removes spatial travel while preserving all
snapshots. Narrow viewports scroll the entire diagram horizontally while keeping
the shared `UnionExec` heading visible.

## Validation

- [Core tests](../../tests/core/unionRecording.test.ts) verify the default 2 + 1
  mapping, all 8 partition/input combinations, empty partition confirmation,
  row conservation, snapshot determinism, invalid settings, and explicit
  rejection of mismatched plans, non-`UnionExec` plans, bad row contents, poll
  errors, and truncated recordings.
- [Browser behavior tests](../../tests/browser/union.spec.ts) cover stepping,
  rewind, keyboard batch inspection, empty partition observation, 3-input
  flattening, embedded hosting, reduced motion, and mobile scrolling.
- [Visual reference tests](../../tests/browser/union.visual.spec.ts) cover
  mid-run forwarding in light mode, 4-lane layout with an empty partition in
  dark mode, and 3-input mobile layout.

Re-audit on DataFusion, Arrow, optimizer, recorder, or fixture changes.
