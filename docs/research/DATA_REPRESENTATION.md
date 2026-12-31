# Source inputs and RecordBatch streams

Audited November 19, 2026 against public **Apache DataFusion 55.2.0**, commit
`500744d5c25499055e3b2ca46b022bc425989203`, with Arrow **59.2.0**. The
[source manifest](data-representation-55.2-sources.json) records exact paths,
public URLs, byte counts and SHA-256 hashes. This is a source/type-contract audit;
no new native execution, packing measurements or timing measurements were made.
Existing operator specifications and reference fixtures retain their scope.

## Declared native contracts

| Boundary | Evidence and meaning |
| --- | --- |
| Provider → physical plan | `TableProvider::scan` in `datafusion/session/src/table.rs` returns an `ExecutionPlan`. It plans a scan; the provider itself is not a runtime data item. The catalog module reexports this trait. |
| Source-specific input | `DataSource` in `datafusion/datasource/src/source.rs` opens a partition as a batch stream. `FileScanConfig` describes file groups; `MemorySourceConfig` stores `Vec<Vec<RecordBatch>>`. Custom providers may return other physical plans. |
| Execution output | `ExecutionPlan::execute` returns `SendableRecordBatchStream`. `RecordBatchStream` in `datafusion/execution/src/stream.rs` is a stream of `Result<RecordBatch>`, with a declared schema. Pending, error and EOF are stream states, not payload shapes. |
| Repartition / Aggregate / Projection / Buffer / HashJoin | Their pinned `execute` implementations consume child execution streams and return RecordBatch streams. HashJoin has two child inputs. Aggregation state batches can have a different schema from raw-input or final-value batches. |
| Source batch boundaries | `DataSourceExec::execute` opens the source and applies batch coalescing. A batch is not guaranteed to correspond to exactly one file or source read. Buffer/Projection preserving a batch's rows does not make file boundaries a general downstream guarantee. |

The official [custom-provider guide](https://datafusion.apache.org/versions/55.2.0/library-user-guide/custom-table-providers.html)
describes the provider → physical plan → execution-stream layers and built-in
memory, stream, listing and view providers. A view/custom provider need not use
`DataSourceExec`. This audit does not claim that every leaf is a file scan or
every physical operator accepts child RecordBatches (for example, a leaf has no
child input).

No configuration toggle changes the common stream payload type in these audited
operators. Mode, schema, ordering, cardinality and batch packing can still change;
their supported subsets and omissions remain in the
[individual operator contracts](../operators/README.md). Empty batches and
shared Arrow buffers do not imply bytes or copying that the drawing can measure.

## Teaching and drawing policy

- Scan's current two examples scan synthetic files. Folded documents denote files;
  flat outlined containers denote RecordBatches. There is no newly implemented
  memory, stream-table or custom-provider simulation.
- Batch surfaces and outlines are the same across lessons and themes. Colored
  bands or cells identify file lineage, keys or partitions according to each
  legend. A different batch type does not require a different operator-specific
  palette. Repeated palette colors still need IDs.
- A solid envelope groups the modeled rows of one batch. Row cells inside it are
  data, not separate batches. Detailed column tables and compact tokens use the
  same envelope; tiny pieces omit the table mark for readability.
- Repartition's round-robin routing keeps one solid envelope around the whole
  moving batch. Hash routing cells are individual rows. Dashed envelopes denote incomplete
  assembly or merge fragments; they are not newly returned Arrow batches. Only
  modeled stream batches receive solid envelopes.
- Aggregate's partial state rows are shown in batch envelopes too; their schema
  describes states rather than final results. Native vectorization, allocation
  and exact concurrent schedules are not displayed.
- At the time of this audit HashJoin used one synthetic output batch per probe
  result/remainder event. The [DataFusion 56 lesson](../operators/HASH_JOIN_EXEC.md#internal-output-coalescing-across-all-tabs)
  now coalesces results per output partition. Simultaneous returns keep separate
  batch envelopes. A common batch glyph does not assert measured native output packing.
  Build/probe inputs keep their role labels, and the latest-output inspection
  table can summarize rows across partitions without claiming one batch.
- Per-file packing, batch dimensions, travel, colors and row drawings are teaching
  choices. No simulation events, row values, conservation rules or native timing
  claims change with this presentation work.

See [shared presentation rules](../PRESENTATION.md) for the implementation entry
points and theme/motion contracts. Changes to provider planning, stream item
types, source coalescing or these operators' child interfaces require a re-audit.
