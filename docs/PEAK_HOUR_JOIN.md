# Peak hour counts · aggregate → join → aggregate

The second [Query Plans lesson](FULL_PLANS.md) asks **why can COUNT
stream while MAX is still waiting?** Follow one hourly count from `rides`,
match it to a name from `stations`, and see when the join actually returns it.

## Walkthrough

Run `npm run dev` and open `/?lesson=bike-share-hourly-peak-join`.
The lesson starts in **4 sorted station ranges**.
At **First match**, P0–P3 hold 0, 7, 7 and 8 matches respectively.
All 22 are buffered; none have been returned. At **First
batch to MAX**, P1 has returned 132 rows and the other three partitions
still hold 22, 146 and 146 rows. Only the 132-row batch is traveling to MAX.
Open `HashJoinExec` at either checkpoint to compare its per-partition counts with
the overview. The target is 1,024 rows, but each partition flushes its
remainder when its probe input ends. On mixed input the first match and
the flush coincide in this teaching schedule. At completion all four
buffers and all connections are empty. The left half of `HashJoinExec`
holds four station indexes. Each probe buffer on the right sits directly
above its input partition and below its output stream.

Double-click, tap or press Enter on any operator to open its live scene.
Use **Jump to operator** to switch between the two branches, join,
MAX and final projection at the same playhead. Dotted links connect each
probe to its build index. Each probe shows one example from its last
completed batch. Select a build table, probe, moving batch or output to pause
and inspect rows. Closing data returns to the scene; Back or Escape returns
to the plan. Opening or leaving the scene does not pause playback.

The [fixture](../src/core/fullPlans/joinPreview.ts) shares the rides scan,
COUNT and projection with Peak hour counts. The four sorted station scans
start together. Each probe waits for its own build index, not a global barrier.
The first ride batches start together in this schedule, but different batch
counts and key boundaries change when results appear. Each match contributes one row
because this sample has one station for every probe key. The shared
[HashJoin model](../src/core/hashJoinPlan.ts) uses Int32 keys, projection
`[0, 1, 3]` and the 1,024-row output target. The native check compares all
24 build rows and all 486 projected matches as multisets. The
start times, durations, intermediate counts at each checkpoint and order of
completion illustrate one schedule; only the totals below were observed.

Open the rides `DataSourceExec` before playback to see why it waits.
Neither plan has probe prefetch. `HashJoinExec` [creates the probe stream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/exec.rs#L1768-L1800)
before it [requests a batch](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L682-L691).
On sorted input each request pulls from the matching range. On mixed input
the first request to `RepartitionExec` [starts consumption](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L1775-L1803)
for [all input partitions](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L578-L624).
The wait explanation clears at index readiness, before the first rides return.

Choose **Compare plans by layout → 75%**. At 61,440 rides each in the
illustrative schedule, sorted has 289 completed hourly counts and 167
buffered matches; mixed has neither. Neither join has returned rows to MAX.
Unlike the [two-aggregate lesson](FULL_PLANS.md), streaming COUNT alone
does not give early station results. Jump both to **First station results**,
then **All results**. Open **View results** in each pane to compare answers.
The table contains only rows returned by the root projection so far.

On **2 mixed-station partitions**, open **What if? → Simulate memory pressure**.
As in the [two-aggregate exercise](FULL_PLANS.md), this is off by default.
It assumes Partial COUNT cannot grow its reservation after each input batch,
not a measured limit or a change to Query Engine. Toggling it restarts only
the mixed plan. **First flush** shows four cleared tables and their partial
states. **First full batch** shows the exchange returning 1,024 rows per
output, with 416, 440, 440 and 440 still buffered. At **75%** Final COUNT
has 486 open groups but no completed hours: later batches can contribute
to every key. The join still gets the same 486 completed counts after the
exchange drains, and the result still contains 22 stations.

On mixed input, follow the animated paths above each `RepartitionExec`.
One station batch fans out to four build partitions. Both rides-side
exchanges route from four inputs to four outputs. The sorted plan needs
none of these exchanges. The [station exchanges](../src/core/fullPlans/joinExchange.ts)
use the same illustrative assignment (`station ID % 4`) on both sides.
It shows colocation, not measured hash buckets. The earlier COUNT exchange
has a different key. The [downstream model](../src/core/fullPlans/joinTail.ts)
passes each join return to the shared aggregate and projection models after
its transfer. It supports this preset's one nonempty join return per partition,
not arbitrary join output schedules.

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

## Navigation and integration

The [shared viewport](../src/ui/fullPlans/PlanViewport.tsx) shows a root-first
**Plan tree** beside the animation, or above it on narrow screens. The two
branches use the same physical inputs in the outline and animation. Both
trees can be open in Compare. **View SQL & plan** shows the exact SQL,
settings and native physical plan for that pane.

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

Use the [manifest](../src/fullPlans/full-plans.manifest.json) entry
`bike-share-hourly-peak-join` and profile `hourly-peak-join-df56-v1`.
The dev-only `join-preview` alias is not a lesson ID. The host independently
checks the [native evidence](../src/fullPlans/evidence/hourly-peak-join/)
before enabling navigation. No host routing or runtime SQL dependency is
included here.
