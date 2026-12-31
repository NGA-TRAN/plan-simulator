# DataSourceExec

The Scan lesson covers two profiles: **In-memory scans** (checked against DataFusion 56.0.0) and two illustrative **File scan** examples (audited against DataFusion 55.2.0; native file conformance pending).

See [data representation](../research/DATA_REPRESENTATION.md) for shared stream contracts and drawing rules.

## In-memory scans

Model: [src/core/memoryScan.ts](../../src/core/memoryScan.ts).

Consumes a structured physical scan plan (`partitions`, `partition_sizes` counting assigned batches, 1–4 partitions, 0–64 batches per partition). Does not run an optimizer or parse plan text. Mismatched counts or duplicate batch IDs within a partition are errors.

### Modes and variants

- **Input information** toggles between **Physical plan and input data** (16,384 Int32 ride IDs across 16 batches in 2 original input partitions, unordered) and **Physical plan only** (planned slots only; original groups, batch sizes, and row counts are unknown).
- **Presets:** More scan partitions (target 4, batch size 1,024, `[4, 4, 4, 4]`), Uneven scan partitions (target 3, batch size 1,024, `[6, 5, 5]`), and Splitting RecordBatches (target 4, batch size 512, 32 returns across 4 partitions).
- **Filter after scan** adds a separate `FilterExec` above `DataSourceExec` (whole-number keep %, default 30%). With input data, `50%` uses `ride_id % 2 = 0` and other percentages use `ride_id % size < floor(size × percent / 100)`. Matching DataFusion 56, `FilterExec` coalesces matches within each partition when at most half the target batch size matches, and bypasses coalescing otherwise. In plan-only mode, percentages are modeled as a share of an unknown uniform batch capacity.

### Shared playhead interface

Full Plans reuses [src/core/memoryScanFrame.ts](../../src/core/memoryScanFrame.ts) and [MemoryScanFlow](../../src/ui/lessons/source/MemoryScanFlow.tsx) without mounting the standalone scheduler:

1. Call `prepareMemoryScan({ partitions, partitionSizes, batches, ordering })` once per plan. `batches` is omitted for plan-only slots; `rows: 0` is distinct from missing. Declared ordering is per partition.
2. Supply one `ScanLaneSchedule` per scan partition (`readAt`, returns with `{ at, id, input, rows? }`, optional `endAt`).
3. Render `scanFrame(scan, schedules, time)` at each host playhead value.

### Evidence and reproduction (DataFusion 56.0.0)

Pinned to Apache DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`), Arrow 60.2.0 ([Cargo.lock](../../datafusion-wasm/Cargo.lock)).

- Sources: [enforce_distribution.rs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/ensure_requirements/enforce_distribution.rs#L1706-L1718) (source redistribution request), [source.rs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/source.rs#L425-L477) (`DataSourceExec` delegation and batch splitting), [memory.rs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L81-L167) and [unordered grouping](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L641-L685), [filter.rs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/filter.rs), [coalesce/mod.rs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs).
- Verify: build WASM, then run `node --test tests/core/memoryScan.test.ts` (checks plans, per-partition batch membership/lengths, filter coalescing across 0–100%, and output multisets). Native cross-check: [datafusion-wasm/examples/native.rs](../../datafusion-wasm/examples/native.rs).

## File scan examples

Model: [src/core/source.ts](../../src/core/source.ts).

Both file examples model fixed file groups (`enable_file_stream_work_stealing = false`), whole-file reads (1 synthetic unit per input chunk), and an optional per-file filter (`floor(B × R × keep% / 100)` retained rows, packed into batches of at most `R` rows, flushed at file EOF, never mixing files). Filtering does not reduce read duration.

### Parallel file scans

Compares 3 concurrent runs of the same equal-cost whole files across 1, 2, and a configurable third partition target (default 40 files, targets 1/2/4, 2 batches/file, 300 rows/batch). Balanced whole-file assignment caps `P` at `F` and completes in `T(P) = ceil(F / P) × B` synthetic units.

### File partitioning and order

Compares two synchronized `DataSourceExec` scans with the same 2 or 4 partitions (default Range / 2 partitions, 6 files/partition, 2 batches/file, 50 rows/batch): unsorted file order versus sorted file order within each partition.

- **Range** gives each partition `4 × files_per_partition` consecutive keys.
- **Hash** uses an illustrative `key % P` bucket assignment (not DataFusion's hash function).
- Each file holds 4 ascending distinct keys without overlap within a partition. The scan preserves the prepared input order without sorting. Both runs perform identical work.

### Evidence and native behavior (DataFusion 55.2.0)

Audited at Apache DataFusion **55.2.0** (`500744d5c25499055e3b2ca46b022bc425989203`). Source hashes: [datasource-55.2-sources.json](../research/datasource-55.2-sources.json), [scan-ordering-55.2-sources.json](../research/scan-ordering-55.2-sources.json).

- `target_partitions` defaults to `get_available_parallelism()` and is a planning request; `FileScanConfig` may decline repartitioning when declared partitioning must be preserved ([config.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/common/src/config.rs#L848), [source.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/source.rs#L431), [file_scan_config/mod.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_scan_config/mod.rs#L799), [file.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file.rs#L137)).
- `DataSourceExec::execute` opens a lazy `SendableRecordBatchStream` wrapped in `BatchSplitStream`; `FileStream` drives `ScanState` asynchronously on `poll_next` ([source.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/source.rs#L456), [file_stream/mod.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/mod.rs#L92), [scan_state.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/scan_state.rs#L129)).
- `enable_file_stream_work_stealing` defaults to `true` natively unless order or declared partitioning must be preserved ([config.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/common/src/config.rs#L999), [file_scan_config/mod.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_scan_config/mod.rs#L1185), [work_source.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource/src/file_stream/work_source.rs#L64)).
- Output ordering metadata is declared by the source and does not execute a sort; range partitioning metadata does not imply general range-repartition execution ([partitioning.rs](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-expr/src/partitioning.rs), [parquet source](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/datasource-parquet/src/source.rs#L158)).

## Teaching assumptions and unsupported behavior

| Aspect | Modeled behavior | Native DataFusion difference / status |
| --- | --- | --- |
| Scheduling | Fixed synthetic units per poll/chunk; concurrent immediate consumption | Illustrative only; does not model CPU/I/O contention, worker placement, or real latency |
| Work stealing | Disabled (fixed file groups) | Enabled by default unless ordering/partitioning preservation prevents it |
| File splitting | Whole equal-cost files | Native scanners can split files into byte ranges and coalesce across boundaries |
| File filtering | Uniform per-file retention and packing | Does not model Parquet row-group/page pruning, pushdown I/O savings, or native reader batch boundaries |
| In-memory scope | Unordered MemTable scans and simple modulo filter | Fetch/limits, ordered-source redistribution, arbitrary split sizes, backpressure, errors, and cancellation are omitted |

## Tests and remaining validation

- Core: [tests/core/memoryScan.test.ts](../../tests/core/memoryScan.test.ts), [tests/core/source.test.ts](../../tests/core/source.test.ts)
- Browser and visual: [tests/browser/source.spec.ts](../../tests/browser/source.spec.ts), [tests/browser/source.visual.spec.ts](../../tests/browser/source.visual.spec.ts)
- Open gate: native file-scan conformance fixture with fixed file groups and work stealing disabled.
