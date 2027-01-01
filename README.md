# Plan Simulator

Explore how Apache DataFusion physical operators work, one batch at a time.
Choose a lesson, change its inputs, then step through the operator to see
which rows move, wait or leave the pipeline.

The [13 Basic Operators](docs/operators/README.md) cover Scan, Filter,
Projection, Repartition, Buffer, Aggregate, HashJoin, SortMergeJoin, Sort,
SortPreservingMerge, CoalescePartitions, LocalLimit and GlobalLimit.

The lessons use synthetic inputs. Some run DataFusion 56 in WebAssembly;
others use deterministic models. A teaching step is not a measured duration.
Each lesson's contract describes what was recorded, modeled or left out.

## Run locally

Use Node 24 (pinned in `.nvmrc`), npm, rustup, a WebAssembly-capable clang
and `llvm-ar`. The Rust toolchain and target are pinned in `datafusion-wasm/`.
See the [build notes](datafusion-wasm/README.md#build) for LLVM setup.

```sh
npm ci
(cd datafusion-wasm && cargo install --locked --version 0.2.100 --bin wasm-bindgen --root target/wasm-tools wasm-bindgen-cli)
npm run build:datafusion
npm run dev
```

Open the URL printed by Vite. Try `/?lesson=hash-join-exec`: compare
**Inner** and **Left semi** with duplicate keys, then inspect the output rows.
All three join tabs show each partition’s output buffer. On CollectLeft,
step to 9u with the default target of 4: each probe has two buffered rows.
At 11u P0 returns four rows while P1 still holds three. Try a target of 2.
Rebuild the WebAssembly module after changes to the recorder.

In all 12 Basic Operators, **Jump to milestone** pauses at an event in the
current run. Try **Producer waits** in Buffer, or compare **First match**
with **First output** in HashJoin. **Previous event** and **Next event**
move one timestamp at a time, including all partitions that change together.

### Review the station examples

These are independent, synthetic DataFusion 56 models. Use **Next event**
or drag the playhead. Click a batch to inspect rows and source IDs.

- `/?lesson=hash-join-exec&example=stations` — **Hash join → Partitioned → Input data → Stations and rides**.
  This Partitioned join matches each ride’s station ID to a station name.
  At 3u P0 has two matches buffered. At 5u it returns four rows while P1
  is still building. Toggle projection to compare the output columns.
- `/?lesson=aggregate-exec` — **Aggregate → Single or SinglePartitioned → Group by → stationID, time**.
  Choose **Compare Inputs** to see four ways to order the same rides.
  **Sorted Input** and **Fully Clustered Input** keep equal `(stationID, time)`
  pairs together. In **Partially Clustered Input**, station 1
  has three hours open at 4u. At 6u station 2 closes them together. Set the
  output target to 2 to see the same counts leave in two batches. Choose
  **Letter key** for the single-column examples with SUM, AVG, COUNT and MAX.

## Query Plans preview

Open `/?lesson=bike-share-hourly-peak` on the dev server. Play the sorted
ranges and double-click the `AggregateExec` above `DataSourceExec`. Watch
the first 1,024 rides enter P0. Choose **Follow a station → 00:00 ready** to
see how 342 more rides and a new hour close Station 1’s count at 1,366. Try the
same shortcut with **2 mixed-station partitions** to see four partial counts
combine into 1,366. Switch back to restore your previous step. Choose
**Compare plans by layout → Jump to milestone → First station results**
to see how much input each plan has read
when it returns its first station. The steps are illustrative, not timings.
The lesson uses the 81,920-ride Bike share sample from
[Query Engine 0.1.0-alpha.4](https://www.npmjs.com/package/plan-query-engine/v/0.1.0-alpha.4).
See [Full Plans](docs/FULL_PLANS.md) for the evidence and teaching assumptions.

Choose **Peak hour counts · aggregate → join → aggregate** from Query Plans
or open `/?lesson=bike-share-hourly-peak-join`. In **Compare plans by layout**,
select **75%**, then **First batch to MAX**. The sorted plan streams completed
counts into `HashJoinExec`, but a match is not yet a returned batch. See
[the join walkthrough](docs/PEAK_HOUR_JOIN.md) for both physical plans.

## Contributing

Start with the [operator template](docs/operators/TEMPLATE.md), [presentation
rules](docs/PRESENTATION.md) and [testing guide](docs/TESTING.md). Open a
focused pull request for each new lesson. `npm run ci:local` runs the checks
with Docker.

The standalone app starts in `src/ui/app/`. The [embedded entry point](src/embed/localLessons.tsx)
exports `LESSONS` and `OperatorLesson` for React hosts. Set
`showEventNavigation={false}` on `OperatorLesson` to hide Previous, Next and
Jump in the toolbar and inspector. Playback, seeking and inspection still work.

Full Plans has a [separate React entry](src/embed/fullPlans.tsx) exporting
`FullPlanLesson`. See the [local review build](docs/FULL_PLANS.md#local-review-build)
for the standalone manifest, native evidence and checksummed assets.

Original contributors: Nga Tran and Ben Bellick. This is an independent
educational project, not an Apache Software Foundation project.

## License

Unless otherwise noted, Plan Simulator's original code, documentation,
tests, teaching data and images are licensed under the
[Apache License, Version 2.0](LICENSE). Third-party materials retain their
own terms. See [NOTICE](NOTICE) and the [WASM notices](tools/wasm-notices/README.md).
