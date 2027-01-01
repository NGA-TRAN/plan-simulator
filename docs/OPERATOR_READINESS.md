# Basic Operators and user-supplied physical EXPLAIN

Assessment of the adapters at `b6937af`, with the fixed CSV validation below.
No common execution contract is assumed.

All 12 have reusable models for bounded examples. **A physical plan alone is
enough to inspect structure, not to run a row simulation.** The models take
structured inputs, not EXPLAIN text. The [outline](../src/core/fullPlans/planOutline.ts)
walks an already identified tree. Even the [Filter → Sort → Merge test](../tests/core/planStream.test.ts)
passes end times separately; the [join example](../src/core/fullPlans/joinTail.ts)
expects exactly one nonempty join return per partition. Neither is a general executor.

## Reading the assessment

- **Plan only:** without streams the non-source adapters validate their supported
  settings but have no execution snapshot. Projection and Join also derive
  output names. Scan can describe assignments without knowing the returns.
- **Run:** eight operators use [PlanStream](../src/core/planStream.ts) or a
  compatible extension: batches by partition, edge-unique batch and row IDs,
  named number/string/NULL cells, optional lineage, `start` for preview, `at`
  for availability and explicit `endAt` even on empty inputs. This is not an
  Arrow schema or a distribution guarantee. Scan, Projection, Repartition and
  Aggregate have separate interfaces.
- **End** means modeled output completion. Repartition, Aggregate and the file
  model emit explicit end events. The other shared adapters expose completion
  through times or derived flags, not a separate EOF event. Even a modeled
  event is not evidence that a native consumer polled EOF.
- [Native checks](../tools/reference/README.md) refer to scoped fixtures and
  contract evidence, not WASM timing or the user's execution.
  Headings link to contracts with pins and settings.

## Suggested integration order

1. **Simple paths:** Filter and both Limits accept timed batches directly.
   Projection needs a field and batch adapter. Memory Scan needs a row source.
2. **Multiple streams:** Sort, SortPreservingMerge and CoalescePartitions need
   compatible ordering, delivery and early-stop rules. Buffer adds demand.
3. **Keys and state:** Repartition, Aggregate and HashJoin need consistent
   routing, tuple identity, partial states and build/probe dependencies.
   File scans need a separate reader profile; a CSV fixture is not a general
   source adapter.

The first blocker is the handoff between operators, not another lesson.
For example, a scan batch ID is unique within a partition, while
`checkStream` requires uniqueness across the edge. A projection can retain
that ID but drops the timestamp on its output object. Passing just the
objects between those stages loses information even when every node is supported.

## Operator boundaries

