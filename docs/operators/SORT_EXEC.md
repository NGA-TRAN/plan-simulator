# SortExec

Open `/?lesson=sort-exec`. **Can the first batch leave before the last one arrives?**
Only if the input guarantees the requested order within each partition.
Seeing sorted values in one batch is not enough.

## Try it

Keep the defaults (two partitions, three batches of four rows, `k ASC NULLS LAST`).
Change **Input order** and **Fetch**. Each partition gets the same rows in both
examples. The sorted example rearranges them **across** batch boundaries.

- **Unordered · All rows:** P0 holds eight rows at 4u. P1 has already returned
  its four rows. Each partition sorts at its own input end.
- **Unordered · First 3:** TopK keeps at most three candidates per partition.
  A full set can tighten a shared cutoff for later batches. In this run P0
  returns three rows and P1 returns two. Ties at the cutoff do not beat it.
- **Already sorted · All rows:** both partitions forward four rows at 2u.
  Batch boundaries stay intact.
- **Already sorted · First 3:** each partition takes three rows from its first
  batch. P0 never requests B3. The node still prints `SortExec(TopK)` but
  executes a `LimitStream`, not a heap.

`v` identifies each row, not a second sort key. Equal keys have no guaranteed
tie order. **Peak** counts retained rows per partition, not bytes. Candidate
decisions are inferred; input and output batches are recorded. Times and
partition overlap are illustrative.

The lesson stops at the local outputs. For global order or `OFFSET`, see
[SortPreservingMergeExec](SORT_PRESERVING_MERGE_EXEC.md).

## Shared playback

[prepareSort(plan, stream?)](../../src/core/sortPlan.ts) takes `partitions`,
`preservePartitioning`, a nullable Int32 `column`, `direction` (`asc` or `desc`),
optional `nullsFirst` (default true for DESC), and optional positive `fetch`.
Without partition preservation, supply one partition. No stream means unknown
execution, not empty input.

Call `sortFrame(prepared, time)` with the host playhead:

- By default, rows stay buffered until local EOF, then return in
  `outputBatchSize` chunks. For TopK, give nonempty batches in different
  partitions distinct arrival times so the shared cutoff has a defined order.
- Set `inputOrdered: true` only for an exact local ordering guarantee. The
  model checks every batch boundary, forwards batches at arrival and stops
  each partition at fetch or EOF. It preserves row IDs, cells and lineage.

The bounded model does not plan SQL, simulate spilling or support partially
ordered input. Stable ties are a teaching choice, not a native guarantee.

## Evidence and checks

Apache DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`),
[locked dependencies](../../datafusion-wasm/Cargo.lock), default memory pool,
session target = partition count (1–4), `batch_size` = rows per batch (1–4).

- [SortExec execution paths](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L1768-L1864),
  [TopK](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/topk/mod.rs#L405-L877)
  and [LimitStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L749).
- The [recorder](../../datafusion-wasm/src/lib.rs) validates the ordered fixture
  and declares its order **after** SQL optimization to keep SortExec present.
  This tests execution, not whether the planner would retain a redundant sort.
- [Native checks](../../datafusion-wasm/tests/recording.rs),
  [WASM recordings](../../tests/core/sortRecording.test.ts),
  [shared playback](../../tests/core/sortPlan.test.ts) and
  [browser tests](../../tests/browser/sort.spec.ts). The older
  [55.2 fixture](../../fixtures/sort/README.md) covers single-partition full sorts only.
