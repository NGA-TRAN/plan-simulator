# Operator research and delivery catalog

Thirteen operators now have **illustrative standalone lessons**: Scan, Filter,
Repartition, Aggregate, Projection, Buffer, HashJoin, Sort, SortPreservingMerge,
CoalescePartitions, LocalLimit, GlobalLimit and WindowAgg. Native validation
is scoped by each contract. See the [template](TEMPLATE.md) for new lessons.

| Operator | Lesson and input | Key invariant or research question |
| --- | --- | --- |
| `DataSourceExec` | 2a prototype: parallelism/filtering plus disjoint hash/range keys with sorted/unordered scan comparisons; [active spec](DATASOURCE_EXEC.md) | File-to-batch lineage, ideal versus actual speedup, polling and fixed assignment; native conformance pending |
| `RepartitionExec` | 2b local lesson: synchronized round-robin/hash comparisons, 1 input by default (choices 1/2/3), 3 outputs and optional skew; [source audit and contract](REPARTITION_EXEC.md) | Row conservation, per-input cursors, illustrative hash colocation, shared assembly; focused native routing/assembly fixture passed; broader conformance pending |
| `AggregateExec` | 2c local lesson: Single/SinglePartitioned ordering comparisons and a connected Partial → Hash Repartition → FinalPartitioned SUM/AVG plan, vertical rows and partial pressure; [contract](AGGREGATE_EXEC.md) | Original native states/results and sorted early output checked; clustered contiguity is explicit model input, with source-audited limits; spill/skip deferred |
| `FilterExec` | Local lesson: 12 rows, nullable integer comparisons or IS NULL, 1–2 partitions; [contract](FILTER_EXEC.md) | TRUE passes; FALSE and UNKNOWN do not. Compare matches with recorded DataFusion 56 output batches. |
| `ProjectionExec` | Local lesson: select/rename, fixed-second DATE_BIN and zero-column schema; [contract](PROJECTION_EXEC.md) | Rows/batch boundaries retained; 32 native expression/schema configurations |
| `BufferExec` | Local lesson: eager producer, byte queue and slower consumer; [contract](BUFFER_EXEC.md) | FIFO/backpressure, fetched batch outside queue, oversized/zero capacities; 3 native cases |
| `CoalescePartitionsExec` | Local lesson: 2–4 input partitions to one, all rows or fetch 4/5; [contract](COALESCE_PARTITIONS_EXEC.md) | Recorded DF56 batches, unordered interleaving, empty input, sliced returns and reads after fetch. Explicit cancellation deferred. |
| `SortExec` | Local lesson: 1–4 full sorts or TopK, ASC/DESC with NULLs; [contract](SORT_EXEC.md) | Local order is not global order. Inferred candidates and shared cutoff. Already-ordered input and spill pending |
| `SortPreservingMergeExec` | Local lesson: 2–4 sorted streams to one, ASC/DESC, configurable fetch and connected OFFSET example; [contract](SORT_PRESERVING_MERGE_EXEC.md) | Recorded DataFusion 56 batches, inferred head selection, refill, empty streams and early completion |
| `HashJoinExec` | Local lesson: Partitioned/CollectLeft, eight join types, duplicate/NULL keys; [contract](HASH_JOIN_EXEC.md) | Build/probe dependencies and shared finalization; 96 native result-multiset cases |
| `LocalLimitExec` | Local lesson: 1–4 streams, default fetch 2 each; [contract](LIMIT_EXEC.md) | Independent counters and early stops, not a global row cap |
| `GlobalLimitExec` | Local lesson: one stream, default skip 1/fetch 3; [contract](LIMIT_EXEC.md) | Offset across batches, zero fetch, offset alone and early stop. Also shown above Merge with Skip |
| `WindowAggExec` | Local lesson: 6-row `sales` table across 1–2 partitions with unbounded `SUM`/`NTILE` and `BoundedWindowAggExec` contrast; [contract](WINDOW_AGG_EXEC.md) | Full-partition buffering until input EOF, `concat_batches` evaluation, single output batch per partition, and streaming contrast |
