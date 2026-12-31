# InterleaveExec

Standalone lesson `interleave-exec`. Research, executable fixture, recording
adapter and presenter (R/S/E/U) cover the bounded hash-partitioned profile
below. Composed full-plan support (C) remains pending.

## Identity and evidence

- Upstream project and version: Apache DataFusion 56.0.0, commit
  `7e7ae72a820e2bf87da1205b96639fba334ed2f7`, Arrow 60.2.0, pinned in
  [datafusion-wasm/Cargo.lock](../../datafusion-wasm/Cargo.lock).
- Source files and key methods:
  - [`InterleaveExec`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/union.rs#L650-L956)
    (`try_new`, `try_new_unchecked`, `compute_properties`, `check_invariants`,
    `execute`, `maintains_input_order`)
  - [`can_interleave`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/union.rs#L957-L976)
    (partitioning compatibility check)
  - [`CombinedRecordBatchStream`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/union.rs#L1037-L1099)
    (`poll_next`)
  - [`UnionExec`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/union.rs#L160-L380)
    (`try_new`, `owning_input`, `compute_properties`, `execute`) for contrast
  - [`EnforceDistribution` union rewrite](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/ensure_requirements/enforce_distribution.rs#L1930-L1955)
    and [`replace_interleave_with_union`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/ensure_requirements/enforce_distribution.rs#L806-L835)
  - [`ObservedStream`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L520-L593)
    and [baseline metrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr-common/src/metrics/baseline.rs#L39-L86)
- Printed name and Rust type: `InterleaveExec` (no aliases). The contrast mode
  plans `UnionExec` for the same SQL when
  `datafusion.optimizer.prefer_existing_union` is `true`.
- Progress: R/S/E/U completed for the bounded hash-partitioned scenario below.
  C pending.
- Supported modes and configurations: 2 or 3 hash-partitioned input branches
  (`Hash([k@0], P)` with `P` equal to 2 or 3), `InterleaveExec` default mode
  and `UnionExec` contrast mode via `prefer_existing_union`, non-null `Int32`
  key `k` and `Int64` aggregate `total`, bounded memory tables.
- Unsupported modes and known approximations: `Partitioning::Range` inputs,
  schema coercion across differing nullability or metadata, unbounded streams,
  injected child errors, runtime cancellation, spill, and aggregate metric
  timings are omitted from this lesson.

## Scenario and settings

The [adapter](../../src/core/interleaveRecording.ts) registers synthetic memory
tables `a`, `b`, and (when 3 inputs are selected) `c`, each with non-null
`Int32` columns `(k, v)` split across two input partitions. Table `a` holds
keys `1..8` with `v = 10 + k`. Table `b` holds keys `1..8` with `v = 100 + k`.
Table `c` holds keys `1, 2, 4, 6` with `v = 200 + k`, leaving partition P2
empty in branch C when `targetPartitions` is 3.

The SQL unions per-branch grouped totals:

```sql
SELECT k, SUM(v) AS total FROM a GROUP BY k
UNION ALL
SELECT k, SUM(v) AS total FROM b GROUP BY k
```

When 3 inputs are selected, a third `UNION ALL` branch aggregates table `c`.
Each branch plans `AggregateExec(FinalPartitioned)` above
`RepartitionExec(Hash([k@0], P))`, so every child of the union shares the exact
same `Partitioning::Hash([k@0], P)` layout.

| Control | Kind | Default and valid values | Execution effect | Visual effect |
| --- | --- | --- | --- | --- |
| Operator | Session/optimizer (`datafusion.optimizer.prefer_existing_union`) | `InterleaveExec` (`false`), contrast `UnionExec` (`true`) | `InterleaveExec` keeps `P` output partitions and preserves `Hash([k@0], P)`. `UnionExec` produces `inputs × P` output partitions with `UnknownPartitioning`. | Switches between `P` interleaved output lanes and `inputs × P` separate output lanes. |
| Partitions | Session/scenario (`targetPartitions`) | 3 (valid: 2, 3) | Sets the hash partition count `P` on every input branch and on `InterleaveExec` output. | Changes the number of partition lanes rendered side by side. |
| Inputs | Scenario (number of `UNION ALL` branches) | 2 (valid: 2, 3) | Adds a third hash-partitioned branch `c` (with an empty P2 when `P = 3`). | Adds branch C previews, status rows, and purple batch identity. |
| Speed, seek, theme, reduced motion | Display | Paused at 1× | None. Does not alter recorded batches or poll order. | Changes playback pacing, color scheme, or spatial travel. |

Runtime settings are fixed to `batchSize = 2`, default optimizer rules aside
from `prefer_existing_union`, and an unbounded memory pool. Changing any
setting records a fresh query immediately and pauses at zero.

## Execution contract

- Inputs: two or more `ExecutionPlan` children with compatible schemas (same
  column count and types; `union_schema` merges nullability and metadata and
  `coerce_schema` wraps mismatched children in a `ProjectionExec`).
- Required partitioning and ordering: `InterleaveExec::try_new` and
  `check_invariants(InvariantLevel::Executable)` require `can_interleave` to
  hold. Every child must have the exact same `Partitioning::Hash(exprs, n)` or
  `Partitioning::Range(spec)`. Ordering is cleared (`maintains_input_order`
  returns `vec![false; inputs.len()]`). Boundedness and emission type are
  derived from the children.
- Output partitioning and cardinality: `InterleaveExec` preserves the shared
  `Partitioning::Hash` or `Partitioning::Range` with the same partition count
  `P`. Downstream operators that require `Hash([k@0])` can run without another
  `RepartitionExec`. By contrast, `UnionExec` outputs
  `UnknownPartitioning(sum of child partition counts)` and maps each output
  partition directly to one `(input_index, local_partition)` pair.
- Per-partition execution: `InterleaveExec::execute(partition, context)` opens
  child `partition` on every input plan and wraps the resulting streams in a
  `CombinedRecordBatchStream` inside `ObservedStream` (with `fetch = None`).
  Output partitions share no runtime state or synchronization with each other.
- Polling and interleaving: on each `poll_next`, `CombinedRecordBatchStream`
  picks a starting index with `tokio::macros::support::thread_rng_n` and polls
  active child streams cyclically until one yields `Ready(Some(batch))` or all
  active streams return `Pending`. Ready batches are forwarded intact without
  re-batching, sorting, or waiting for other branches. When a child yields
  `Ready(None)`, it is removed with `swap_remove`. Output partition `p` yields
  `Ready(None)` only after every child stream for partition `p` has ended.
- Errors and empty inputs: a child error propagates immediately and fails the
  lesson. An empty child partition ends immediately on poll while sibling
  branches continue supplying batches to that output partition.
- Memory and metrics: `InterleaveExec` allocates no row buffer or spill state.
  `BaselineMetrics` records per-partition `output_rows`, `output_batches`,
  `output_bytes`, `elapsed_compute`, and start/end timestamps. This lesson
  counts completed polls directly instead of reading aggregated metrics.

## Host-scheduled physical plan

[`prepareInterleave({ inputs, partitions }, streams?)`](../../src/core/interleavePlan.ts)
models the supplied `InterleaveExec` node for shared playback without running
SQL. Both `inputs` and `partitions` must be positive safe integers, and any
unmodeled physical option is rejected. Without `streams`,
`interleaveFrame(prepared, time)` returns the validated plan with no snapshot
or work estimate.

When `streams` is supplied, the host provides one complete
[PlanStream](../../src/core/planStream.ts) per input branch, each with
`partitions` partitions. Batch and row IDs must be unique across all branches.
Output partitions execute independently. For each output partition `p`, `at`
determines batch delivery and `start` only previews work. When two batches from
different branches arrive at the same `at` in partition `p`, `order[p]` must
list all batch IDs for partition `p` in delivery order while preserving
per-branch order and non-decreasing timestamps. Empty batches are forwarded
intact, and output partition `p` ends only after every branch's `endAt[p]` is
reached.

[Model tests](../../tests/core/interleavePlan.test.ts) verify plan-only
inspection, validation of invalid counts, options, duplicate IDs, and illegal
orders, independent per-partition completion, rewind stability, and parity with
recorded DataFusion 56.0.0 `InterleaveExec` outputs.

## Teaching scenario and UI

Follows the [shared batch flow rules](../PRESENTATION.md#operator-layout-and-batch-flow).

- Outer box: one box represents the physical operator (`InterleaveExec` or
  `UnionExec`), with output partitions arranged side by side in a single row.
  On narrow screens the diagram scrolls horizontally as one unit.
- Bottom to top per lane: pending input batches appear below each lane,
  colored by input branch (blue for A, amber for B, purple for C) with `From`
  labels such as `A · B1`. Inside each lane, branch status rows track whether
  each contributing input stream is waiting, active, ended, or empty. Returned
  batches emerge above the upper edge only on their recorded output poll.
- Evidence vs. illustration: plan structure, hash partition assignments, batch
  rows, and per-partition poll order come directly from the DataFusion 56.0.0
  WASM recording. Cross-partition timing stagger (0.1 teaching units per output
  partition) and batch travel motion are illustrative so parallel lanes advance
  together while every event stays reachable with **Next event**.
- Accessibility: batches open in a modal table on click, Enter, or Space, and
  close with Escape. Reduced motion disables spatial travel while keeping the
  same snapshots. **Inspect data** lists all received input batches and
  returned output batches at the current playhead.

## Validation

- [Core tests](../../tests/core/interleave.test.ts): verify all 8 setting
  combinations (`partitions ∈ {2, 3}`, `inputs ∈ {2, 3}`,
  `mode ∈ {interleave, union}`), confirm `InterleaveExec` preserves hash
  partitioning while `UnionExec` multiplies partition count, verify key
  co-location per partition, row multiset conservation, empty branch handling
  in 3-input P2, snapshot invariants, and explicit rejection of invalid configs,
  wrong operator plans, missing hash partitioning, corrupted rows, premature
  ends, and truncated recordings.
- [Browser behavior](../../tests/browser/interleave.spec.ts) and
  [visual checks](../../tests/browser/interleave.visual.spec.ts): cover
  navigation, `InterleaveExec` vs. `UnionExec` mode switching, stepping,
  keyboard inspection, rewind, reduced motion, embedded dark mobile layout,
  and light/dark visual baselines.

Re-audit on changes to DataFusion, Arrow, optimizer rules, or the WASM recorder.
