# Full Plans v1 — contract and evidence

This lesson uses [Query Engine 0.1.0-alpha.4](https://www.npmjs.com/package/plan-query-engine/v/0.1.0-alpha.4).
Both alpha.3 and alpha.4 identify Bike share as v1, but their rows, cuts,
plans and results differ. The host must check the package pin and independently
verify both browser plans before enabling navigation.

The [standalone manifest](../src/fullPlans/full-plans.manifest.json) and
[TypeScript declarations](../src/fullPlans/contract.ts) describe the first
lesson. Discovery needs only the JSON, not React, the Basic Operators bundle
or a SQL runtime. The interactive workspace and embedding entry follow separately.

## Host integration contract

Check `schemaVersion` before reading lesson metadata and `embeddingApiVersion`
before loading the component. These are independent of `sampleVersion`, the
dataset version, the settings profile ID and the Query Engine package pin.
Identify layouts by `id`, not by display label or array position.
This lesson uses `hourly-peak-df56-v2` for both layouts. The previous
`hourly-peak-df56-v1` meant no optimizer overrides. A host must explicitly
recognize the new profile and apply its override, even though the physical
plan digests at target 4 are unchanged. The embedding API and schema stay at v1.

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

DataFusion defaults to a threshold of 4. The [distribution rule](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-optimizer/src/ensure_requirements/enforce_distribution.rs#L1675-L1687)
compares the current partition count to the threshold, not the requested
target. Zero removes that minimum; it does not establish [key locality](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr/src/partitioning.rs#L838-L861)
or disable repartitioning. The override has no effect on the mixed plan:
its input is not partitioned by station, so both hash exchanges remain.
In these four ranges, partitioning by `station_id`
already keeps each `(station_id, start_hour)` group together, and four meets
the default. Changing the target requires checking a new physical plan.

See the [optimizer catalog defaults](../src/fullPlans/evidence/hourly-peak/optimizer-defaults.json).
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

## Reproduce

With the repository's Node 24 and npm dependencies:

```sh
node --test tests/core/fullPlansContract.test.ts
npx playwright install chromium
node tools/reference/fullPlans.mjs
```

The [independent reference check](../tools/reference/fullPlans.mjs) requires
`tar` and fetches the pinned alpha.4 archive from npm. For offline checks,
set `QUERY_ENGINE_TGZ` to a copy of the published tarball. In either case it
verifies the archive digest before running the worker in Chromium.
`--print` displays the source preset,
plans, checksums and results for review instead of comparing them. Neither
mode writes evidence. Investigate any mismatch before changing a pin or fixture.
