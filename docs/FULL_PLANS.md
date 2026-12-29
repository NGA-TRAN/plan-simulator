# Full Plans v1 — contract and Peak hour model

The [standalone manifest](../src/fullPlans/full-plans.manifest.json) and
[TypeScript declarations](../src/fullPlans/contract.ts) describe the first
lesson. There is no Full Plans React implementation or release yet. Discovery
needs only the JSON, not React, the Basic Operators bundle or a SQL runtime.

## Host integration

Check `schemaVersion` before reading lesson metadata and `embeddingApiVersion`
before loading the component. These are independent of `sampleVersion`, the
dataset version, the settings profile ID and the Query Engine package pin.
Identify layouts by `id`, not by display label or array position.

- Mount in Single plan with the requested layout, defaulting to `ranges`.
  The host controls the primary `layout` and accepts changes through
  `onLayoutChange`. Simulator owns Compare layouts, focus and navigation.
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

## Evidence: Bike share v1, Peak hour counts · two aggregates

Source: [plan-query-engine Alpha 3](https://github.com/NGA-TRAN/plan-query-engine/releases/tag/v0.1.0-alpha.3),
[catalog and synthetic data](https://github.com/NGA-TRAN/plan-query-engine/blob/37650590665c25a2104fa37a97c672d0f81c56f6/src/datasets/bikeShare.ts),
[range provider](https://github.com/NGA-TRAN/plan-query-engine/blob/37650590665c25a2104fa37a97c672d0f81c56f6/datafusion-wasm/src/bike_range.rs).
The query returns each station's largest hourly **count**, not the winning hour.

The browser worker ran the `listDatasets()` preset twice using API v1 `run`,
DataFusion 56.0.0, target 4, batch size 1024, preview 50 and no optimizer
overrides. Only `settings.rangeLayout` differs. `previewRows` is a request
field, not an optimizer setting.

- [Mixed](../src/fullPlans/evidence/hourly-peak/original.txt): two supplied
  partitions of eight batches become four scan partitions of four batches.
  The [memory source](https://github.com/apache/datafusion/blob/56.0.0/datafusion/datasource/src/memory.rs#L633-L685)
  can regroup whole batches during planning. This is not a third exchange.
  The two hashes bring counts together by station and hour, then maxima by station.
- [Ranges](../src/fullPlans/evidence/hourly-peak/ranges.txt): cuts 7, 13 and 19
  assign equal keys to the right. Station ownership keeps groups local;
  station/hour ordering permits early group completion. Both aggregates use
  `SinglePartitioned` with full clustering. Input batches have at most 256 rows.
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
  summarizes just the public generator's two grouping keys. `scan[p]` contains
  stable batch IDs, supplied partition IDs, ride counts and per-pair contributions.
  For the mixed input, assignment follows DF56's stable packing of these equal
  batches, not a deduction from `partition_sizes` alone. The range provider's
  order makes the contributions contiguous runs. They can cross batch boundaries.
- **Declared:** the two plans determine scan sizes, keys and aggregate modes.
  The first projection drops the hour and names the count `trips`. It cannot
  colocate hours separated by the first hash. The root projection names the
  maximum `busiest_hour_trips`; there is no winning-hour column.
- **Modeled:** `lane-rounds-v1` advances each live scan by one batch or its own
  end marker per round. A step may contain several node events. Ties follow
  upstream-to-downstream then lane order for inspection only. Non-scan batches
  group each update's returned values for teaching, not native batch packing.
  A lane can flush values and finish in the same round.
- **Unknown:** actual bucket IDs, poll order, worker placement, buffering and
  timing. No spill, partial-skip, backpressure, null keys or cancellation are
  modeled. Other plans and modes are outside this lesson.

In the mixed plan, each lane accumulates partial counts until EOF. We separate
the two exchanges and reductions into teaching stops, not required global
barriers. Illustrative buckets use `(station + hour) % 4`, then `station % 4`.
The four counts for station 1 at midnight add to `70 + 68 + 68 + 68 = 274`
**before** MAX. The 1,944 partial counts and 88 partial maxima are model
quantities, not measured operator metrics.

In ranges, the [clustered aggregate](https://github.com/apache/datafusion/blob/56.0.0/datafusion/physical-plan/src/aggregates/clustered_single_stream.rs)
can finish a group at a key boundary or EOF. P0's first 256 rides do not
close midnight. Another 18 rides and the next hour establish 274 at step 2.
MAX needs a new station **in returned counts** or EOF. Stations 7, 13 and 19
are ready at step 3; station 1 becomes ready at step 17 while P0 still reads.

`peakSnapshot(run, step)` projects only the consumed prefix for every node.
`inspectStation(run, station, step)` uses the same prefix; omit `step` only for
the separate completed-result view. A null count means no returned group,
not zero. Compare `milestones.firstHour`, `firstStation`, `stationReady` and
`complete` across runs, not durations or equal step numbers.

## Reproduce

With the repository's Node 24 and npm dependencies:

```sh
node --test tests/core/fullPlansContract.test.ts tests/core/hourlyPeak.test.ts
npx playwright install chromium
node tools/reference/fullPlans.mjs
```

The first check is offline. The [independent reference check](../tools/reference/fullPlans.mjs)
requires npm network access and `tar`. It verifies the pinned archive before
running the published worker in Chromium. Separate diagnostic queries check
all mixed-input batch contributions (using the catalog's sequential ride IDs)
and sorted-input station/hour groups, independently of the two preset runs.
`--print` displays the source preset,
plans, checksums and results for review instead of comparing them. Neither
mode writes evidence. Investigate any mismatch before changing a pin or fixture.
