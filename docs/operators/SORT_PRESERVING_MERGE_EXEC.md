# SortPreservingMergeExec

`SortPreservingMergeExec` turns sorted partitions of one child into one
globally ordered stream (P0), preserving the schema. Each input must stay
sorted **across batches**. The merge does not sort unordered rows.

## Standalone recording

The [lesson](../../src/ui/lessons/merge/MergeLesson.tsx) uses [Sort’s](SORT_EXEC.md)
synthetic memory table `t(k Int32 nullable, v Utf8 not null)`. The
[adapter](../../src/core/sortPreservingMergeRecording.ts) checks the typed
physical plan and replays completed DataFusion 56 WASM polls in order.
Batch returns and ends are recorded. Picks are inferred from unique `v`
values and checked against the available heads. `v` is not a secondary key:
the displayed tie order belongs to this run, not to `ORDER BY k`.

- **Inputs:** 1–6 source batches (default 3), assigned cyclically to 2–4
  partitions (default 2, also the session target). Rows per batch sets both
  source packing and `batch_size` (1–4, default 4). Default memory pool.
- **Order:** `k ASC NULLS LAST` (default) or `k DESC NULLS FIRST`.
- **Fetch:** All rows (default) or `LIMIT 1–24`. A finite limit re-records
  local TopK and the capped merge. **Skip** defaults to 0; `OFFSET 1–24`
  adds `GlobalLimitExec`.

Wait for a head or observed end from every partition. Only the winner
advances. Empty batches and pending polls neither end a stream nor flush the
builder. A full batch can return before the winner refills. Fetch or exhaustion
also makes a nonempty remainder ready. Only a recorded return counts as output.

With defaults, `[1e 2h 3b 3k]` is ready at 4.4u and returns at 5.4u.
At 6.6u P0 wins the tie on 5. The builder holds `[4i 5d]` until P0 supplies
6, then P1’s 5 can advance. With **First 5**, the second return is just
`[4i]`; neither input end was observed. Units are illustrative, not latency.

## Shared playback

The [shared model](../../src/core/sortPreservingMergePlan.ts) runs on the host
playhead, independently of the standalone recording.

1. Call `prepareSortPreservingMerge(plan, stream?)` once with at least two
   bounded, ordered partitions and [Sort’s key and fetch fields](SORT_EXEC.md#shared-playback)
   without `preservePartitioning`. Supply `outputBatchSize`, batches and
   `endAt` per partition. `start` is preview only.
2. Render `sortPreservingMergeFrame(prepared, time)`. Without a stream, work
   and snapshot are unknown. Otherwise inspect `heads`, `building`, `outputs`
   and `inputEnded`. Fetch can set `ended[0]` before every input ends.

The model picks eagerly at supplied boundaries. Ties favor fewer picks of
that key, then lower input index. This does **not** predict native tie order.

[Native check](../../datafusion-wasm/examples/native.rs): synthetic
`t(score Int32 nullable, label Utf8)`, two partitions, `batch_size=2`, default
pool. For P0 `[NULL,3] [1,3]`, P1 `[4,2]`, `ORDER BY score ASC NULLS LAST LIMIT 4`
returned `[1,2] [3,3]`; `DESC NULLS LAST` returned `[4,3] [3,2] [1,NULL]`.

## Connected example: Skip 2, Fetch 3

With other defaults, `ORDER BY k ASC LIMIT 3 OFFSET 2` needs five rows:

1. `DataSourceExec` supplies eight rows to P0 and four to P1. Each
   `SortExec(TopK)` partition is capped at five, not guaranteed to return five.
2. The merge returns `[1e 2h 3b 3k]`, then `[4i]` across both partitions.
3. `GlobalLimitExec` skips two and returns `[3b 3k]`, then `[4i]`. Skips
   follow from the offset and merge returns; result batches are recorded
   separately. Both sources and GlobalLimit ended. Neither local sort nor
   the merge has an observed output end.

With **All rows**, OFFSET alone adds no TopK or merge cap. A whole skipped
batch produces no result batch. Skip 0 omits the separate limit here.

## Evidence and reproduction

Apache DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`),
Arrow **60.2.0** ([lockfile](../../datafusion-wasm/Cargo.lock)).

- Sources: [ordering and execution](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort_preserving_merge.rs#L94-L417),
  [loser tree and round-robin ties](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/merge.rs#L180-L680),
  [assembly](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/builder.rs#L42-L165),
  [TopK](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L1785-L1848),
  [skip and slice](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L749).
- Build WASM, then run `node --test tests/core/{sortPreservingMerge,sortPlan}.test.ts`.
  Compare batch keys and row multisets against the [four native cases](../../fixtures/merge/datafusion-56.0.json),
  not tie order or scheduling. [Regeneration](../../tools/reference/README.md#sortpreservingmergeexec).
  OFFSET is checked against WASM. See [behavior](../../tests/browser/merge.spec.ts)
  and [visual checks](../../tests/browser/merge.visual.spec.ts).
- Outside scope: single-input forwarding, zero fetch, multiple keys, unbounded
  streams, spills, cancellation and worker timing. Invalid or incomplete
  recordings are rejected.
