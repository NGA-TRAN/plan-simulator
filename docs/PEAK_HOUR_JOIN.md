# Peak hour counts with a join: feasibility and navigation proposal

Development preview only. The [current lesson](FULL_PLANS.md), embedding API and release
manifest are unchanged. The question for a second lesson is **why can COUNT
stream while MAX is still waiting?** Follow one hourly count from `rides`,
match it to a name from `stations`, and see when the join actually returns it.

## Review the branching preview

Run `npm run dev` and open `/?lesson=join-preview`. The preview shows the
five operators up to and including the join in **4 sorted station ranges**.
Open **Plan tree**, then use **First match** and **First batch to MAX**.
Compare matched rows with buffered and returned rows. The first partition
can return its batch while others are still probing. At the end, all four
buffers and all connections are empty. The left half of `HashJoinExec`
holds four station indexes. Each probe buffer on the right sits directly
above its input partition and below its output stream.

Double-click, tap or press Enter on any operator to open its live scene.
Use **Jump to operator** to switch between the station scan, ride scan,
COUNT, projection and join at the same playhead. Dotted links connect each
probe to its build index. Each probe shows one example from its last
completed batch. Select a build table, probe, moving batch or output to pause
and inspect rows. Closing data returns to the scene; Back or Escape returns
to the plan. Opening or leaving the scene does not pause playback.

The [fixture](../src/core/fullPlans/joinPreview.ts) shares the rides scan,
COUNT and projection with Peak hour counts. The local build completes before
pulling that partition's direct probe branch. Each match contributes one row
because this sample has one station for every probe key. The shared
[HashJoin model](../src/core/hashJoinPlan.ts) uses Int32 keys, projection
`[0, 1, 3]` and the 1,024-row output target. The native check compares all
24 build rows and all 486 projected matches as multisets. The
staggered starts, durations, intermediate counts at each step and order of
completion illustrate one schedule; only the totals below were observed.

Mixed input, downstream MAX and projection, Compare and host discovery
are outside this preview. The dev-only route is
not a lesson ID and must not be added to the released manifest.

## Reproduce the evidence

