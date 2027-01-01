# CoalescePartitionsExec

`CoalescePartitionsExec` forwards whole batches from any ready input to output P0.
It does not combine small batches. Unlike an [ordered merge](SORT_PRESERVING_MERGE_EXEC.md),
it never compares rows or waits for every input to supply a head or end.

## Identity and evidence

Apache DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`),
Arrow **60.2.0** ([Cargo.lock](../../datafusion-wasm/Cargo.lock)).
See [properties and execution](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce_partitions.rs#L36-L303),
[ObservedStream fetch](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L520-L593)
and [upstream tests](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce_partitions.rs#L457-L700).

## Scenario and settings

The [browser lesson](../../src/core/coalescePartitionsRecording.ts) records a
fresh query per setting change. Synthetic `t(id Int32 NOT NULL, amount Int32 NOT NULL)`
has `amount = id × 10`, increasing IDs per partition and no declared sort.
Batch size 4, default optimizer, unbounded memory pool.

- **Partitions** (input count and session target, default 3): P0 `[1 2 3] [4 5]`,
  P1 `[6 7] [8 9 10]`; add P2 `[11]` at three and empty P3 at four.
- **All rows** (default): `SELECT id, amount, row_number() OVER () AS r FROM t`.
  Stop before the window. The default browser run returns `[1 2 3] [6 7] [11] [4 5] [8 9 10]`.
  The one-row batch stays separate. **11 → 4** breaks global ID order.
- **First 4 / First 5**: `SELECT id, amount FROM t LIMIT n` sets fetch on
  the gather and source. With three inputs, the browser returns `[1 2 3] [6]`
  (7 sliced off) or `[1 2 3] [6 7]` (11 read afterward, never returned).
  Native returned `[1 2 3] [4]` or `[1 2 3] [4 5]`. Neither schedule is required.

## Execution contract

One child, no required distribution or ordering. Output `UnknownPartitioning(1)`
preserves schema and boundedness, not ordering metadata. Zero input partitions
is invalid; one passes through except for fetch.

Native tasks can read ahead into a shared channel whose capacity equals the input count.
WASM polls streams cooperatively with `select_all`. Both preserve each input’s
sequence without guaranteeing rotation. Without fetch, drain all streams to EOF.
An empty batch is not EOF.

Fetch counts **total** rows. A slice releases the stream immediately. An exact
fit allows an extra read because the next poll checks the child before the cap.
Missing ends prove neither drain nor cancellation.

## Host-scheduled physical plan

### Shared playhead interface

1. Call [`prepareCoalescePartitions({ partitions, fetch }, stream?)`](../../src/core/coalescePartitionsPlan.ts)
   once. Use a positive input count and a nonnegative safe integer fetch or
   `null`. No SQL or pushdown. Without a stream, work and snapshot are unknown.
2. Supply a [PlanStream](../../src/core/planStream.ts): `start` previews, `at`
   delivers. Cross-input ties require `order` listing **all** batch IDs, even
   unread ones, in time and per-input order.
3. Call `coalescePartitionsFrame(prepared, time)` at the host playhead.
   `reads` and `inputEnded` are per source. `outputs[0]` retains source,
   batch, row IDs, cells and lineage even on slices.

This model drains ready batches before simultaneous EOFs. After an exact fit
(including fetch zero at time zero), only an already-ready batch can be read.
Producer read-ahead, contention, spill and cancellation are not modeled.

## Reading and checking playback

The [scene](../../src/ui/lessons/coalescePartitions/CoalesceScene.tsx) previews
recorded reads, not queue depth. Only EOF confirms an empty input. **Returned IDs**
groups actual returns by batch; **Inspect data** includes omitted rows. Counts
come from completed polls. Motion and timing (1u per batch, 0.4u per end) are illustrative.

- [Reproduce](../../tools/reference/README.md#coalescepartitionsexec) the
  [nine native cases](../../fixtures/coalescePartitions/datafusion-56.0.json).
  [Recording](../../tests/core/coalescePartitions.test.ts) and [model tests](../../tests/core/coalescePartitionsPlan.test.ts)
  check full multisets and valid limited interleavings, not identical schedules.
- Run [behavior](../../tests/browser/coalescePartitions.spec.ts) then
  [visual checks](../../tests/browser/coalescePartitions.visual.spec.ts) per the [testing guide](../TESTING.md).
