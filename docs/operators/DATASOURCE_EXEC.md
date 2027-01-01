# DataSourceExec: file scans and in-memory batches

The Scan lesson has two illustrative file examples and **In-memory scans**.
The file examples use the DataFusion 55.2 source audit below. Native
DataFusion 56 checks cover [two CSV orders](#native-check-fixed-csv-groups)
and [uneven Arrow IPC groups and file boundaries](#native-check-uneven-groups-and-file-boundaries).
Memory assignments and output boundaries were checked separately with
DataFusion 56. Neither profile predicts performance.

## In-memory scan: before the first poll

The [model](../../src/core/memoryScan.ts) consumes a structured physical scan
plan. It does not run an optimizer or parse plan text. For this memory source,
`partitions` fixes the scan partition count and `partition_sizes` counts
assigned batches, not rows. The lesson supports 1–4 scan partitions and 0–64
batches per partition. Mismatched counts or duplicate IDs within a partition
are errors. A slot in an unannotated plan is not an original batch ID.

**Input partitions** describe the original dataset, not an upstream operator.
The **target partition count** is a request, not a guaranteed result. Each
**scan partition** in the physical plan produces one **output stream** when
executed. The number of streams does not establish the number of workers.

With **Physical plan and input data**, input partition 0 contains B1–B8 and
input partition 1 contains B9–B16. Each batch holds 1,024 consecutive non-null
Int32 ride IDs, starting at zero, with no declared ordering. At time zero,
compare both groupings by batch ID and color. The input partitions sit outside
the operator; one `DataSourceExec` encloses all planned scan partitions.
**Next event** shows the planned
scan partitions ready for polling. No batch has moved. Changing the example
selects a different checked configuration and resets playback.

- **More scan partitions:** target 4, batch size 1,024. The plan assigns `[4, 4, 4, 4]`;
  observed IDs place B1–B4 in P0, B5–B8 in P1, B9–B12 in P2 and B13–B16 in P3.
- **Uneven scan partitions:** target 3, batch size 1,024. The plan assigns `[6, 5, 5]`.
  P1 spans both original groups. The model must not rebalance the plan.
- **Splitting RecordBatches:** target 4, batch size 512. The four-partition assignment is
  unchanged. Each read now returns two 512-row pieces over two polls; 16
  assigned batches yield 32 returns, still totaling 16,384 rows.

Switch **Input information** to **Physical plan only** to start at the
planned slots. Original groups, batch size, target and row counts are unknown.
Both four-partition configurations have the same scan plan. Model one return
per slot, not a recorded output count. Zero rows have moved before polling;
after a read of unknown size, the row totals are unknown.

**Filter after scan** selects a plan with a separate `FilterExec` above
`DataSourceExec` in either mode. It is not reader pushdown or a generic SQL
interpreter. As in both file examples, filtering starts off and **Rows kept
(%)** defaults to **30%**. Whole numbers from 0 to 100 are valid. Changes
reset playback immediately; invalid edits leave the last valid run visible.
Switching input information preserves the toggle and percentage.

**Physical plan only:** the example predicate stays `ride_id % 2 = 0`.
The plan does not tell us how many ride IDs are even. The percentage is an
explicit simulation assumption, not a change to the predicate. To illustrate
packing, assume each slot returns a full batch of the same unknown capacity.
Track the buffer and outputs in percentage points of that capacity, not rows.
At 30%, four returns in one partition contribute 120%: a modeled full batch
and a 20% remainder at EOF. This is one possible grouping, not a prediction
of actual batch or row counts. Even at 0% (no modeled output) or 100%,
the plan supplies no measured counts.

**Physical plan and input data:** the scan still returns all 16,384 rides.
At 50% the predicate keeps even IDs (`ride_id % 2 = 0`). For other values,
the lesson selects `ride_id % size < floor(size × percent / 100)`, where
`size` is the scan return size (1,024 or 512). Each fixture return starts at
a multiple of `size`, so this keeps the first matching rows in that return.
The percentage chooses a teaching predicate, not a DataFusion setting or an
estimate of selectivity inferred from a plan.

For these uniform returns, DataFusion 56 bypasses coalescing when more than
half the target size matches. Otherwise, FilterExec combines matches within
each partition, emitting full batches and any nonempty remainder at EOF.
At 30%, four 1,024-row batches each contribute 307 matches: 1,024 rows are
returned together and another 204 from the fourth batch at EOF. At 75% each
returns 768 rows separately. At 0% the filter emits no batches.
At the default 30% the four-partition example returns 4,912 rides.
At 50% the filter returns 8,192 rides:
8 batches for the default example, 9 for the uneven example (P1 and P2 end
with 512 rows each), and 16 for the split example. The inspector lists each
return and the scan batches that contributed to it.

Select a dashed [FilterExec buffer](../../src/ui/common/OutputBuffer.tsx) to
inspect which scan batches still contribute matches in that partition.
**Buffered** shows rows against the target with input data, or modeled fill
with only a plan. A full batch returns in the step that fills it.

**Next event** separates scan returns from filter consumption by 0.7 teaching
units. The schedule polls each open stream once per unit until EOF, including
one poll for an empty stream. This illustrates the handoff, not a queue,
measured latency or worker placement. One native filter poll may drive several
scan polls. **Inspect data** keeps both return histories.

This profile excludes other predicates, fetch, ordered-source redistribution,
arbitrary split sizes, backpressure, errors and cancellation.

### Reuse with a shared playhead

Full Plans can use [the frame interface](../../src/core/memoryScanFrame.ts)
without mounting `MemoryScanLesson` or running the standalone scheduler:

1. Call `prepareMemoryScan({ partitions, partitionSizes, batches, ordering })`
   once per plan. Each entry of `batches[p]` is `{ id, rows?, lineage? }` in
   planned read order. `rows: 0` is distinct from missing. Optional lineage
   is `{ partition, batchId }` at the input, not the planned scan partition.
   Omit `batches` for plan-only slots. Declared ordering is per partition
   (`{ scope: "partition", ascending: ["station_id", "start_hour"] }`).
   It describes the input; the presenter never sorts it or asserts global order.
2. Supply one `ScanLaneSchedule` per scan partition. `readAt[i]` is the shared time
   the stream consumes assigned batch `i`. Each return has its own `at`, `id`,
   zero-based `input` index in that partition and optional `rows`. Several returns
   may reference the same input. Missing `endAt` means EOF is not established.
3. For each host playhead value, pass `scanFrame(scan, schedules, time)` as
   `frame` to [MemoryScanFlow](../../src/ui/lessons/source/MemoryScanFlow.tsx)
   and provide `inspect(content)` to open the host inspector. The host owns
   playback, pause and ordering between operators. Rewind projects an earlier
   frame; it never launches a new scan.

The host contract test uses `[28, 14, 14, 10]`, 256 rows per full batch and
final counts `[109, 184, 183, 36]` (16,384 rows). It checks an independently
delayed return and partial lineage. This tests the interface, not a second
implementation of range partitioning or an end-to-end Full Plans run.

### Evidence and reproduction

Apache DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`),
Arrow 60.2.0, [locked recorder](../../datafusion-wasm/Cargo.lock).
The [optimizer](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/ensure_requirements/enforce_distribution.rs#L1706-L1718)
can request source redistribution. [DataSourceExec](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/source.rs#L425-L477)
delegates that request and wraps opened streams for batch splitting.
[MemorySourceConfig](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L81-L167)
prints batch counts. Its [unordered path](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L641-L685)
groups whole batches by row count and can decline the request. The supplied
target alone is not a plan. These fixtures have no `RepartitionExec`.
See [FilterExecStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/filter.rs)
and [batch coalescing](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs)
for the separate filter stage.

Run `node --test tests/core/memoryScan.test.ts` after building WASM.
The [test](../../tests/core/memoryScan.test.ts) runs `SELECT ride_id FROM rides`
with and without `WHERE ride_id % 2 = 0` on a MemTable with the settings above
and no optimizer overrides. Compare the plan, per-partition batch membership
and lengths, and all IDs as a multiset. The WASM tests also compare predicates,
batch lengths and contributing scan IDs at 0, 1, 30, 49, 51, 75 and 100%
across all three examples.
The same three cases were checked with the [native example](../../datafusion-wasm/examples/native.rs)
using a single Int32 column `i` and `SELECT i FROM rides` with and without
`WHERE i % 2 = 0`. These reference runs validate the fixtures; the UI never
substitutes them for the supplied plan.

## File examples: source inputs and stream payloads

These are file-scan examples. A DataFusion `TableProvider::scan` plans an
`ExecutionPlan`; the provider is not a runtime payload. A file source reads file
content; a memory source can already hold `RecordBatch` values. Custom providers
can return other physical plans. Their common output contract is a partition's
`SendableRecordBatchStream` of Arrow `RecordBatch` results, not a stream of files.
The native source may coalesce batches; file/batch boundaries need not match.
The fixed per-file packing and file-color lineage here are declared teaching
policies, not claims about every provider or native batch boundaries.

The [shared data contract and source audit](../research/DATA_REPRESENTATION.md)
records the pinned evidence, downstream operator interfaces and drawing rules.

## Two selectable file examples

**Parallel file scans** retains the original 1/2/4 comparison and filtering controls.
**File partitioning & order** adds two synchronized DataSourceExec views, each with
the same 2 or 4 partitions: unordered file order versus sorted file order.
Changing examples stops playback and starts the selected example at its default.
This remains one Scan lesson in the catalog; it is not a new physical operator.

The new example defaults to **Range / 2 partitions**, six files per partition,
two input batches per file and 50 integer-key rows per batch, with filtering off.
Users can choose **1–100 files per partition** and **1–8 input batches per file**.
These are teaching dataset controls. A valid change rebuilds both scans
and resets playback immediately. Invalid edits leave the last valid run intact.
Default example restores six files and two batches. More batches add more rows
per file, with 50 rows per batch. Color identifies the partition; shades span a
fixed light-to-dark range across the chosen file count.
Output batches inherit their file shade. Files have stable IDs across both
comparisons. Animated queues and bottom file-order strips show each partition's
read order. The strips run left to right, mark completed files with a light
underline, and scroll horizontally when needed. Click or press Enter on a strip's
file to inspect its input and output batches. A click or Enter on a partition
opens exact keys and both complete read orders, with expandable file details;
longer explanations stay in the optional guide.

Headings explicitly name the applied scheme: **Unsorted within range partitions**
and **Sorted within range partitions**, or their **hash** equivalents.
Read upward: the two-line input and output labels describe key order across
files and batches **within each partition**. The scan preserves that order;
it does not sort. With one file per partition both inputs are sorted. When
the filter retains no rows the output label reads **Empty output**. Each
DataSourceExec box also carries a compact **Range partitioned / Hash partitioned**
badge. Both badges use the same indigo styling so stream hues retain their meaning
as partition identity, while shades continue to represent key order.

**Filter while reading** is available in both scan examples. **Rows kept (%)**
defaults to 30 in both and accepts integers from 0 to 100.
Default example clears filtering.
The amber filter badge sits alongside the indigo partitioning badge. Both scans
retain the same subset of each file and use the shared source model's rounding,
packing and output thickness rules. Read duration is files-per-partition ×
input-batches-per-file synthetic units (12 by default); filtering does not change
that work. Output ownership and sorted-stream ordering remain valid.

Default files have 100 rows: four distinct keys, each repeated 25 times
contiguously. Custom files have 50 × batches-per-file rows, with the four keys
repeated as evenly as possible. The shared model rounds retained rows down per
file; it does not force a minimum. A one-batch file has 50 rows: 1% keeps zero,
20% keeps ten. With the default two batches, every positive whole percentage
still produces output, preserving the fix for the former four-row fixture.

A deterministic selection keeps the row at position i when cumulative retained
count increases between i and i+1. At the default two batches and 30%, file F1
in the range example keeps 7 rows with key 0, 8 with key 1, 7 with key 2 and
8 with key 3, as one 30-row
batch. At 20%, it keeps 20 rows; at 1%, one row. At 75%, it emits a full 50-row
batch followed by a 25-row tail. At 0%, it emits no batches. File/partition
inspectors show actual retained keys and output batch counts, with repeated
keys summarized as **key × count**. This is an illustrative uniform selection,
not an inferred SQL predicate or a native packing guarantee.

| Choice | Ownership in the synthetic dataset | Sorted-stream requirement |
| --- | --- | --- |
| Range | Each partition owns 4 × files-per-partition consecutive keys; by default P0 owns 0–23, P1 owns 24–47 | Rows within every file and consecutive file key ranges ascend |
| Hash | Teaching `h(key)=key`, bucket `key % P`; different buckets have disjoint key sets but interleaving numeric ranges | Within each bucket, rows and file ranges ascend independently |

The default six files have ranks 0–5. Unsorted reads ranks `[0,4,1,5,2,3]`;
Sorted reads `[0,1,2,3,4,5]`. For other counts, Unsorted deterministically weaves
lower and higher ranks (two files reverse; one file has the same order in both
views). Each file contains four ascending distinct keys. Sorting is a property
of the **prepared input**, not work performed during the scan. Reordering individual
files is sufficient only because their keys do not overlap within a partition in
this fixture. Arbitrary overlapping sorted files would need different handling.

Both runs perform identical work and finish together (12 synthetic units by
default). There is no sorting speedup or implied global merge. A new
`target_partitions` value alone
does not create hash/range placement. Hash here is illustrative, not the exact
DataFusion hash function or bucket IDs. Filtering preserves these assignments
and the sorted stream's ordering.

### Source evidence and limits for the new example

Pinned DataFusion 55.2.0, commit `500744d5c25499055e3b2ca46b022bc425989203`:
[FileScanConfig](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_scan_config/mod.rs)
distinguishes file groups, declared output partitioning, output ordering and
preservation flags. Work stealing may reassign files unless preservation rules
prevent it; this profile explicitly fixes group ownership and file order.
Output-ordering metadata does not execute a sort. The source is responsible for
honoring its declared properties.
[Partitioning / RangePartitioning](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-expr/src/partitioning.rs)
describes hash expressions and ordered split points. Its range metadata is not a
claim of general range-repartition execution support at this pin.
[Reviewed source hashes](../research/scan-ordering-55.2-sources.json).

The model reuses the existing scan event generator, polling trace, snapshot and
file/batch presentation with explicit validated file groups. Color functions
remain in the presenter; semantic files retain actual keys, not colors. Four
focused tests first failed without the model, then verified disjoint ownership,
per-stream monotonicity across batches/files, identical input/result sets and
duration, invalid group rejection and the unchanged default scan. Browser checks
cover shade correspondence, emitted batch colors, 2/4 partitions, movement,
inspection, example switching and mobile layout. See [testing](../TESTING.md).

### Native check: fixed CSV groups

The [native reference](../../tools/reference/fileScan.rs) builds `DataSourceExec`
directly over twelve synthetic, uncompressed local CSV files. It uses
DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`) and Arrow
**60.2.0** from the [recorder lockfile](../../datafusion-wasm/Cargo.lock).
The header names two non-null Int32 columns: `file_id` and `key`. File F*n*
contains four consecutive keys starting at `4 × (n − 1)`, 25 copies each.
The two plans supply the default range example's file orders above, with
F1–F6 in P0 and F7–F12 in P1. No SQL, optimizer, filter, fetch, declared
ordering, range metadata or metrics are involved.

`target_partitions = 4` does not change the two supplied
[file groups](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/file_scan_config/mod.rs#L908-L911).
`enable_file_stream_work_stealing = false` disables the
[shared file queue](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/file_scan_config/mod.rs#L1239-L1259).
The [reader](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/file_scan_config/mod.rs#L751-L780)
uses the session `batch_size = 50`.
[Partitioned collection](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/execution_plan.rs#L1829-L1873)
drains each stream to EOF and retains partition identity, not completion order.

Both [native scans](../../fixtures/fileScan/datafusion-56.0.json) returned
1,200 rows: two streams of twelve 50-row batches each. Each file contributed
two batches, in the supplied order, even when the keys decreased between files.
The [test](../../tests/core/fileScanNative.test.ts) compares all keys as a
multiset, then checks planned groups, stream count, file IDs, exact key order
and batch boundaries within each stream against model events. It also checks
model completion and final row counts, not the number or timing of native polls.

### Native check: uneven groups and file boundaries

The same [runner](../../tools/reference/fileScan.rs) and DataFusion 56 pin
use `batch_size = 4` for three more local scans. The target stays 4, work
stealing is off and the plans supply three groups. The schema is unchanged;
`key` now counts from zero within each file. No optimizer or filter runs.

- **Parallel scan comparison (`unevenIpc`):** Each of five Arrow IPC files
  contains one eight-row batch. Groups `[[1,2],[3,4],[5]]` returned 4, 4
  and 2 batches respectively, each with four rows. The [test](../../tests/core/fileScanNative.test.ts)
  compares the parallel model's groups and per-stream return order, file IDs
  and lengths using two four-row chunks per file. The model does not decode
  IPC, predict the number of reads or produce the ordinal keys.
- **Native only (`mixedCsv`, `mixedIpc`):** Both scans use `[[1,2,3],[4],[5]]`
  with 9, 0, 2, 1 and 0 rows in F1–F5. F1 returned `[4,4,1]` rows per batch
  from CSV but `[2,4,3]` from IPC. The [IPC file reader](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource-arrow/src/source.rs#L105-L134)
  reads stored batches of 2 and 7 rows; [batch splitting](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L646-L695)
  preserves the first and splits the second. In both formats, P0 continued
  past empty F2 to F3, P1 returned one row and P2 returned no batches. Empty
  files have a CSV header or IPC schema and no data, not zero bytes. The
  model assumes equal full input chunks and cannot represent these files.

[Reproduce all five scans](../../tools/reference/README.md#datasourceexec-local-csv-and-arrow-ipc).
These cases do not validate optimizer assignment, hash/range metadata,
work stealing, byte ranges, arbitrary packing, filter pushdown, Parquet,
I/O scheduling, worker placement or speedups.

## First lesson and actual prototype

Default: **40 identical files, 1 / 2 / 4 partitions, 2 batches per file, 300 rows
per batch; filtering off**. Every run scans an independent copy of the same dataset, begins on
the same virtual clock, and consumes all its streams concurrently.

Each file takes two virtual time units. The three expected completion times are
80, 40 and 20 units. A single file does not become faster when partitions are
added: more equally costly files are processed at once.

| Scenario | Files per stream | Completion times | Speedup against one partition |
| --- | --- | --- | --- |
| Default: 40 files, targets 1 / 2 / 4 | 40 / 20 / 10 | 80 / 40 / 20 | 1× / 2× / 4× |
| Custom: 40 files, targets 1 / 2 / 6 | 40 / 20 / 6–7 | 80 / 40 / 14 | 1× / 2× / approximately 5.71× |
| Custom: 120 files, targets 1 / 2 / 6 | 120 / 60 / 20 | 240 / 120 / 40 | 1× / 2× / 6× |
| Custom: 100 files, targets 1 / 2 / 6 | 100 / 50 / 16–17 | 200 / 100 / 34 | 1× / 2× / approximately 5.88× |

There is only one preset button. The custom inputs can reproduce the other
examples, including the uneven groups; the simulator does not hide remainders.

For F equal whole files, P nonempty groups, B input chunks per file, and one unit per
input chunk, the chosen balanced assignment gives `T(P) = ceil(F/P) × B`. Speedup is
`T(1)/T(P)`. This is arithmetic for the teaching model, not an engine guarantee.
P is capped at F for this whole-file profile; splitting real files into ranges
can lead to different native partition counts.

### Implemented presentation, refined November 19, 2026

- **Parallel file scans** is the title. Three comparisons remain side by side on
  desktop, with bottom-to-top flow.
  Files queue below one DataSourceExec box; batch pieces leave above it. Narrow
  screens stack the cards. Moving files and batches communicate direction;
  individual streams have no gray arrow lines.
- Folded document glyphs fill the available input height and advance as files are read. Stable IDs
  and matching color bands preserve file/batch lineage. Reducing motion keeps the
  same identities and counts without interpolating their positions.
- Each emitted batch is one flat outlined horizontal piece, using the shared
  RecordBatch surface and a file-color band. Larger pieces carry a small table
  mark; the default is about half a file glyph's height. More
  batches/file makes pieces thinner, bounded at 6 SVG units for readability;
  partial filtered batches scale down further (minimum 3 units). Row labels give
  exact counts; thickness does not measure bytes. Pieces originate
  from consumed batch events, so stepping never exposes a future emission. All
  1–8 supported values drive the count. The output window remains compact rather
  than growing with batches per file, leaving more room for the file queues.
- During normal playback, a piece starts inside DataSourceExec and is revealed
  continuously through its top edge, including its label. It exits through the
  top of the output stream. Reduced motion shows the newest two pieces in stationary
  slots so labels remain readable; total emitted counts still include every batch.
- Output pieces remain in visual transit for at most two synthetic units. This
  is a display window over the emitted history, not extra processing or buffering
  in DataFusion. Colors and IDs preserve lineage while successive files overlap.
  After the final scan completes, normal playback finishes the last pieces'
  flight before showing Replay. The simulated-time display and output counters
  remain at their completed values during this presentation-only tail.
- Both scan examples use an 80-unit output window (100 with filtering labels).
  The operator moves upward within the same 432-unit diagram, giving the saved
  space to the input queue. Read times, file assignments and output contents
  are unchanged.
- More than four actual streams use first two / dots / last two. Hidden streams
  still execute and contribute to every counter; the inspector can select them.
- One compact settings row contains **Default example: 40 files, 1, 2 and 4
  partitions**, file count, third partition target (the first two stay 1 and 2),
  batches/file, and rows/batch. Valid changes reset the run immediately;
  incomplete or invalid input preserves the last valid run and shows an error.
  Rows/batch defaults to 300 and changes output row totals without changing timing.
  **Filter while reading** reveals **Rows kept (%)**, default 30, range 0–100.
  Changing the filter updates all three runs together.
  An amber **Filter · keep N%** badge sits inside each DataSourceExec when active.
- Play/pause, reset/replay, speed and scrubbing stay visible. At 1× playback,
  the shared clock advances one virtual unit per second, consistently with the
  other lessons. [Presentation profiles](../PRESENTATION.md) own stage timing;
  display pacing does not change modeled times or speedup ratios.
- **How to read this** opens an initially closed, keyboard-accessible guide with
  file/batch shapes, equal-work assumptions and DataFusion details.
  The earlier prominent ideal-parallelism badge is replaced by a short footnote.
- **Inspect data** (or selecting a stream) opens a separate optional panel with
  the selected stream's latest events, row totals and synthetic Pending/wake
  assumptions at the current time. Next event advances to the next event
  timestamp, so events that share a timestamp appear together. Opening the panel
  pauses playback. Closing restores focus to the opener.
- Main cards retain files read, batches out, read progress and ideal speedup. Finished
  runs stop consuming work while the remaining comparisons continue.

The screenshot shows virtual time 10. The runs have emitted 10 / 20 / 40 batches,
and completed 5 / 10 / 20 files.

Static batch-count previews use reduced motion to show all emitted pieces at an
event boundary. The emergence preview captures normal playback partway through
the operator boundary.

## What DataFusion actually does

The source audit uses **DataFusion 55.2.0**, revision
`500744d5c25499055e3b2ca46b022bc425989203`. Public source files were downloaded
at that exact revision and inspected directly. The
[source manifest](../research/datasource-55.2-sources.json) records URLs and SHA-256
digests. Source comments and tests were read; this does not imply those tests
were executed locally.

### Planning: a target is not an exact stream-count promise

`target_partitions` is a session execution setting used in planning. The default
calls `get_available_parallelism()`, which wraps Rust's available-parallelism
estimate, caches it and falls back to 1 if unavailable. Describe this in the UI
as available execution parallelism rather than an exact physical-core count.
The browser's reported concurrency is not the native process's runtime setting.
[Configuration source](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/common/src/config.rs#L848),
[parallelism helper](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/common/src/utils/mod.rs#L1145).

For the ordinary FileScanConfig case, output partition count is the number of file
groups. `DataSourceExec::repartitioned` delegates to the source; FileScanConfig
can decline repartitioning when declared partitioning must be preserved. File
format support, compression, ordering, file sizes and range splitting affect the
result. A plan with `target_partitions = N` does not universally have exactly N
scan streams. The listing tests include five files with a target of twelve and
five resulting groups.
[DataSourceExec repartitioning](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/source.rs#L431),
[FileScanConfig](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_scan_config/mod.rs#L799),
[FileSource repartitioning](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file.rs#L137),
[listing test](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/core/src/datasource/listing/table.rs#L1190).

The source is a leaf operator. Files are its storage input; the partitioned Arrow
streams are its **output**. Therefore the UI says “output streams” and “file
groups,” even when illustrating the original file layout.

### Execution: create a stream, then poll it

`DataSourceExec::execute(partition, context)` initializes optional shared execution
state, opens the selected source stream and wraps it in `BatchSplitStream` using
the session batch size. FileScanConfig builds a format-specific morselizer and
FileStream, then applies a cooperative stream wrapper. Constructing the stream
does not mean all files have already been read.
[Execute implementation](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/source.rs#L456),
[opening a file-scan stream](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_scan_config/mod.rs#L700).

The execution helpers expose one stream for each actual output partition. The
partitioned collector drives them concurrently with Tokio tasks. Collecting into
a single result stream can introduce a coalesce operation. The prototype uses
an immediately draining consumer per partition, avoiding an implicit serial sink
that would distort the comparison.
[Execution helpers](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/execution_plan.rs#L1752).

```mermaid
sequenceDiagram
    participant C as Consumer
    participant S as Source stream
    participant I as Reader / I/O
    C->>S: poll_next()
    S->>I: Prepare / read requested data
    S-->>C: Pending (if unavailable)
    I-->>C: Wake when progress is possible
    C->>S: poll_next()
    S-->>C: Ready(Some(RecordBatch))
    C->>S: poll_next()
    S-->>C: Another batch, Pending, error or end
```

This diagram describes a possible asynchronous path. A ready batch can be returned
immediately; a wake is not itself a batch. Polling must not be drawn as a CPU busy
loop, and an empty batch is not end-of-stream.

### Inside FileStream at the audited revision

`FileStream::poll_next` delegates to `poll_inner`, which drives `ScanState`.
ScanState holds an unopened-file source, ready planners, ready morsels, an active
reader and pending planner I/O. It first checks pending I/O, then polls the active
reader, then activates ready work, runs planning, or takes the next file. One
poll can traverse several internal transitions before yielding a batch or Pending.
The stream terminates with `Ready(None)` when no work remains.
[FileStream](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/mod.rs#L92),
[ScanState](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/scan_state.rs#L129).

Do not generalize the single pending-planner-I/O slot in this state machine into
a claim about every underlying object-store request. Parquet planning, page
fetching, decoding, row filtering and source adaptations have their own behavior.
The prototype deliberately abstracts them as batch readiness.
[Parquet execution overview](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource-parquet/src/source.rs#L264).

### Fixed groups versus work stealing

At this revision `enable_file_stream_work_stealing` defaults to true. When allowed,
sibling streams share a queue of unopened files; a stream can consume files that
were initially grouped elsewhere. FileScanConfig does not create this shared queue
when order or declared partitioning must be preserved, or the setting is false.
The first lesson models the **false / fixed-group** case explicitly.
[Configuration](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/common/src/config.rs#L999),
[shared-state decision](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_scan_config/mod.rs#L1185),
[work queue](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/work_source.rs#L64).

The upstream `morsel_disabled_work_stealing_keeps_files_local` and
`morsel_shared_files_can_be_stolen` tests illustrate the contrast. Another test,
`morsel_single_io_two_batches`, produces two batches after one I/O preparation.
That is direct evidence against depicting every native batch as a mandatory
independent I/O cycle.
[Upstream tests](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/mod.rs).

## Explicit teaching assumptions and controls

| Choice | Classification | Effect and limitation |
| --- | --- | --- |
| Partition targets 1, 2, and configurable third value | Native setting concept; synthetic planner | Constructs up to that many nonempty balanced groups; does not reproduce the optimizer |
| Equal-cost whole files | Scenario | Enables the exact speedup examples when divisible; no byte-range splitting |
| Fixed file assignments | Execution profile | Corresponds to disabling work stealing; no claim this is the current native default |
| 2 input batches/file | Scenario | Input chunks before filtering, not a fixed DataFusion file-to-batch rule |
| 300 rows/batch | Scenario | Input chunk size and output capacity; independent of bytes and native defaults |
| Uniform rows kept; pack and flush per file | Teaching filter policy | Retained rows round down per file; no empty or mixed-file output batches |
| One service unit per input chunk, zero setup overhead | Timing assumption | Produces simple arithmetic; not seconds measured from DataFusion |
| Pending → readiness → wake → poll for each input chunk | Demonstration trace | Illustrates demand; native reads can have ready batches and different I/O boundaries |
| Concurrent immediate consumption, enough CPU/I/O | Resource assumption | No shared bottleneck or competing query work |
| Playback speed and file-ID visibility | Display | Changes appearance only, never event order or modeled durations |

Batch pieces show file/batch identity. Their hover labels and the optional
polling inspector expose **row count**, not allocated memory or compressed bytes.
File and batch shapes stay distinct; colors are supplemented by stable IDs,
hover labels and the event log. The same file has the same identity/color in all
three independent runs, regardless of which group it belongs to.

## Inside the operator — November 18, 2026

Both file examples share a compact flow inside each DataSourceExec box, with one
column per displayed partition. **Source reader → RecordBatch** explains
the most recently consumed read. With filtering enabled, **Keep / pack** shows
the exact kept and removed rows for that input chunk, alongside current retained
rows held toward the next batch. File/chunk IDs preserve lineage even when the
next file has already opened at the same timestamp. The single operator heading
and existing filter/partitioning badges remain shared across partitions.

The read, filter and returned batch facts come from the consumed trace prefix.
Same-time event stepping therefore cannot reveal an unconsumed read, predicate
result or output batch. A pending filter result is unknown, distinct from zero
survivors. The held count comes from the existing model snapshot. Returned batch
counts are actual event rows, including two numbers when a full batch and a tail
are emitted together. A compact equation shows previously held rows plus this
read's survivors, so returned rows can exceed one read's survivors without adding
data. This arithmetic is deduced from current held rows and actual returned rows.
**No output** can mean survivors are still filling a batch
or all rows were removed; the kept/held counts distinguish these cases. **End of
stream** is separate from a read with no output.

Highlights explain each consumed read for at most 0.85 synthetic units. Moving
dots use the playback clock and stop on pause; reduced motion retains the same
facts without moving dots. No dot moves from filtering into output unless a
batch has actually been returned. This is an explanation of batch events, not
additional work, buffering latency, a CPU busy loop or an exact I/O/decode trace.
After the explanation, nodes show the waiting/completed state and any held rows.
The diagram grows to preserve its original input queue and output window sizes.
Collapsed partitions still run and count toward all totals.

Native source basis remains **DataFusion 55.2.0**, commit
`500744d5c25499055e3b2ca46b022bc425989203`, with the fixed-file-group profile and
uniform per-file filter/packing assumptions specified here. Rechecked sources:
[`DataSourceExec::execute`](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/source.rs#L456)
opens the source stream and wraps it in `BatchSplitStream`;
[`FileStream::poll_inner`](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/mod.rs#L92)
and [`ScanState::poll_scan`](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/scan_state.rs#L129)
drive reader readiness and batch/EOF results. Parquet's
[execution overview](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource-parquet/src/source.rs#L264)
locates decoding and row filtering in the format-specific source. All four source
hashes match the existing [source manifest](../research/datasource-55.2-sources.json).
The generic Scan lesson does not claim those format-specific stages always run,
model pruning, or guarantee its packing policy in native DataFusion. The source
audit adds no new native execution or timing validation.

## Filtering while reading — implemented in both Scan examples

The lesson uses a **compact badge** and per-file packing.

For B input chunks of capacity R, each file retains `floor(B × R × keep% / 100)`
rows. Retained rows fill output batches of at most R rows; a final partial batch
flushes at EOF. Empty batches are omitted, and files never share a batch.
Two 300-row chunks therefore emit `[300]` at 50%, `[300, 150]` at 75%, `[150]`
at 25%, and no batches at 0%. Changing R changes both input rows and capacity,
so batch counts need not change in proportion to R or the percentage.

Every input chunk still costs one unit. The queue and progress bar follow reads,
not output batches; a 0% scan still reads all files and finishes normally. This
profile does not predict I/O or decoding savings from native filter pushdown.
The inspector exposes read, kept, removed, buffered and actual emitted rows.
Rounding accumulates within a file, never across files.

Output tokens preserve file color and identity. Partial batches are thinner and
show their row count. Full and partial batches can be emitted at the same
semantic time; a presentation-only dispatch queue spaces their visible flights,
including the final tail. Reduced motion shows stationary pieces from consumed
events. Neither display mode changes the source trace or scan duration.

Per-file retention differences, pruning and a native Parquet conformance fixture
remain future work. Native reader boundaries can differ from this packing policy.
See the [pinned predicate handling evidence](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource-parquet/src/source.rs#L158).

## Implementation boundaries and remaining validation

- [Core](../../src/core/source.ts): bounded deterministic trace generation and
  state projection, with no React, DOM or wall-clock dependency. This is a minimal
  source model; resource contention and a general operator scheduler are future work.
- [UI](../../src/ui/lessons/source/ParallelScanLesson.tsx): synchronized playback and compact inputs.
  [Guide](../../src/ui/lessons/source/ParallelScanGuide.tsx) and [polling inspector](../../src/ui/lessons/source/PollingInspector.tsx).
  [Diagram](../../src/ui/lessons/source/ScanDiagram.tsx): visual interpolation and lineage.
  [Presentation schedule](../../src/ui/lessons/source/sourcePresentation.ts): display geometry
  and spacing of simultaneous emissions, separate from semantic timing.
- [Semantic tests](../../tests/core/source.test.ts): conservation, timing,
  uneven assignment, target-versus-actual groups, polling order and stepping.
- [Browser tests](../../tests/browser/source.spec.ts): counters, controls,
  invalid inputs, playback, keyboard inspection, mobile and reduced motion.
- [Visual regression tests](../../tests/browser/source.visual.spec.ts): reviewed
  PNG comparisons for controls, filters, dense/collapsed streams, mobile, optional
  panels and controlled animation frames. See [the regression guide](../TESTING.md).
- [Native file validation](#native-check-fixed-csv-groups): two CSV orders,
  uneven IPC groups and native-only CSV/IPC boundaries. The one-unit service
  model remains illustrative.
