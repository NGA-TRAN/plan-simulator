# Full Plans v1 — contract and Peak hour model

Both lessons use [Query Engine 0.1.0-alpha.4](https://www.npmjs.com/package/plan-query-engine/v/0.1.0-alpha.4).
Both alpha.3 and alpha.4 identify Bike share as v1, but their rows, cuts,
plans and results differ. The host must check the package pin and independently
verify both browser plans before enabling navigation.

The [standalone manifest](../src/fullPlans/full-plans.manifest.json) and
[TypeScript declarations](../src/fullPlans/contract.ts) describe the two
lessons. The standalone preview and [React entry](../src/embed/fullPlans.tsx)
share the same players. Discovery needs only the JSON, not React, the Basic
Operators bundle or a SQL runtime. For the second lesson, see the
[join walkthrough](PEAK_HOUR_JOIN.md). The single-plan walkthrough below
uses the original two-aggregate lesson.

## Try the single-plan preview

Run `npm run dev` and append `?lesson=bike-share-hourly-peak` to the server URL.
In **Single plan**, read the summary above playback from left to right. Each
item corresponds to one physical operator in the selected layout. **View SQL
& plan** shows the SQL, settings and full native plan, with the root first.

The **Checkpoint** slider marks moments you can inspect. Simultaneous events
share a checkpoint. Hover, focus or tap **?** beside the counter for help.

Read the animated diagram from the bottom. Both layouts start with in-memory RecordBatches, not
files. Below `DataSourceExec`, pending batches approach their scan partition
in read order. Each color band identifies the original input partition. Above the
top `ProjectionExec`, output streams show the returned result batches. Each
operator shows cumulative rows returned per partition. `#` numbers batches in
that operator's output stream. A projection can return an earlier batch while
the aggregate below it emits a later one. An open count such as `S1 00:00`
refers to station 1 at midnight, not the total for the partition.

**Data layout** changes how the same 81,920 rides arrive. Mixed has 80 batches
of 1,024 rows, 20 per scan partition. Sorted has 82 batches, distributed as
23, 18, 21 and 20. The last batches hold 877, 148, **2** and 1,021 rows.
Inspect `DataSourceExec` and watch B62 in P2: it adds only two rides, bringing
that partition to 20,482. The totals for P0, P1 and P3 are 23,405, 17,556
and 20,477 respectively. No batch crosses a range boundary.

On **2 mixed-station partitions**, choose **How did two input partitions
become four?** to trace a scan partition back to its original batches. For
example, input P1 supplies B41–B60 to scan P2 and B61–B80 to scan P3.
This is a planning assignment, not either of the two runtime hash exchanges.
Opening the explanation pauses playback; selecting a partition never seeks it.

**What if? → Simulate memory pressure** is off by default. DataFusion can
[emit partial states when a memory reservation fails](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L292-L343).
The exercise assumes this after every Partial COUNT input batch. It is not
a Query Engine setting or evidence of a spill. Changing it pauses and
resets just the mixed simulation. The
sorted layout keeps its own playhead and has no unordered Partial COUNT.
With the exercise on, choose **First flush** and step back once to inspect
the populated hash table. Choose **First full batch** to see the first
exchange release 1,024 rows per output while retaining the remainder.

The [playback timeline](../src/core/fullPlans/peakPlayback.ts) schedules each
input from its producer's return, then gives the operator time to work before
committing the next update. These intervals are teaching assumptions, not
native polling or elapsed time. Transfers overlap and cross checkpoint boundaries
without stopping. A batch leaves both views of its stream on arrival. After
the last batch leaves, the totals remain but the stream is empty.

In experimental playback v3, a full scan batch takes one display unit.
Each partition leaves room for the previous COUNT update (0.875 units)
and scales the remaining 0.125 by actual rows / 1,024. EOF is a separate
stop in the input schedule. Focus and overview use the same return times.
Short batches therefore change the ordering of some checkpoints. The row
totals, COUNT contributions and inspection data are exact; the display
intervals are not a DataFusion cost model.

**Follow flow** starts on for the taller mixed plan and off for sorted ranges.
It tracks the furthest operator reached even if earlier operators are still
working. Pan, scroll or select an operator to take control of the viewport.
Re-enable **Follow flow** to catch up without seeking the simulation.

**Plan tree** shows a root-first outline, in the same order as the
physical plan in **View SQL & plan**. The animation still flows upward. Each
entry shows the physical name, what distinguishes it from similar operators
and its state on this playhead: Waiting, Active (started but not fully
drained) or Done. Active does not mean a worker is currently using the CPU.
Click to locate an operator without seeking or pausing. The outline sits
beside the animation on wide screens and above it in narrow panes. In both
lessons, trees default to open when the lesson is at least 980 CSS pixels
wide and collapsed otherwise. Compare uses the whole lesson width, not each
pane's width. Once toggled, each lesson and layout remembers its own choice
across resizes, layout changes, lesson switches and tool navigation while
the embed stays mounted.

Double-click an operator, tap it, press Enter or Space, or select it and
choose **Inspect operator**. Use **Jump to operator** in details to switch
directly to another stage. Entering focus, switching operators and returning
via **Back to plan** or Escape keep the same playhead running or paused.
When opened from the outline, Back restores keyboard focus to the selected
entry. Escape from an entry closes the outline.
Opening a batch or the SQL dialog pauses playback for reading.

- `DataSourceExec` uses the Basic Operators memory scan with the plan's own
  assignments and timestamps. In the mixed layout, expand the planning
  explanation to trace the same 80 batches from two input partitions to four
  scan partitions.
- `ProjectionExec` animates the first three rows using the Basic Operators
  column view. Select a batch for all values.
- `AggregateExec` uses the Basic Operators group table, lookup paths, chips,
  completion receipts and equations to explain COUNT or MAX per partition.
  Select an open group to inspect the full table when only a sample of
  up to five groups is visible. A scan chip represents a
  station/hour contribution within the batch, not a single ride. Final
  chips represent typed partial states. The [parity tests](../tests/core/peakAggregate.test.ts)
  feed the same inputs and clock to Basic Operators' `prepareAggregate`,
  checking open groups, returned values and completion across both layouts
  and the pressure exercise without building a second trace in the browser.
- In the overview, `RepartitionExec` routes fragments above the exchange,
  where they meet by destination before flowing up to `FinalPartitioned`.
  Muted paths show connections, not moving data. Focus animates one example
  key per modeled route with the Basic Operators routing and output assembly
  views. Each output shows its own buffered rows against the plan's 1,024-row
  target. `1@00` means station 1 at midnight.
  Neither aggregate nor exchange runs a second standalone example.

Choose **Follow a station** for the optional chart and milestone shortcuts.
Select **00:00 ready** to inspect station 1's finished midnight count in
either layout; the shortcut follows the selected hour and station.
The bars show completed hours only; the scale follows the largest count seen
so far. Use Left/Right on a bar to inspect adjacent hours.

Switching layouts pauses playback and restores that layout's checkpoint, operator
focus, zoom and scroll position. The station and hour are shared.

## Compare plans by layout

Choose **Compare plans by layout** to put mixed partitions on the left and sorted
ranges on the right. The summaries show the same operator sequences as Single
plan. At laptop widths the first line covers COUNT and the second covers MAX.
The plans stack in a narrow host. Select the sorted
COUNT to highlight the corresponding Partial COUNT, exchange and Final COUNT
in the mixed plan. Each view has independent playback, operator focus and zoom.
**Expand** chooses that layout for Single plan; **Single plan** returns to the
primary layout. Neither restarts playback.

**Play both** starts unfinished plans together, each at its own speed and
position. **Pause both** stops any running plan. Neither finishing one nor
pausing it individually stops the other. When both finish, **Replay both**
starts over. **Reset both** rewinds and pauses both.

Both lessons have one **Jump to milestone** menu. It moves the visible plan
in Single mode and both plans in Compare, retaining individual playback
controls. Compare the same logical milestone, not the same checkpoint number.
At **First hourly counts**, the mixed plan has read all 81,920 rides
and completed all 486 hourly counts; the sorted plan has read 12,288 rides
and closed 22 groups. At **First station results**, the sorted plan returns stations
3, 9 and 16 after reading 49,152 rides (60%); the mixed plan returns all
22 stations after reading 100%. These are modeled prefixes, not recorded
measurements. Turn on **Follow a station** to change the shared station and hour.
The shared station shortcut appears only for stations with a result. The
shortcuts inside each tracker move just that plan.

For an **equal-input comparison**, leave memory pressure off and choose
[**Input rows read → 75%**](INPUT_PROGRESS.md). This stops mixed at checkpoint 27
and sorted at checkpoint 45. Both have read 61,440 rides, though not necessarily
the same station-hour keys. Sorted has returned 289 complete hourly counts and
three station results. Mixed has 486 open groups per scan partition (1,944
Partial COUNT states) and no completed counts. Sorted retains just four
open COUNT groups, one per partition. With pressure on at the same checkpoint,
mixed has zero open Partial groups but 486 Final groups. These are counts
of retained groups, not measured memory or a count of all buffered rows.

At **100%**, sorted has returned 461 hourly counts and 12 station results;
mixed still has no completed counts. **All results** drains the pipelines:
both return 486 hourly counts and the same 22 station results.
Sorted ranges stream counts as keys change, so there are more intermediate
results to inspect. At 1×, the sorted animation reaches checkpoint 132 in
about 35 seconds; mixed reaches checkpoint 59 in about 42 seconds.
Neither count nor duration measures query performance.

## Host integration contract

Check `schemaVersion` before reading lesson metadata and `embeddingApiVersion`
before loading the component. These are independent of `sampleVersion`, the
dataset version, the settings profile ID and the Query Engine package pin.
Identify layouts by `id`, not by display label or array position.
This lesson uses `hourly-peak-df56-v2` for both layouts. The previous
`hourly-peak-df56-v1` meant no optimizer overrides. A host must explicitly
recognize the new profile and apply its override, even though the physical
plan digests at target 4 are unchanged. The embedding API and schema stay at v1.

- Populate the lesson picker from `lessons`. Keep one `FullPlanLesson` mounted
  and change its `id`; retain the controlled primary `layout` per lesson.
  The player pauses each inactive lesson and keeps its independent views.
  `bike-share-hourly-peak-join` uses `hourly-peak-join-df56-v1`, **not**
  the two-aggregate profile. Its layout includes separate `stations` metadata.
  Verify each preset and layout against its own evidence before enabling it.
- Mount in Single plan with the requested layout, defaulting to `ranges`.
  The host controls the primary `layout` and accepts changes through
  `onLayoutChange`. Simulator owns comparison mode, focus and navigation.
  Provide touch and keyboard equivalents for double-click focus.
- For each explicit **Simulate this query**, pass a fresh `navigationRequestId`
  together with the layout. Consume it once when active, even for the current
  layout, and open Single plan. Do not use the ID or layout as a React key.
- For ordinary navigation, including switching tools or lessons between
  Basic Operators and Full Plans, keep the component mounted and the request ID
  unchanged. `active=false` pauses playback. On return restore the current view,
  including comparison and each layout's position, pan, zoom and focused operator.
  Switching layouts also pauses. Never auto-resume. Refresh persistence is out of scope.
- **Open in Query Engine** sends only `QuerySampleReference`, including the
  explicitly selected layout, even when it is not the primary layout. Hide the
  action without a callback. The host verifies compatibility against its trusted
  catalog and release, owns routing and opens a separate non-running draft.
  It must not silently substitute layouts or overwrite the user's existing work.

### Local review build

From a clean commit with Node 24.21.0 and `npm ci`, run
`npm run build:full-plans`. No WASM build is needed. In the printed
`.local/full-plans/<revision>/review-*/bundle/` directory, run
`shasum -a 256 -c SHA256SUMS`. The checksums cover the following review files:

- `full-plans.manifest.json` and the relative `evidence/hourly-peak/`
  and `evidence/hourly-peak-join/` files.
- `full-plans.js`, a single ES module exporting `FullPlanLesson`, and
  `full-plans.d.ts` with the component and contract types. The host supplies
  compatible `react`, `react-dom` and `react/jsx-runtime` (tested with React
  18.3.1). Styles are included in the module and scoped to a shadow root.
- `REVISION`, `LICENSE` and `NOTICE`. The Basic Operators and Query Engine
  WASM runtimes are not part of this bundle.

The [test host](../tests/browser/fixtures/full-plans.tsx) demonstrates lazy
loading and controlled props. Run `npm run test:e2e -- fullPlans joinPreview lessonDiscovery` to exercise
the shared lesson and host lifecycle. The fixture only displays the callback
payload; cross-application navigation and compatibility checks belong to
Plan Visualizer. Do not import the standalone app or use the fixture as a router.

## Evidence: Bike share v1, Peak hour counts · two aggregates

Source: the [published alpha.4 archive](https://github.com/NGA-TRAN/plan-query-engine/releases/tag/v0.1.0-alpha.4),
pinned by SHA-256 and release commit in the manifest. See the
[generator](https://github.com/NGA-TRAN/plan-query-engine/blob/ca0199aabd916732e2d9e8613491d974c640ad2e/src/datasets/bikeShare.ts)
and [range provider](https://github.com/NGA-TRAN/plan-query-engine/blob/ca0199aabd916732e2d9e8613491d974c640ad2e/datafusion-wasm/src/bike_range.rs).
The query returns each station's largest hourly **count**, not the winning hour.

The browser worker ran the `listDatasets()` preset twice using API v1 `run`,
DataFusion 56.0.0, target 4, batch size 1024, preview 50 and one shared override:
`optimizer: { subset_repartition_threshold: 0 }`.
Only `settings.rangeLayout` differs. `previewRows` is a request
field, not an optimizer setting.

**View SQL & plan → Settings** distinguishes the override from DataFusion's
default of 4. The [distribution rule](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/ensure_requirements/enforce_distribution.rs#L1675-L1687)
compares the current partition count to the threshold, not the requested
target. Zero removes that minimum; it does not establish [key locality](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr/src/partitioning.rs#L838-L861)
or disable repartitioning. The override has no effect on the mixed plan:
its input is not partitioned by station, so both hash exchanges remain.
In these four ranges, partitioning by `station_id`
already keeps each `(station_id, start_hour)` group together, and four meets
the default. Changing the target requires checking a new physical plan.

**Other optimizer defaults** lists the remaining [catalog values](../src/fullPlans/evidence/hourly-peak/optimizer-defaults.json).
The [reference check](../tools/reference/fullPlans.mjs) compares `listOptimizerSettings()`
to `SHOW datafusion.optimizer.<name>` without overrides, then verifies the
effective threshold with each layout's lesson settings. It also checks that
each layout produces the same physical plan at the default threshold and at
zero for this preset. These diagnostics are separate from the lesson query.

- [Mixed](../src/fullPlans/evidence/hourly-peak/original.txt): two supplied
  partitions of 40 batches become four scan partitions of 20 batches.
  The [memory source](https://github.com/apache/datafusion/blob/56.0.0/datafusion/datasource/src/memory.rs#L633-L685)
  can regroup whole batches during planning. This is not a third exchange.
  The two hashes bring counts together by station and hour, then maxima by station.
- [Ranges](../src/fullPlans/evidence/hourly-peak/ranges.txt): cuts 3, 9 and 16
  assign equal keys to the right. Station ownership keeps groups local;
  station/hour ordering permits early group completion. Both aggregates use
  `SinglePartitioned` with full clustering. Input batches have at most 1,024 rows.
- Both runs produced the [same full result](../src/fullPlans/evidence/hourly-peak/result.json).
  Rows are sorted by station for comparison only. Neither plans nor results
  establish event order, timing or physical worker placement.

Resolve evidence paths relative to the manifest. SHA-256 covers each file's
exact bytes. For comparison, encode `physicalPlan.trimEnd() + "\n"` as UTF-8,
preserving indentation and internal whitespace. Hash the decoded preset SQL
as-is (200 UTF-8 bytes, no trailing newline). The manifest's package digest
covers the npm tarball, not an individual WASM asset.

## How could these plans execute?

The [deterministic core](../src/core/fullPlans/hourlyPeak.ts) accepts
`simulateHourlyPeak("original")` or `simulateHourlyPeak("ranges")`. Each selects
a fixed, typed scan-to-root pipeline checked against its native plan. Node IDs
identify physical operators; `stage` links corresponding work across layouts.
No optimizer, text interpreter, SQL runtime or recorded trace is involved.

- **Supplied and derived:** the [input adapter](../src/core/fullPlans/hourlyPeakInput.ts)
  summarizes just the synthetic generator's two grouping keys. `scan[p]` contains
  stable batch IDs, supplied partition IDs, ride counts and per-pair contributions.
  For the mixed input, assignment follows DF56's stable packing of these equal
  batches, not a deduction from `partition_sizes` alone. The range provider's
  order makes the contributions contiguous runs. They can cross batch boundaries.
- **Declared:** the two plans determine scan sizes, keys and aggregate modes.
  The first projection drops the hour and names the count `trips`. It cannot
  colocate hours separated by the first hash. The root projection names the
  maximum `busiest_hour_trips`; there is no winning-hour column.
- **Modeled:** each round advances each active scan partition by one batch or its own
  end marker per round. A checkpoint may contain several node events. Ties follow
  upstream-to-downstream then partition order for inspection only. Non-scan batches
  group each update's returned values for teaching, not native batch packing.
  A partition can flush values and finish in the same round.
- **Unknown:** actual bucket IDs, poll order, worker placement, buffering and
  timing. No spill, partial-skip, backpressure, null keys or cancellation are
  modeled. Other plans and modes are outside this lesson.

By default in the mixed plan, each partition accumulates partial counts until EOF. We separate
the two exchanges and reductions into teaching stops, not required global
barriers. Illustrative buckets use `(station + hour) % 4`, then `station % 4`.
The four counts for station 1 at midnight add to `342 + 342 + 340 + 342 = 1,366`
**before** MAX. The 1,944 partial counts and 88 partial maxima are model
quantities, not measured operator metrics.

### Mixed layout: optional memory pressure

`simulateHourlyPeak("original", { pressure: true })` changes the teaching
scenario, not the supplied SQL, plan, sample, batch size or optimizer settings.
DataFusion 56's [unordered partial hash stream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/hash_stream.rs#L292-L343)
can emit accumulated states when its memory reservation fails to grow.
The exercise assumes this happens after every input batch **only for Partial
COUNT**. No native memory limit or failure was observed or inferred. Each
partition builds 486 groups, emits them, clears the table and repeats. Across
four partitions and 20 batches each, that makes 38,880 partial counts.
The separate build and flush checkpoints illustrate work within a model round.

Both mixed exchanges use the [Basic Operators assembler](../src/core/repartition.ts)
with the sample's target of 1,024. DataFusion 56 [shares a coalescer per
destination](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L254-L307)
for these bounded, non-order-preserving inputs. All fragments here are below
the [large-batch bypass threshold](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs#L49-L52).
In the illustrative first exchange, output P0 buffers 480, then 960 rows.
After the third round it returns 1,024 and retains 416. After 20 rounds,
each destination has returned nine full batches; the last sender closing
releases 384 rows for P0 and 544 for each other destination. Final COUNT merges
repeated keys before MAX sees any completed counts. Both scenarios produce
the same 486 hourly counts and 22 station results. Only the results and
input contributions are checked against native evidence, not this sequence.

### Sorted ranges

In ranges, the [clustered aggregate](https://github.com/apache/datafusion/blob/56.0.0/datafusion/physical-plan/src/aggregates/clustered_single_stream.rs)
can finish a group at a key boundary or EOF. P0's first 1,024 rides do not
close midnight. Another 342 rides and the next hour establish 1,366 in model round 2.
MAX needs a new station **in returned counts** or EOF. Stations 3, 9 and 16
are ready in model round 3. Station 1 occupies exactly 20 full batches.
The next station's counts allow MAX to close station 1 in logical round 21.
By the time its result reaches the root in playback, all scan batches have
been read. Logical rounds are not slider positions. The slider steps through
work and returns in playback order, with a final stop after the output drains.

`peakSnapshot(run, step)` projects only the consumed prefix for every node.
`inspectStation(run, station, step)` uses the same prefix; omit `step` only for
the separate completed-result view. A null count means no returned group,
not zero. Compare `milestones.firstHour`, `firstStation`, `stationReady` and
`complete` across runs, not durations or equal checkpoint numbers.

The [aggregate](../tests/core/peakAggregate.test.ts) and
[projection and exchange](../tests/core/peakStreams.test.ts) tests give Basic
Operators the same batches and teaching schedule. They check returned values
and batch boundaries without adding another execution trace to the browser.

## Reproduce

With the repository's Node 24 and npm dependencies:

```sh
node --test tests/core/fullPlansContract.test.ts tests/core/hourlyPeak.test.ts tests/core/peak*.test.ts
npx playwright install chromium
node tools/reference/fullPlans.mjs
```

The [independent reference check](../tools/reference/fullPlans.mjs) requires
`tar` and fetches the pinned alpha.4 archive from npm. For offline checks,
set `QUERY_ENGINE_TGZ` to a copy of the published tarball. In either case it
verifies the archive digest before running the worker in Chromium. Separate
diagnostic queries check all 38,880 mixed-input batch contributions (using
sequential ride IDs in disjoint windows to stay below the preview limit)
and sorted-input station/hour groups, independently of the two preset runs.
`--print` displays the source preset,
plans, checksums and results for review instead of comparing them. Neither
mode writes evidence. Investigate any mismatch before changing a pin or fixture.
