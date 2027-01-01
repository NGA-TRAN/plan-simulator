# Imported limits and pushed-down fetch

The [physical engine](../src/core/physical/playback.ts) executes the supplied
operators and `execution.batch_size` against bound in-memory batches. It does
not insert a gather, infer fetch from SQL or move a limit. Counts are
nonnegative safe integers. Row IDs, typed cells, input order within a stream
and batch boundaries survive slicing.

## Three different stopping rules

Apache DataFusion 56.0.0, revision `7e7ae72a820e2bf87da1205b96639fba334ed2f7`:

- [MemorySourceConfig](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L65-L79)
  opens one [MemoryStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/memory.rs#L78-L121)
  per partition. Its own fetch caps rows **per partition** before
  [batch splitting](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/source.rs#L456-L477).
  Zero produces no batch. Scan events represent visible stream returns, not
  internal accesses to a batch handle while testing for end of stream.
- [CoalescePartitionsExec](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce_partitions.rs#L187-L268)
  counts **across inputs**. Its [ObservedStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L541-L593)
  releases the inner stream immediately on a slice. After an exact fit
  (including zero), the next poll can discard one ready input. There is no
  such poll if the parent limit already stopped.
- [LimitStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L750)
  polls and skips **before** testing fetch, even zero. A positive fetch
  stops on the last selected batch, including an exact fit. The
  [adapter](../src/core/physical/limit.ts) uses the [shared slice rule](../src/core/limitPlan.ts).
  LocalLimitExec has zero skip and a separate finite fetch per partition.
  GlobalLimitExec requires one input partition and accepts `fetch: null`
  for OFFSET alone. An empty batch is not EOF; an ongoing skip poll passes
  over empty batches even after exactly satisfying skip.

## Teaching schedule and boundaries

Finite limits accept a direct memory scan or one gather over a memory
scan. A fetched gather likewise requires a direct memory scan. Other
early-stop paths are rejected, even when a particular input might be
short enough to drain. OFFSET alone can drain any supported single stream.
No filter fetch, arbitrary subtree cancellation or file-reader model.

For a bounded gather, assume concurrent native senders and at most one
queued batch per input. The native channel has capacity equal to the input
count; the one-per-input policy is illustrative, not guaranteed. Choose the
earliest ready head, breaking ties by partition number. Refill only the
consumed head while demand remains. Assume a ready poll whenever more
memory data exists, without intervening Pending polls. One input is direct.
This is not a replay of native task order, WASM scheduling or timings.

For example, with synthetic four-row batches, scan assignment counts
`[8, 6, 4, 3]` and fetch 7 on both scan and gather, the gather can forward
four rows from P0 and three from P1. Global skip 2, fetch 5 then returns
two rows and three rows. Other scan returns can be queued but never read
by the gather. Without ORDER BY the selected row IDs are schedule-dependent.

To see the difference, run `SELECT id FROM orders LIMIT 5 OFFSET 2` on
Medium shop with target 4. With the same scan and gather fetch of 7, batch
size 2 gives `2 + 2 + 2 + 1` in the teaching schedule. Size 16 lets the first
batch satisfy the entire gather. [Gather details](../src/ui/customPlans/PhysicalGather.tsx)
move one selected input at a time, distinguish ready batches from forwarded
ones and show the final slice. **First gathered batch** seeks to the first
actual return, not the first arrival. Other ready inputs can go unconsumed.

Count each stage's committed input updates, not everything its child
returned. `skipped` and `excluded` are counts for that input batch: leading
offset rows and trailing unreturned rows respectively. A gather `Discard`
has no corresponding output. Unrequested assignments and split tails
have no return event. `endAt` denotes completion or early stop, not proof
of source exhaustion. Probe readiness, transfer time and playback budgets
are shared with the other operators.

[Focused tests](../tests/core/physicalLimit.test.ts) check batch size 4
against the pinned [limit](operators/LIMIT_EXEC.md) and
[gather](operators/COALESCE_PARTITIONS_EXEC.md) fixtures. Compare direct
reads and slices per lane, complete unordered gathers as multisets, and
limited gathers by cardinality and per-input prefix, not exact interleaving.