Use the [browser checks](../tools/reference/README.md#bike-share-peak-hour-counts).
The [join check](../tools/reference/peakJoin.mjs) pins the exact SQL and physical
plan digests. `--print` shows the SQL and both root-first plans. The input is
the public [Bike share v1 catalog](https://github.com/NGA-TRAN/plan-query-engine/blob/ca0199aabd916732e2d9e8613491d974c640ad2e/src/datasets/bikeShare.ts)
from `plan-query-engine@0.1.0-alpha.4`, DataFusion 56.0.0, not a retyped query.
Preset `hourly-peak-join` is 247 UTF-8 bytes, SHA-256
`1a9ee3f8f5232e001ed35bc80a9e88810c13f9ec42448fc60623133b7605d0ec`.
Plan digests use `physicalPlan.trimEnd()` plus one LF.

Use four target partitions, batch size 1,024, preview 50 and only
`hash_join_single_partition_threshold = 0` (bytes) on **both** layouts.
Change only `rangeLayout`. This needs its own settings profile; don't inherit
the two-aggregate lesson's `subset_repartition_threshold = 0`.

- Defaults, setting only the row threshold to zero, or using only the
  two-aggregate lesson's override each gave `CollectLeft`.
- Setting the byte threshold to zero gave `Partitioned`. Adding either the
  row or subset override to that produced the same respective plans.
  [Join selection](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/join_selection.rs#L100-L120)
  checks available size statistics first and falls back to row counts. This
  result is specific to these inputs, not a general way to force every join.

## Read the two physical plans

Both read the same 81,920 synthetic rides and 24 unique stations. The left
input builds a lookup by `id`. The right input probes with the hourly counts
after `ProjectionExec` drops the hour and names the count `trips`.

**2 mixed-station partitions · 11 operators.** The station `DataSourceExec`
reads one batch; `RepartitionExec` distributes it by `id` from one partition
to four. On the rides side the two supplied partitions already map to four
scan partitions of 20 batches each. `AggregateExec` computes Partial COUNT,
`RepartitionExec` groups by `(station_id, start_hour)`, then `AggregateExec`
finishes the count in FinalPartitioned mode. After projection a third
`RepartitionExec` groups by `station_id` alone. Equal pairs were together,
but different hours for the same station need not have been.

**4 sorted station ranges · 7 operators.** Both sources use cuts `[3, 9, 16]`.
Stations have one batch per partition with 2, 6, 7 and 9 rows. Rides have
23, 18, 21 and 20 batches, ordered locally by station and hour. `AggregateExec`
uses SinglePartitioned COUNT with full clustering. Projection preserves
station placement. Both sides already agree on where a station belongs;
there is no `RepartitionExec`.

**After the branches meet.** Both use `HashJoinExec` (Partitioned, Inner)
on `id@0 = station_id@0`. The join itself projects `[id@0, name@1, trips@3]`.
There is no extra projection operator here. `AggregateExec` computes
SinglePartitioned MAX grouped by `(id, name)`; the root `ProjectionExec`
names `busiest_hour_trips`. Mixed has no clustering annotation. Sorted has
`group_clustering_mode=Partial([0])`: only `id` is known to be contiguous.
This is [partial clustering](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_single_stream.rs#L61-L90),
**not** a Partial aggregate emitting intermediate states.

All six profiles per layout returned the same 22 answers, including Dock 1
with 1,366 trips in its busiest hour. Stations 23 and 24 have no matching
hour, so they are absent, not zero. A separate diagnostic join retains the
hour to check all 486 matches as a multiset, not just the winning counts.
It does not measure the preset's execution.

## What the join changes

Separate browser `ANALYZE` runs, matched to the unmeasured plan text:

- Both builds received 24 rows in four batches. Both probes received 486 rows,
  in **4 batches for mixed and 82 for sorted**.
- Both joins returned 486 rows in **four batches**. The root returned 22 rows
  in four batches for mixed and eight for sorted.

Why so few join returns? DataFusion builds a [partition-local lookup](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/exec.rs#L1736-L1757),
then [buffers matching rows](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L991-L1019).
Even all 486 matches together fall below the [half-target bypass threshold](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs#L44-L55)
of 512 and the output target of 1,024. With no fetch limit, each nonempty
join stream [flushes its remainder on completion](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L664-L708).
This is internal buffering, not a new plan node or an all-partitions barrier.

Teach **matched**, **buffered**, and **returned to MAX** separately. For
example, on sorted input, after the first match show the buffered count
increase while MAX still has no input. The shared HashJoin model returns
four end-of-stream batches with the modeled sorted projection.
That check is not a recording of partition splits, polling, memory, timing
or first-result order. Do not reuse the first lesson's 75% station totals.
Compare equal **rides** read; report station build progress separately.

## Proposed navigator

Keep the execution view primary. Retain the short summary for the current
linear plan. For a join, name the two inputs and the join rather than printing
the branches as one chain. Let **Plan tree** expand a root-first outline
beside the animation, or above it on narrow screens. In Compare, keep both
trees independently expandable. Keep the exact text in **View SQL & plan**.

- Use actual DataFusion names, scan relation, aggregate function/mode and
  named **Build · stations** and **Probe · hourly counts** children. Indicate
  active work on both branches, separately from the selected operator.
  Show state in text, not just color. No second animated copy of the plan.
- Selecting an entry centers the matching operator and suspends Follow flow,
  without pausing or seeking. Double-click, tap, Enter/Space or Inspect opens
  that live Basic Operator view. Escape or Back restores the viewport and
  keyboard focus. Follow resumes only on request. No bouncing between inputs.
- Keep one clock per layout. Preserve selection, viewport, zoom, playback
  and Compare state across ordinary reactivation; pause when hidden, with
  no auto-resume. A new navigation request still opens Single plan.
  Match comparable work by function and relation, never by list position;
  do not invent a counterpart for a missing exchange.

## Implementation order and review gates

1. **Basic Operators, independently testable.** Extend
   [HashJoinExec](../src/core/hashJoinPlan.ts) beyond nullable Utf8 keys and
   per-probe returns: validate Int32 keys without coercion, support the
   supplied projection, and track buffered matches and partition-local
   returns. Test build readiness, empty input, multiple small probes,
   bypass, final flush and rewind. Extend [AggregateExec](../src/core/aggregatePlan.ts)
   for prefix `[0]` on composite keys. Test interleaved names under one ID,
   a boundary across batches and the final group at end of input. Reuse the
   existing scan, projection and exchange models with supplied assignments.
2. **Review the branching preview.** The shared [viewport](../src/ui/fullPlans/PlanViewport.tsx)
   supports the existing lesson and this two-input fixture. The outline and
   diagram use the same physical inputs. Test both themes, touch, keyboard,
   reduced motion and rewind, plus Compare and reactivation in the first lesson.
3. **Join lesson PR.** Connect the shared operator models to the two branches.
   Respect different source partition counts. Gate a
   probe on its build readiness and arrival, not a global clock tick. Test
   staggered completion, no premature MAX input, no duplicate transfers and
   no future rows on rewind. Label illustrative hash routing and schedules.
   Pin the new manifest entry, profile, SQL, both plan files and expected
   results separately. Have the host independently verify compatibility
   before enabling navigation. No host routing or runtime SQL dependency here.
