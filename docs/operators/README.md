# Operator research and delivery catalog

Thirteen operators now have **illustrative standalone lessons**: Scan, Filter,
Repartition, Aggregate, Projection, Buffer, HashJoin, Sort, SortPreservingMerge,
CoalescePartitions, LocalLimit, GlobalLimit and BoundedWindowAgg. Native validation
is scoped by each contract. See the [template](TEMPLATE.md) for new lessons.
For examples, see [what a plan can tell us with and without metrics](../SIMULATION.md).

All thirteen operators support shared playback for the cases in their contracts.
A host can prepare each model once, then request a frame at any point on its
own timeline. See [physical EXPLAIN readiness](../OPERATOR_READINESS.md)
for the supported inputs, returns, completion signals and gaps in each model.

For Filter, Buffer, CoalescePartitions, both Limits, Sort, SortPreservingMerge,
HashJoin and BoundedWindowAgg, start with the [shared stream types](../../src/core/planStream.ts).
Pass the plan alone to inspect it without inventing rows or progress. For a
bounded run, supply batches with row IDs, cells, optional lineage, availability
times and explicit partition ends. The host also supplies any operator-specific
information such as byte costs, demand or delivery order. At a given time,
`working` previews work; `snapshot.outputs[p]` contains only returned batches.
`snapshot.ended[p]` describes the output partition. A limit, for example, can
finish before it reads all its input.
See [the Filter → Sort → Merge example](../../tests/core/planStream.test.ts).

Standalone controls apply valid changes immediately and pause at zero.
Incomplete numeric edits leave the last valid example in place.

| Operator | Lesson and input | Key invariant or research question |
| --- | --- | --- |
| `DataSourceExec` | Parallel files, partitioning and file order, and [in-memory scan plans](DATASOURCE_EXEC.md) | Supplied vs planned partitions, assigned vs returned batches; DF56 memory fixtures and [two fixed CSV file orders](DATASOURCE_EXEC.md#native-check-fixed-csv-groups) checked |
| `RepartitionExec` | Round-robin/hash comparison with optional skew; [contract and shared playback](REPARTITION_EXEC.md) | Per-input cursors, row conservation and shared assembly. Hosts supply hash destinations; DataFusion 56 exchange checked without assuming portable bucket IDs. |
| `AggregateExec` | Single/SinglePartitioned and Partial → Hash Repartition → FinalPartitioned, SUM/AVG/COUNT/MAX; [contract and shared playback](AGGREGATE_EXEC.md) | Native values and selected state merges checked; contiguity is declared, timing and pressure are illustrative; spill/skip deferred |
| `FilterExec` | 12 rows, nullable integer comparisons or IS NULL, 1–2 partitions; [contract and shared playback](FILTER_EXEC.md) | TRUE passes; FALSE and UNKNOWN do not. Compare matches with recorded DataFusion 56 output batches. |
| `ProjectionExec` | Arithmetic and fixed-second DATE_BIN; [contract and shared playback](PROJECTION_EXEC.md) | Supplied expressions read the original batch. Rows, partitions and batch boundaries stay intact. Checked a four-partition alias with native and WASM DataFusion 56. |
| `BufferExec` | Eager producer, byte queue and slower consumer; [contract and shared playback](BUFFER_EXEC.md) | FIFO/backpressure, fetched batch outside queue, oversized/zero capacities; 3 native cases |
| `CoalescePartitionsExec` | 2–4 input partitions to one, all rows or fetch 4/5; [contract and shared playback](COALESCE_PARTITIONS_EXEC.md) | Recorded DF56 batches, unordered interleaving, empty input, sliced returns and reads after fetch. Explicit cancellation deferred. |
| `SortExec` | 1–4 partitions, ASC/DESC with NULLs; [contract and shared playback](SORT_EXEC.md) | Unordered: full sort or TopK. Already sorted: forward batches or take a local prefix. Spill deferred. |
| `SortPreservingMergeExec` | 2–4 sorted streams to one, ASC/DESC, configurable fetch and connected OFFSET example; [contract and shared playback](SORT_PRESERVING_MERGE_EXEC.md) | Recorded DataFusion 56 batches, inferred head selection, refill, empty streams and early completion |
| `HashJoinExec` | Partitioned/CollectLeft, eight join types, duplicate/NULL keys; [contract and shared playback](HASH_JOIN_EXEC.md) | Build/probe dependencies and shared finalization; 96 native result-multiset cases |
| `LocalLimitExec` | 1–4 streams, default fetch 2 each; [contract and shared playback](LIMIT_EXEC.md) | Independent counters and early stops, not a global row cap |
| `GlobalLimitExec` | One stream, default skip 1/fetch 3; [contract and shared playback](LIMIT_EXEC.md) | Offset across batches, zero fetch, offset alone and early stop. Also shown above Merge with Skip |
| `BoundedWindowAggExec` | 9-row `readings` table across 1–2 partitions with sliding, running, and lookahead `ROWS` frames; [contract and shared playback](BOUNDED_WINDOW_AGG_EXEC.md) | Streaming emission before input EOF over pre-sorted streams with bounded retained window state |
