# SortPreservingMergeExec

Lesson `sort-preserving-merge-exec`. R/S/E/U implemented for the bounded
profile below. The connected example is scoped to Sort → Merge → GlobalLimit
inside the lesson.

## Identity and evidence

Apache DataFusion **56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0**, [locked dependencies](../../datafusion-wasm/Cargo.lock).
The Rust type and printed operator name are `SortPreservingMergeExec`.
The default plan prints `SortPreservingMergeExec: [k@0 ASC NULLS LAST]`;
the limited variant adds e.g. `, fetch=5`. The adapter checks typed node names,
edges, partition counts, sort key, fetches and skip, not these strings.

- [Constructor, properties, ordering requirements and execute](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort_preserving_merge.rs#L94-L417)
- [Runtime buffering](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/common.rs#L173-L213),
  [stream builder](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/streaming_merge.rs#L220-L307)
  and [empty batches](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/stream.rs#L46-L80)
- [Polling, cursor advancement, loser tree and ties](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/merge.rs#L180-L680)
  and [batch assembly](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/builder.rs#L42-L165)
- [Baseline metrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr-common/src/metrics/baseline.rs#L39-L86)
  and [upstream interleaving, NULL, streaming, metrics, cancellation and error tests](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort_preserving_merge.rs#L990-L2057)
- [SortExec TopK path](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L1785-L1848),
  [shared dynamic filters](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/sorts/sort.rs#L4772-L4820),
  [GlobalLimitExec](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L146-L272)
  and [LimitStream skipping and slicing](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L749)

## Shared playback

[`prepareSortPreservingMerge(plan, stream?)`](../../src/core/sortPreservingMergePlan.ts)
accepts at least two bounded, already ordered partitions. Use the
[Sort key and fetch fields](SORT_EXEC.md#shared-playback) without
`preservePartitioning`. There is one output; `fetch` caps the global prefix.
Zero fetch, one-input forwarding, skip, multiple keys and other plan options
are outside this model. No implicit sort or limit node is added.

`sortPreservingMergeFrame(prepared, time)` returns unknown work and snapshot
without a [stream](../../src/core/planStream.ts). A supplied stream specifies
`outputBatchSize`, all batches and input end times. The model validates local
order across batches, skips empty batches and preserves row IDs, cells and
lineage. `start` is preview only. At each supplied boundary it eagerly picks
while every input has a head or observed EOF. Only the winner advances.
The unfinished batch waits for refill, returning on size, fetch or exhaustion.
`inputEnded` tracks observed input ends. The single output (`ended[0]`)
can finish before all input ends are observed when fetch is reached.
Rewinding uses the same decisions and never invents a poll duration.

For equal heads the model favors fewer picks of that key, then lower input
index. This is an illustrative tie policy, not a reproduction of the DF56
loser tree or a prediction of tied identities at a fetch boundary. The
standalone lesson below uses the actual recording instead.

[Model checks](../../tests/core/sortPlan.test.ts) compare batch keys and
complete tie groups against DF56 WASM for both directions, both NULL placements
and full or limited output. With the same synthetic memory table
`t(score Int32 nullable, label Utf8)`, target partitions 2, `batch_size=2`,
default memory pool, P0 `[NULL,3] [1,3]` and P1 `[4,2]`, the locked
[native recorder](../../datafusion-wasm/examples/native.rs) gave:

- `ORDER BY score ASC NULLS LAST LIMIT 4`: local TopK P0 `[1,3] [3,NULL]`,
  P1 `[2,4]`; merge `[1,2] [3,3]`.
- `ORDER BY score DESC NULLS LAST`: local sort P0 `[3,3] [1,NULL]`,
  P1 `[4,2]`; merge `[4,3] [3,2] [1,NULL]`.

## Scenario and controls

How can the first globally ordered batch leave before all inputs end?
Start at the [Sort lesson's](SORT_EXEC.md) locally sorted outputs. Both lessons
use the same synthetic memory table `t(k Int32 nullable, v Utf8 not null)`.
`v` is a unique identity, **not** a secondary sort key. The query is
`SELECT k, v FROM t ORDER BY k ASC` or `DESC`, optionally `LIMIT n` and/or
`OFFSET s`.
Use the default unbounded memory pool and no declared source ordering.

| Setting | Kind and default | Effect |
| --- | --- | --- |
| Partitions | Scenario and session target, 2 (2–4) | Assign whole source batches cyclically, starting at P0. One independently sorted stream per partition, always one merge output. Four partitions at defaults leave P3 empty. |
| Direction | SQL, ASC NULLS LAST or DESC NULLS FIRST | Change both local sort and merge order. |
| Input batches (total) | Scenario, 3 (1–6) | Source batch count, not the number of child returns. Repeat Sort's key sequence with fresh identities. |
| Rows per batch | Scenario and session `batch_size`, 4 (1–4) | Change source packing and output target together. |
| Fetch | SQL, all rows (default) or first 1–24 | `LIMIT n` selects `SortExec(TopK)` and a bounded merge. Re-record, do not truncate a previous run. |
| Skip | SQL, 0 (0–24) | Positive `OFFSET s` adds `GlobalLimitExec` and shows the connected example, starting with the source batches consumed by each sort. |
| Playback | Display, paused at 1× | Speed, seek, stepping, theme and reduced motion preserve event order. |

Valid setting changes immediately re-record and pause at zero. Invalid or
empty custom fetch edits leave the current run intact. Default example
restores all settings, including Skip.

In the default run P0 supplies `[3b 3k 4i 5d]`, then `[6l 7a 8j NULL-c]`.
P1 supplies `[1e 2h 5f 9g]`. Output P0 returns `[1e 2h 3b 3k]` **before**
the second P0 input, then `[4i 5d 5f 6l]`, then `[7a 8j 9g NULL-c]`.
After selecting 5d, P0 has exhausted a batch, not necessarily its stream.
It must supply a head or end before another pick. Fetch 5 returns the first
batch and `[4i]` in the two-input example, without observing either input end.
Tie order is an observation, not a SQL guarantee.

## Connected example: Skip 2, Fetch 3

Select **First 3** and **Skip 2** with the other defaults. The recorded
DataFusion 56 SQL plan for `ORDER BY k ASC LIMIT 3 OFFSET 2` has:

1. `DataSourceExec` with two partitions. The lesson shows its returns as
   Sort inputs. The first partition reads eight rows, the second four.
2. One `SortExec(TopK)` with two partitions, each capped at **5**, not
   necessarily returning five. In this recording the merge receives
   `[3b 3k 4i 5d]` and `[1e 2h 5f]`. Shared TopK filters can prune candidates,
   and demand may stop before another return. Do not infer discarded rows,
   buffer contents or worker overlap from these counts.
3. `SortPreservingMergeExec` with fetch **5** across all partitions:
   `[1e 2h 3b 3k]`, then `[4i]`. The two skipped rows must be included in
   the globally ordered prefix.
4. `GlobalLimitExec` on P0 skips **2**, fetches **3**, returning `[3b 3k]`
   and `[4i]`. Its end is recorded; neither the merge nor either local sort
   has a recorded output end. The source streams did end.

With Skip 0 the optimizer has no separate limit node here. Keep the original
standalone merge view and timing. With Skip positive and Fetch **All rows**,
the plan has a full sort and unbounded merge fetch, then a skip-only
`GlobalLimitExec`. Skipping a whole batch produces no result batch. A skip
at or beyond the input count can yield no rows, with a recorded merge end.

## Execution contract

One child, unspecified distribution. Each partition must satisfy the same
lexicographic ordering **across** batch boundaries. Merging does not sort
unordered input. Schema, boundedness and pipeline behavior come from the child.
Multiple inputs keep the merge ordering, not arbitrary other local orderings.
Output is `UnknownPartitioning(1)`, executable only at partition 0. Without
fetch return every row once; otherwise return at most the first `fetch` rows.

For multiple inputs, execution is eager and cooperative. `spawn_buffered(stream, 1)`
uses a channel on multithreaded Tokio; the [current-thread recorder](../../datafusion-wasm/README.md#what-is-recorded)
passes streams through. No worker, channel-depth or overlap inference. Initial
polling continues across unresolved inputs even if one is pending. Skip empty
batches. Require a head or observed end from every stream before choosing.
Pending alone neither ends a stream nor flushes the builder.

The loser tree retains comparisons. Select its winning head, append a row
reference to one shared builder, check fetch, then check batch size. A full
batch can return before advancing the winner. Only the winner advances; refill
it if necessary and update its path. Flush a nonempty remainder at exhaustion
or fetch. The default round-robin tie breaker balances tied streams, not all
rows. Disabling `with_round_robin_repartition` favors input order and is not
a lesson control. A child error terminates without returning unfinished rows.
Dropping the stream releases demand; missing EOF is not evidence of cancellation.

The builder retains referenced batches and interleaves columns. Reservations
are not the number of visible heads. This profile omits spill runs, offset
overflow, resource exhaustion, arbitrary keys, unbounded inputs and injected
runtime cancellation. Output-partition metrics include `output_rows` (rows),
`output_batches` (batches), `output_bytes` (bytes), `elapsed_compute` (time)
and start/end timestamps. Display counts come from polls, not aggregate
metrics. No wall time, byte or CPU estimates.

Zero input partitions is invalid. With one direct input the operator forwards
its stream or uses `LimitStream` with fetch. This SQL plan omits the merge
then. The multi-input builder handles fetch zero with an empty stream; SQL
`LIMIT 0` instead planned `EmptyExec`. Neither is a selectable merge profile.

## Evidence in playback

The [adapter](../../src/core/sortPreservingMergeRecording.ts) reads completed
polls in recorded order, not Sort's independent teaching clocks. Pending adds no
step. Each input/output batch and end is recorded. Between returns the adapter
infers picks from the recorded permutation, checks each against eligible heads
and preserves the recorded winner on ties. It rejects invalid shapes, bad
identities, ordering violations, errors and incomplete results. Snapshots and
event order are deterministic for a given recording. Teaching spacing: 1 unit
per batch, 0.6 per inferred pick and 0.4 per end. Connected runs include
source and limit polls on the same clock. The skipped count and crossed-out
keys follow from `skip` and the merge returns so far; they are not extra
recorded events. Check each actual limit return against the unskipped suffix
of the corresponding merge batch, including identities for tied keys. Only
the root's recorded end completes the run.

The [presenter](../../src/ui/lessons/merge/MergeDiagram.tsx) reads bottom to
top. Previews below are upcoming recorded batches, not a measured queue.
Each input has one cursor. The shared dashed batch is unfinished, never
counted as output. `From` identifies the input partition and source batch.
**Merged rows** shows the merge history before skipping. **Result rows** shows
the distinct limit returns. In the connected example each SortExec partition shows its
latest complete return separately from the advancing cursor. Use **Next event** or
the text inspector to follow choices, Enter/Space to inspect a batch and
Escape to close. Reduced motion removes travel; narrow layouts scroll together.

## Validation

- [Native generation](../../tools/reference/README.md#sortpreservingmergeexec):
  four reviewed [DF56 cases](../../fixtures/merge/datafusion-56.0.json).
  Compare batch keys and row multisets, not tie order or scheduling. Neither
  limited fixture cuts a tie.
- [Core checks](../../tests/core/sortPreservingMerge.test.ts): the 288 original
  WASM profiles (All or First 5), all fetch sizes on a repeated-key input with
  and without skip, recorded batch slices and observed ends, typed plan
  mismatches, local order, refill dependency, empty streams and failed traces.
  The connected example is checked against DF56 WASM, not a new native fixture.
- [Browser behavior](../../tests/browser/merge.spec.ts) and [visual cases](../../tests/browser/merge.visual.spec.ts):
  keyboard, rewind, motion, embedding, light/dark, mobile, tie/refill and short
  fetch. Run sequentially per [testing guide](../TESTING.md).

Re-audit on changes to DataFusion, Arrow, optimizer shape, fixture or recorder.
