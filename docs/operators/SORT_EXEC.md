# SortExec lesson

Status: standalone Full sort and TopK lesson for individual review.
ID: `sort-exec`.
R/S/E/U implemented for one to four partitions. C covers the focused
[Merge with OFFSET](SORT_PRESERVING_MERGE_EXEC.md#connected-example-skip-2-fetch-3)
recording, not a general composable scheduler. Later profiles remain proposals.

## Evidence

The lesson runs Apache DataFusion **56.0.0** in the browser, with
[locked dependencies](../../datafusion-wasm/Cargo.lock). See
[`SortExec` at `7e7ae72`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L1525-L1879)
for output partitioning, input distribution and execution. The lesson runs
`SELECT k, v FROM t ORDER BY k ASC` (or `DESC`), optionally with `LIMIT K`,
over a bounded memory table with no declared input ordering and no memory limit. The session
target matches the number of supplied partitions. No worker placement or
parallel timing is inferred from this setting.

The original source audit and native single-partition reference below use
Apache DataFusion **55.2.0**, commit `500744d5c25499055e3b2ca46b022bc425989203`,
locked arrow-ord 59.2.0 (`782e5a685501a9db6cc8e9a3b7cbff894940c47a`).
[Source hashes](../research/sort-55.2-sources.json). Observations were made with
`datafusion-cli 55.2.0` on synthetic CSV files. The checked-in
[native reference](../../fixtures/sort/README.md) pins 56 full-sort cases.

[sort.rs]: https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/sorts/sort.rs
[topk]: https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/topk/mod.rs
[config]: https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/common/src/config.rs

Printed names are `SortExec` and, with a fetch, `SortExec(TopK)`. The indent
display is `SortExec: expr=[k@0 ASC NULLS LAST], preserve_partitioning=[true]`
or `SortExec: TopK(fetch=3), expr=[...], preserve_partitioning=[...]`, optionally
followed by a dynamic `filter=[...]` and `sort_prefix=[...]`
([DisplayAs, lines 1198–1250][sort.rs]). `PartialSortExec` and
`PartitionedTopKExec` are separate operators and outside this lesson.

## Shared playback

[`prepareSort(plan, stream?)`](../../src/core/sortPlan.ts) models a small,
bounded in-memory input with **no declared ordering**. Supply `partitions`,
`preservePartitioning`, a nullable Int32 `column` and `direction` (`asc` or
`desc`). `nullsFirst` defaults to true for descending only. Omit `fetch` or
use `null` for full sort; a positive integer selects TopK. Without partition
preservation there must already be exactly one input partition. The model
rejects other plan options. It does not model an ordered prefix, spill, memory
limits, multiple runs, pushdown into the source or a planner.

`sortFrame(prepared, time)` reads the host playhead in either direction.
Without a [stream](../../src/core/planStream.ts), work and snapshot are unknown.
Otherwise supply complete batches, per-partition `endAt` and one `outputBatchSize`.
`start` previews a batch; `at` admits its rows. The snapshot shows retained
rows in arrival order, then all output chunks at that partition's EOF, preserving
row IDs, cells and lineage. This eager drain is illustrative, not measured
poll timing. Empty partitions emit no batches.

For TopK, nonempty batches in different partitions need distinct `at` times:
the model rejects ambiguous shared-filter order. The batch sees the preceding
shared cutoff and can tighten it only after local selection. Stable truncation
keeps earlier equal keys as one deterministic choice, not a guarantee about
native tie survivors or heap layout. See DF56
[small in-memory sort](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L685-L730),
[execution](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L1768-L1864)
and [TopK filtering and emission][topk]. The [model tests](../../tests/core/sortPlan.test.ts)
check drained WASM TopK batch keys for 1–4 partitions in both directions
using the recorded input order. See also the
[native two-partition check](SORT_PRESERVING_MERGE_EXEC.md#shared-playback).

## Execution contract

`SortExec::execute` ([lines 1367–1453][sort.rs]) chooses one of four streams for
each partition:

| Input already satisfies the ordering | Fetch | Stream |
| --- | --- | --- |
| yes | none | Input stream returned unchanged; no sort work |
| yes | `Some(n)` | `LimitStream` taking the first n rows |
| no | `Some(n)` | `TopK` heap of n rows, emitted after the input ends or early completion |
| no | none | `ExternalSorter`: buffer, sort, optionally spill, then merge |

### Partitioning and emission

- `preserve_partitioning=true` sorts each input partition locally and
  keeps the input partitioning. Required input distribution is unspecified.
  Output is one sorted stream per partition, with no order across partitions.
  The planner places `SortPreservingMergeExec` above it for a total order.
  TopK heaps are local but their dynamic filter is shared.
- `preserve_partitioning=false` declares `Distribution::SinglePartition` input
  and reports one output partition ([lines 1129–1141 and 1268–1277][sort.rs]).
  The `with_preserve_partitioning` doc comment says it "sorts and merges all input
  partitions", but the distribution requirement means the planner must first
  reduce input to one partition. The merging is not performed by SortExec itself.
- Unsorted input gives `EmissionType::Final` ([compute_properties, lines 1143–1196][sort.rs]).
  An unbounded unsorted input is marked as requiring infinite memory.
- Output schema equals input schema. Cardinality is equal without fetch and
  at most `fetch` per partition with it ([lines 1485–1491][sort.rs]).

Observed plans with three single-file CSV groups (`target_partitions=3`):

```text
SortPreservingMergeExec: [k@0 ASC NULLS LAST]
  SortExec: expr=[k@0 ASC NULLS LAST], preserve_partitioning=[true]
    DataSourceExec: file_groups={3 groups: ...}

SortPreservingMergeExec: [k@0 DESC], fetch=2
  SortExec: TopK(fetch=2), expr=[k@0 DESC], preserve_partitioning=[true]
    DataSourceExec: file_groups={3 groups: ...}
```

With `target_partitions=1` the same query plans a single
`SortExec: ..., preserve_partitioning=[false]` over one file group.

### Full sort (`ExternalSorter`)

1. Each non-empty input batch reserves memory. The estimate is the batch size
   plus its sliced size, roughly 2× ([insert_batch, lines 321–332][sort.rs]).
   When spilling is possible, `sort_spill_reservation_bytes` (default 10 MiB) is
   also held as merge headroom ([lines 783–797][sort.rs]).
2. If the reservation fails and batches are buffered, those batches are
   sorted, merged into one run and written to an Arrow IPC spill file. The new
   batch is then retried. With nothing buffered, the error is a resources-exhausted
   failure with configuration hints ([lines 799–821][sort.rs]).
3. At input end ([sort, lines 347–382][sort.rs]):
   - with spills, remaining memory batches are spilled too and all spill runs are
     streamed through a merge;
   - with one buffered batch, it is sorted alone;
   - below `sort_in_place_threshold_bytes` (default 1 MiB), all batches are
     concatenated and sorted once;
   - otherwise each batch (or, for single-column sorts, each coalesced run up to
     the threshold) is sorted, and the sorted runs are merged
     ([in_mem_sort_stream, lines 592–670][sort.rs]).
4. Sorted data is emitted in chunks of `batch_size` rows (default 8192).

The default `RuntimeEnv` uses an unbounded memory pool, so spilling requires an
explicitly limited pool. Sorting uses Arrow's `lexsort_to_indices`, documented as
[unstable](https://github.com/apache/arrow-rs/blob/782e5a685501a9db6cc8e9a3b7cbff894940c47a/arrow-ord/src/sort.rs#L880).
Equal keys have no guaranteed relative order. Default null ordering is
`nulls_max` ([config line 314][config]): ASC puts NULLs last, DESC first.

### TopK

In DataFusion **56.0.0**, [TopK::insert_batch and find_new_topk_items,
lines 405–522][topk] first apply the shared filter to the batch. Surviving
rows compete for at most K places in that partition's heap. Once full, its
worst key is the local cutoff. Only a strictly better key replaces a candidate.
A new tie at the cutoff is rejected; if several current candidates share the
worst key, SQL does not say which one a later better row will evict.

At the end of a batch a full heap can tighten the **shared** threshold
([lines 546–705][topk]). This does not retroactively remove candidates in
other heaps. A later batch in any partition must beat the published key, even
if its local heap is not full. The comparison follows the sort direction and
NULL placement. In particular a DESC NULLS FIRST cutoff of NULL admits nothing;
an ASC NULLS LAST cutoff of NULL admits any non-NULL key. An unset cutoff is
different from both.

For this unsorted memory input the sort reads to EOF. Early completion with
an ordered prefix ([lines 707–785][topk]) and scan pruning are outside this
lesson. [TopK::emit, lines 836–877][topk] returns the retained rows in order,
sliced into `batch_size` chunks. K bounds the number of candidates, not memory
in bytes: rows can retain references to their source batches.

### Metrics

Observed with `EXPLAIN ANALYZE` (`analyze_level = 'dev'`):

```text
SortExec: ... metrics=[output_rows=12, elapsed_compute=…, output_bytes=248.0 B,
  output_batches=3, spill_count=0, spilled_bytes=0.0 B, spilled_rows=0]
SortExec: TopK(fetch=3), ..., filter=[k@0 < 3], metrics=[output_rows=3,
  elapsed_compute=…, output_bytes=60.0 B, output_batches=1, row_replacements=6]
```

Metrics are per partition and aggregated in display. They do not reveal when
input arrived, how batches were assigned to runs, or tie order.

## Teaching scenario

Learning questions:

1. Why must a sort read all of its input before emitting the first row, unlike
   Projection?
2. What does `preserve_partitioning` change, and why does a parallel plan need a
   merge above the sort?
3. How does TopK answer `ORDER BY … LIMIT K` with at most K candidates per partition?

The default input has two partitions with three 4-row batches in total, sorted by
nullable `k INT ASC NULLS LAST`, with teaching `batch_size = 4`:

| Batch | Rows (k, v) |
| --- | --- |
| B1 | (7,a), (3,b), (NULL,c), (5,d) |
| B2 | (1,e), (5,f), (9,g), (2,h) |
| B3 | (4,i), (8,j), (3,k), (6,l) |

In the default 56.0.0 recording P0 receives B1 and B3, returning keys
`3 3 4 5` then `6 7 8 NULL`. P1 receives B2 and returns `1 2 5 9`. The
partition-local results are the lesson output, not the SQL query result.

With **one partition**, expected output observed natively: `1e 2h 3b 3k 4i 5d 5f 6l 7a 8j 9g
NULL-c`, in three 4-row batches. The order of tied 3s and 5s is not guaranteed;
compare tie groups as multisets. DESC gives `NULL-c 9g 8j 7a 6l 5d 5f 4i 3b 3k 2h 1e`.

Expected `TopK(fetch=3)` ASC, observed natively: `1e 2h 3b` with
`row_replacements=6` and final filter `k < 3`. The trace below is deduced from
the source; only the result, final filter and count were observed:

| After | Heap (boundary first) | Replacements |
| --- | --- | --- |
| Batch 0 | 7a, 3b, NULL-c fill the heap; 5d replaces NULL-c → 7a, 5d, 3b; filter `k < 7` | 4 |
| Batch 1 | 9g fails the filter; 1e replaces 7a; 5f ties boundary 5; 2h replaces 5d → 3b, 2h, 1e; filter `k < 3` | 6 |
| Batch 2 | All four fail `k < 3`, including 3k, which equals the boundary | 6 |

With **two partitions**, Fetch **First 3** and the other defaults, the
56.0.0 standalone recording returns keys `3 3 4` from P0 and `1 2` from P1.
P0's inferred final cutoff of 4 excludes P1's 5 and 9 before its set fills.
These five rows are the two local outputs, not the SQL result. A different
partition polling order could change the shared filter's effect.

## Standalone controls

Valid changes immediately re-record the example and pause at zero. An empty
or invalid custom fetch leaves the current run intact. Default example
restores the controls and starts a fresh paused recording.

Assign whole input batches to partitions in turn, starting at P0. This is
fixture construction, not a simulated exchange. More partitions than batches
produce empty partitions. One partition gives `preserve_partitioning=false`.
With two to four, the recorded sort preserves partitioning; the separate
`SortPreservingMergeExec` above it is excluded from the lesson and inspectors.

| Control | Kind | Default / choices | Effect |
| --- | --- | --- | --- |
| Partitions | Scenario and session target | 2; 1–4 | One buffer and sorted output per input stream |
| Direction | Native sort option | ASC NULLS LAST; DESC NULLS FIRST | Changes output order and NULL placement |
| Rows per batch | Scenario and teaching `batch_size` | 4; 1–4 | Input batch size and output chunk size |
| Input batches (total) | Scenario | 3; 1–6 | Changes the number of batches distributed across all partitions |
| Fetch | Native sort fetch via SQL `LIMIT` | All rows; First 1–24 | Full sort or TopK, with up to K candidates per partition |
| Playback / seek | Display | 1×, paused | No effect on results or event order |

Visible states **per partition**, with no global barrier:

1. **Buffering or selecting.** Full sort keeps every input row. TopK shows
   candidates best first (not heap layout), the current local cutoff and the
   latest inferred decision: keep, evict or reject. Rejections identify whether
   the batch filter or local cutoff excluded the row. Nothing has returned yet.
2. **Sort.** At input end, retained rows move into their recorded output order.
   A nonempty full sort sorts one batch directly or combines its small batches first.
3. **Emitting.** Sorted chunks leave in order. An empty partition returns
   no batches. The lesson completes after every output ends.

Other batch settings take rows from the default fixture's key/value sequence in
order, repeating it with fresh row IDs as needed. The pinned native reference
covers the single-partition settings. Tied keys stay in the fixture. The
guide says their relative order is not guaranteed, and tests compare each tie
group as a multiset. The 1 MiB
threshold is not a control. It is mentioned only to explain that larger inputs
use sorted runs and a merge.

The separate [SortPreservingMergeExec lesson](SORT_PRESERVING_MERGE_EXEC.md)
starts at the locally sorted returns and shows how DataFusion produces global order.

## Later profiles

Each needs its own review before it is added:

- Already sorted input: pass-through, or LimitStream with fetch.
- Sorted runs and merge for larger input, then spilling under a memory limit.

## Implementation and validation

The lesson runs its own input through DataFusion 56.0.0 in the page, with the
shared [in-browser DataFusion](../../datafusion-wasm/README.md), which records
every plan node. It needs `npm run build:datafusion`.
`src/core/sortRecording.ts` turns a recording into the lesson's run. Input
batches, the end of input and each output batch with its rows are measured.
The rows held inside the operator are deduced from the batches read so far.
In full sort each partition keeps its own recorded poll order on an independent teaching
clock: two units per input batch, one to input end, one per output batch, 0.1
to output end. Overlap across partitions is illustrative. The default P1
returns at 4 while P0 reaches input end at 5. Unexpected plan shapes and
incomplete streams fail explicitly.

For multi-partition TopK, `drainSort` selects the optimized `SortExec(TopK)`
as the recording root. A limited merge can stop polling its children before
their final batches or EOF; the lesson never fills gaps in such a trace.
Instead it records each local stream to completion, including explicit input
and output ends. No merge is executed for this standalone TopK recording.

`src/core/topK.ts` preserves the cross-partition order of recorded batches,
inserting an inferred decision for each row. Teaching spacing is one unit to
each input batch, input end or output batch, 0.8 per decision and 0.1 to
output end. Tied eviction choices are constrained by the recorded survivor
identities; intermediate sets and thresholds are not engine measurements.
The lesson checks the plan's structured fetch and sort key, batch sizes,
partition membership, unique identities, keys, output order and the final
candidate set. The [native DF56 harness](../../tools/reference/limit.ts)
also checks drained TopK with one to four partitions. `LIMIT 0` can optimize
away the sort and is not a setting here.

The earlier model, `src/core/sort.ts` (`SortMachine`), remains as a test
oracle. It sorts with JavaScript's stable sort. Native ties are unordered, so
tests compare its tie groups as multisets. For all 192 full-sort UI settings the WASM
tests check partition membership, local input end before output, batch sizes,
and ordered keys against the native fixture restricted to each partition's rows.
This restriction is a deduction, not a native multi-partition trace.

`src/ui/lessons/sort/SortDiagram.tsx` follows the [shared presentation
rules](../PRESENTATION.md#operator-layout-and-batch-flow): one box with
parallel columns, pending batches below and actual returns above. Partition
bands stay the same on both sides; `From` identifies the original input
batch, not a third SQL column. Rows reorder in place in a vertical buffer,
continuing in a second column above 12 rows to bound the height. Reduced
motion snaps to the same order. Inspect data and Sorted rows group results
by partition, including rows that have scrolled out of view.

Tests are in `tests/core/sort.test.ts`, `tests/core/sortRecording.test.ts`,
`tests/core/limitNative.test.ts`, `tests/browser/sort.spec.ts` and
`tests/browser/sort.visual.spec.ts`; see [the testing guide](../TESTING.md).
Already-sorted input, the sorted-runs merge
path and spill need their own native cases before they are added. Re-audit on
any DataFusion or arrow-ord upgrade, especially changes to the TopK filter and
early completion.
