# FilterExec · Which rows pass the filter?

Standalone `filter-exec` lesson. This is a separate operator above a memory
source, not Scan's illustrative “Filter while reading” option.

## Evidence and scope

Apache DataFusion **56.0.0** at
[`7e7ae72`](https://github.com/apache/datafusion/tree/7e7ae72a820e2bf87da1205b96639fba334ed2f7),
with [locked WASM dependencies](../../datafusion-wasm/Cargo.lock).
See [`FilterExec` and `FilterExecStream`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/filter.rs)
(`try_new`, `compute_properties`, `maintains_input_order`, `execute`,
`poll_next`) and the [batch coalescer](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs).
R/S/E/U: scoped to the source, executable fixture, adapter and presenter below.
The lesson does not parse arbitrary SQL or infer row identity from plan text,
timings or metrics.

## Shared playback

[`prepareFilter(plan, stream?)`](../../src/core/filterPlan.ts) accepts a named
nullable Int32 column, one of the comparisons below and the partition count.
The plan alone gives no decisions, counts or completion state. The optional
[stream](../../src/core/planStream.ts) supplies batches per partition, unique
batch and row IDs, cells, optional lineage, an output batch target and each
input's end time. An empty partition must be explicit.

`filterFrame(prepared, time)` previews work from `start` until `at`. At `at`
the model evaluates the batch, retains whole matching rows and drains ready
batches; EOF flushes any tail. The model uses the same scalar batch assembler
as Repartition, independently per partition. This is an illustrative eager
drain, not a measurement of downstream polls. The standalone lesson continues
to use actual recorded returns.

See [DataFusion 56 filtering](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/filter.rs#L1722-L1798),
[the half-target threshold](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs#L44-L55)
and [Arrow 60.2 filtered coalescing](https://github.com/apache/arrow-rs/blob/60.2.0/arrow-select/src/coalesce.rs#L883-L944).
Native DataFusion 56, target partitions 1, batch size 3 and the default
predicate returned `[2, 7, 8]` then `[9, 11]`. [Model checks](../../tests/core/filterPlan.test.ts)
compare both layouts and six predicate choices against the WASM recordings.

## Fixture and controls

[The lesson](../../src/core/filter.ts) runs `SELECT id, amount FROM sales WHERE
amount >= 20` by default. `id` is a unique, non-null Int32 and `amount` is a
nullable Int32. Four ordered batches contain rows 1–12:

- P0: `[10, 20, NULL]`, `[15, NULL, 5]`
- P1: `[50, 20, 45]`, `[NULL, 25, 10]`

**Partitions** selects this layout (2) or all four batches in one stream (1).
It also sets the session target partition count. The batch size target is 3.
These are scenario choices, not engine defaults. The SQL comparison is `>=`,
`>`, `=`, `<` with a preset integer threshold, or `IS NULL` with no threshold.
Settings run the new query immediately and pause at zero. Playback speed and seeking only
change the display.

## Execution and interpretation

One bounded input, no required sort or exchange. Each partition preserves its
schema and relative row order independently. Only TRUE passes: `NULL >= 20`
is UNKNOWN, whereas `NULL IS NULL` is TRUE. There is no global row order.
Each output stream pulls its input. A poll can consume multiple batches before
returning one. Matches can be combined across input batches within a partition;
EOF flushes any remainder. A rejected batch contributes no rows and does not
end the stream.

The default recording returns `[2]` on P0 and `[7, 8, 9]`, `[11]` on P1
(row IDs). One partition instead returns `[2, 7, 8]`, `[9, 11]`. These are
fixture observations, not a universal packing rule. `amount >= 60` yields no
output batches; `IS NULL` keeps rows 3, 5 and 10.

Per-partition source and filter batches and ends come from completed WASM
polls. The adapter verifies row values, order and IDs against its predicate
explanation. A changed plan, engine error or inconsistent recording is an
error, not a fallback simulation. The mask, matched count and matches awaiting
return are deductions, not recorded internals or memory metrics. The animation
aligns partition starts and inserts time for reading and explaining each batch.
It does not measure latency, worker placement or actual concurrency. Pause
does not cancel SQL. No fetch, projection inside FilterExec, pushdown, custom
expressions, spilling, cancellation or native metrics are modeled.

## Reading the diagram

Follow the [shared batch flow](../PRESENTATION.md#operator-layout-and-batch-flow):
one FilterExec box, one predicate, and one decision table per partition. Each
column reads bottom to top. The pending input tables move up until consumed;
the work area retains the latest batch and its decisions. Select a buffer
to inspect **Buffered** (rows held for assembly) and **Ready to return**
(formed batches waiting for the recorded return). Both are modeled using
the same per-partition assembler as shared playback. A group of more than
half the target can bypass an empty buffer. At input EOF the tail becomes
ready. Each ready batch must match the next recorded return in that partition,
including its boundary, row IDs and values. Only recorded returns emerge
above the operator. New batches push older ones up; **Inspect data** retains
their full history. On narrow displays, scroll the partitions sideways together.

At 5u in the default example, P0 still holds R2 after a rejected batch.
P1 has returned R7, R8 and R9. With one partition at 8u, R2, R7 and R8 are
ready together; R9 is already in the next buffer. At 10u the first three
have returned. These pauses illustrate the distinction, not native latency.

## Validation

All 74 control combinations (two partition layouts, four comparisons at nine
thresholds, plus IS NULL) matched the modeled per-partition batch boundaries
and values in both native DataFusion 56.0.0 and WASM, using the fixture
and settings above. This checks returns, not internal buffer observations.

Run `npm run build:datafusion` then `node --test tests/core/filter.test.ts`
to execute the pinned fixture and check both layouts, duplicates, NULLs,
empty output, coalescing and invalid recordings. Compare order within each
partition, never wall time or interleaving. Recheck the plan and boundaries
when upgrading the engine. [Browser tests](../../tests/browser/filter.spec.ts)
cover stepping, rewind, keyboard batch inspection, embedded state, settings
and mobile layout. [Visual checks](../../tests/browser/filter.visual.spec.ts)
cover both themes. Reduced motion disables batch travel; the inspector lists
input values, evaluated predicates and returned batches at the playhead.