### [DataSourceExec](operators/DATASOURCE_EXEC.md)
[Memory](../src/core/memoryScanFrame.ts) accepts 1–4 partitions, 0–64 assigned
batches each, optional row counts, lineage and local ascending keys. A host
schedule maps reads to timed returns, including splits; absent `endAt` leaves
the lane open. [Files](../src/core/source.ts) model whole-file groups,
fixed chunks, percentage retention, per-file packing and explicit `file-end`
versus partition `end`; [hash/range examples](../src/core/partitionedScan.ts)
generate keys. Neither supplies general typed rows for downstream expressions.
Need source kind, actual assignments and a separate payload or synthetic input
policy. DataFusion 56 checks cover [memory](../tests/core/memoryScan.test.ts)
and [file scan returns](../tests/core/fileScanNative.test.ts) for two CSV
orders and uneven Arrow IPC groups, with work stealing off.
[Short and empty files](operators/DATASOURCE_EXEC.md#native-check-uneven-groups-and-file-boundaries)
show format-specific tails in native runs only. Parquet, optimizer assignment,
pushdown and arbitrary read boundaries remain unvalidated.

### [FilterExec](operators/FILTER_EXEC.md)
[Filter](../src/core/filterPlan.ts) tests one nullable Int32 column against
`>=`, `>`, `=`, `<` or `IS NULL`. Each lane independently packs TRUE rows
at the supplied target, with large-batch bypass; input EOF flushes the tail
and sets `ended`. Need bound predicates; compound expressions, embedded
projection and fetch are unsupported. Native 56 checks the default example;
[broader comparisons](../tests/core/filterPlan.test.ts) use WASM.

### [ProjectionExec](operators/PROJECTION_EXEC.md)
[Projection](../src/core/projectionPlan.ts) takes unique names and ordered
[expressions](../src/core/projection.ts): select/alias, non-null safe-integer
add/multiply, fixed-second DATE_BIN. One return per input batch on the same
lane, even with zero columns; end follows input `endAt`. Output batches lack
`at`: recover it from the paired input. Need positional references, type
binding and explicit rejection of unsupported casts. Native 56 covers a
[four-lane alias](../tests/core/projectionPlan.test.ts), 55.2 selected expressions.

### [RepartitionExec](operators/REPARTITION_EXEC.md)
[Exchange](../src/core/repartitionPlan.ts) takes 1–8 inputs and outputs, row
IDs, string keys and optional lineage. Round-robin routes whole nonempty
batches per input; hash requires a host key → destination map. Ordinary
outputs reassemble rows; ordered multi-input hash merges ascending encoded
keys. [Events](../src/core/repartition.ts) preserve batch boundaries,
`input-end` per sender and `output-end` after the last sender and tail flush.
Need payload lookup and compatible routing across branches. Native 55.2
covers round-robin and assembly; [56 exchange checks](../tests/core/repartitionPlan.test.ts)
do not establish portable bucket IDs or ordered exchange conformance.

### [BufferExec](operators/BUFFER_EXEC.md)
[Buffer](../src/core/bufferPlan.ts) preserves each lane's FIFO batches.
Requires byte capacity, per-batch bytes and `demandAt`; permit charges are
capped, including at zero. One fetched batch may wait outside the queue.
`ended` means producer EOF and queue drained, not downstream observation.
Without enough demand a run can remain unfinished. Need consumer-driven
demand and byte evidence or labeled estimates. [Three native 55.2 cases](../tests/core/bufferPlan.test.ts)
check eager reads and FIFO.

### [AggregateExec](operators/AGGREGATE_EXEC.md)
[Aggregate](../src/core/aggregatePlan.ts) takes encoded group keys, lineage
and one SUM/AVG/COUNT/MAX. Single/Final require one lane; their Partitioned
variants require 2–4 with complete groups colocated. Partial accepts 1–4.
Single/Partial read finite non-null values; Partial emits states that Final
merges (AVG: sum and count). Other modes emit values. [Events](../src/core/aggregate.ts)
retain per-lane batches (target 1–8192) at sorted or clustered boundaries
(including `Partial([0])`), host-triggered unordered Partial pressure or EOF.
Each lane emits `input-end`, remaining outputs, `end`. Need tuple/state conversion; no global,
multi-function or nullable-value aggregation. Native 55.2 covers SUM/AVG;
56 checks selected [COUNT/MAX and clustering cases](../tests/core/aggregateRecording.test.ts),
not [modeled pressure](../tests/core/aggregatePlan.test.ts).

### [HashJoinExec](operators/HASH_JOIN_EXEC.md)
[Join](../src/core/hashJoinPlan.ts) needs two ordered column lists, one
nullable Utf8 or Int32 equality key per side and NULL policy. Partitioned
requires colocated build/probe pairs; CollectLeft shares one build. Build
readiness gates probes. Inner, left/right/full outer and either side's
semi/anti support positional projection with distinct output names.
Per-probe-lane results and build remainders coalesce with a target; without
one, chunks return separately. Lane ends at probe EOF or a build shortcut;
only the last shared probe finalizes shared build rows. Need distribution
proof, probe availability versus poll times and field identities; no residuals
or composite keys. [Tests](../tests/core/hashJoinPlan.test.ts) compare 56 WASM
multisets; native 56 checks selected results and packing.

### [SortExec](operators/SORT_EXEC.md)
[Sort](../src/core/sortPlan.ts) and Merge share [one nullable Int32 key](../src/core/sortOrder.ts),
ASC/DESC, NULL placement, positive fetch or no cap, and batch target.
Sort requires one lane unless preserving partitions. Full sort and TopK
return chunks at local EOF; guaranteed ordered input forwards batches or
slices and ends at fetch or EOF. TopK needs distinct cross-lane arrival times for
nonempty batches sharing a cutoff. No multi-key sort, partial order or spill.
Native 55.2 covers single-lane full sort; [56 tests](../tests/core/sortPlan.test.ts)
use recorded order for TopK; [native cases](../fixtures/limit/datafusion-56.0.json)
check selected keys.

### [SortPreservingMergeExec](operators/SORT_PRESERVING_MERGE_EXEC.md)
[Merge](../src/core/sortPreservingMergePlan.ts) checks two or more locally
ordered lanes, waits for every head or EOF, then returns one sorted stream
in target batches plus a tail. Output ends on exhaustion or at fetch,
possibly before all input EOFs. Need compatible child order; single-input forwarding
and zero fetch are unsupported. [Native 56 comparisons](../tests/core/sortPreservingMerge.test.ts)
check batch keys and multisets, not exact tie winners.

### [CoalescePartitionsExec](operators/COALESCE_PARTITIONS_EXEC.md)
[Gather](../src/core/coalescePartitionsPlan.ts) forwards ready batches from
one or more lanes to one, preserving source and cells without repacking.
Optional cap slices the last batch; exact fit permits one extra ready read.
Output ends at cap or all EOFs. Simultaneous lanes need a complete delivery
order; no global ordering or cancellation inference. [Native 56 cases](../tests/core/coalescePartitionsPlan.test.ts)
allow different interleavings.

### [LocalLimitExec](operators/LIMIT_EXEC.md)
[Local](../src/core/limitPlan.ts) preserves each lane's rows and batch
boundaries up to an independent finite fetch, slicing as needed. No skip.
Each lane has an output end time at cap or EOF, separate from `inputEnded`.
Zero fetch can still read. Need lane-specific upstream stop propagation.
[Native 56 tests](../tests/core/limitPlan.test.ts) compare reads, ends and slices.

### [GlobalLimitExec](operators/LIMIT_EXEC.md)
[Global](../src/core/limitPlan.ts) requires exactly one input. Skip spans
batches; finite fetch or offset alone returns ordered slices without
repacking. Output ends at cap or EOF; fully skipped batches produce no
return. Require the supplied single stream, never insert a gather. Need
poll boundaries for same-time empty reads. [Native 56 checks](../tests/core/limitNative.test.ts)
include a connected TopK → Merge → Limit case.

## Coordination priorities (proposals, not contract changes)

1. **Inspect first.** Bind a versioned physical tree outside core, retaining
   node IDs, child roles, field positions/types, partitioning, ordering and
   unknown flags. Report missing facts and unsupported variants per node;
   never replan, substitute a demo or silently forward rows.
2. **Agree on edge handoff.** Preserve batch boundaries, lineage, states and
   stable identities. Separate availability, consumption, returned batches,
   EOF, early stop and unknown completion. Never infer EOF from the last batch.
3. **Test one bounded path before generalizing.** Try a supplied memory scan →
   filter → projection → local limit. Start without metrics,
   then add labeled synthetic rows and deterministic scheduling. Exercise
   empty lanes, tied deliveries and early stops, verify live operator focus,
   and compare against pinned native outputs. [Same-run metrics](SIMULATION.md)
   can constrain totals, not reconstruct the schedule.
