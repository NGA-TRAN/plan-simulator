# SortExec on a bound physical stream

Can P1 return a batch while P0 is still reading? **Yes.** An unordered
partition waits for its own end of input, not the last batch and not every
other partition. A declared, matching order permits forwarding even earlier.
This is a finite teaching model of the supplied V2 node, not a recording.

[`executeSort(node, child, batchSize, available)`](../src/core/physical/sort.ts)
accepts a `PhysicalNode<Sort>`, one child `Stage`, the positive session batch
target and the earliest work time per lane. It returns a `Stream`. With
`preservePartitioning`, widths must match; otherwise both sides must have
one partition. It never inserts an exchange or merges lanes.

## Order and demand

- Use the supplied sequence of column slots, each with `descending` and
  `nullsFirst`. Nullable Int32 uses `number`; Int64 and UInt64 use exact
  `bigint`. The [shared comparator](../src/core/physical/ordering.ts) also
  accepts valid Utf8 in Unicode scalar order, without locale collation.
  NULL placement is independent of direction. The adapter assigns
  equal tuples equal Int32 ranks across lanes for the
  [shared model](operators/SORT_EXEC.md#shared-playback). It submits rows
  in their original order, then restores the original row objects by ID.
  Stable ties are a teaching choice, not an engine guarantee.
- **Full sort:** each committed read adds to `retained`. The buffer is a
  prefix of the input, so playback need not copy that prefix at every step.
  At local EOF the `Sort` update makes sorted chunks ready. The first return
  follows one transfer later. Ready rows are not returned rows. Empty input
  still requires EOF and produces no batch.
- **Unordered with positive `fetch`:** TopK keeps at most that many candidates
  per lane. `buffered` holds the current candidates, best first. A full lane
  can publish a tighter shared cutoff at a batch boundary. A later key must
  beat the cutoff; previous winners in other lanes are not retroactively
  removed. A nonempty lane may therefore return fewer than `fetch` rows.
  Local EOF still gates returns. Multi-partition TopK accepts only one key;
  single-partition TopK also accepts tuples.
- **`inputOrdered: true`:** the binder must establish the requested ordering.
  Validate it within and across batches. Forward each batch, including empty
  batches, without a sort buffer. A fetch can slice the last supplied batch
  and stop without awaiting EOF. Reject a fetch that would require cancelling
  already scheduled later child batches. Observing sorted data alone never
  selects this path.

## Clock and focus

Work starts after availability and transfer from the child. A local sort
starts no earlier than `child.endAt[p] + transfer` and the last committed
read, even for a delayed EOF. For the shared model, events receive ordinal
positions in commit order, breaking simultaneous commits by partition index.
The physical stream keeps its own timestamps. These are illustrative steps,
not evidence of polls, worker placement, runtime cost or overlap.

[`PhysicalSort`](../src/ui/customPlans/PhysicalSort.tsx) takes `PhysicalScene`.
It shows connected transfers below and above one operator, with input
positions beside the keys. Inspect the key definition, latest input, current
buffer or ready rows, and returned rows. `retained` at readiness minus rows
returned gives the remaining count. The playhead controls both inspection
and motion; reduced motion skips the reorder animation.

For parallel TopK, **First shared cutoff** seeks to the first committed
`publishedCutoff`. The header shows the latest published key and its source
partition; each lane shows its own boundary while its candidate set is full.
The cutoff is not a global candidate list. When the supplied parent is a
`SortPreservingMergeExec` with fetch, it selects the global result from the
ordered local streams. For `SELECT id, amount FROM orders ORDER BY id LIMIT 5`
on Medium shop at target 4, batch size 16, P0 publishes 105 first in this
schedule. The publishing order is not a measured DataFusion event.

The bounded executor accepts 1–8 lanes, 1–16 keys, up to 100,000 rows and
10,000 batches per side, positive safe-integer targets and fetches, and
nonnegative input and availability times below `2^45` teaching units.
The sum over TopK reads of `min(rows seen in lane, fetch)` may not exceed
1,000,000 candidate references. These are simulator guards, not DataFusion
limits. No partial-order optimization, computed keys, spill, memory
accounting, backpressure or general upstream cancellation is modeled.

## Evidence and checks

Apache DataFusion **56.0.0**, `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0** ([lockfile](../datafusion-wasm/Cargo.lock)):
[SortExec](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L1768-L1864),
[TopK](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/topk/mod.rs#L405-L877)
and [LimitStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L749).

Run `node --test tests/core/physicalSort.test.ts`.
The [native TopK cases](../fixtures/limit/datafusion-56.0.json) use three
synthetic batches, target size 4, fetch 3, default pool, and 1–4 partitions
with `drainSort: true` ([regeneration](../tools/reference/README.md#locallimitexec-globallimitexec-and-sortexec-topk)).
Compare key batches and source membership under a compatible lane-major
schedule, not timings or tied identities. In the two-lane ASC case, P0
publishing its second cutoff before P1 reads leaves P1 with `[1, 2]`;
interleaving the first reads instead allows `[1, 2, 5]`. The fixture is not
a schedule trace. The [older 55.2 reference](../fixtures/sort/README.md)
checks only single-partition full sorts, comparing key batches and row
multisets. Multi-key, 64-bit, Utf8, timing and rejection tests are synthetic.
