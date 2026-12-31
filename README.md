# Plan Simulator

Interactive lessons that simulate Apache DataFusion physical operators, one batch at a time.

The [12 Basic Operators](docs/operators/README.md) cover Scan, Filter, Projection, Repartition, Buffer, Aggregate, HashJoin, Sort, SortPreservingMerge, CoalescePartitions, LocalLimit, and GlobalLimit. Two [Full Plans](docs/FULL_PLANS.md) lessons compose them on the 81,920-ride Bike share dataset from [Query Engine 0.1.0-alpha.4](https://www.npmjs.com/package/plan-query-engine/v/0.1.0-alpha.4).

Lessons use synthetic inputs. Some run DataFusion 56 in WebAssembly, and others use deterministic models. Teaching steps are illustrative, not measured timings. Each contract notes what is recorded, modeled, or omitted.

## Run locally

Requires Node 24 (`.nvmrc`), npm, rustup, a WebAssembly-capable clang, and `llvm-ar`. See the [build notes](datafusion-wasm/README.md#build) for LLVM setup.

```sh
npm ci
(cd datafusion-wasm && cargo install --locked --version 0.2.100 --bin wasm-bindgen --root target/wasm-tools wasm-bindgen-cli)
npm run build:datafusion
npm run dev
```

Rebuild the WebAssembly module (`npm run build:datafusion`) after changes to `datafusion-wasm/`.

Useful entry URLs on the dev server:

- `/?lesson=hash-join-exec` and `/?lesson=hash-join-exec&example=stations` (HashJoin, including the Stations and rides fixture)
- `/?lesson=aggregate-exec` (Aggregate, including Compare Inputs and Letter key)
- `/?lesson=bike-share-hourly-peak` (Full Plans: two-aggregate peak hour; see [Full Plans](docs/FULL_PLANS.md))
- `/?lesson=bike-share-hourly-peak-join` (Full Plans: aggregate → join → aggregate; see [the join walkthrough](docs/PEAK_HOUR_JOIN.md))

## Contributing

See the [operator template](docs/operators/TEMPLATE.md), [presentation rules](docs/PRESENTATION.md), and [testing guide](docs/TESTING.md). Run `npm run ci:local` to execute the checks with Docker.

Entry points:

- Standalone app: `src/ui/app/`
- Embedded Basic Operators: [src/embed/localLessons.tsx](src/embed/localLessons.tsx) (`LESSONS`, `OperatorLesson`)
- Embedded Full Plans: [src/embed/fullPlans.tsx](src/embed/fullPlans.tsx) (`FullPlanLesson`; see [local review build](docs/FULL_PLANS.md#local-review-build))

Original contributors: Nga Tran and Ben Bellick. This is an independent educational project, not an Apache Software Foundation project.

## License

Unless otherwise noted, Plan Simulator's original code, documentation, tests, teaching data, and images are licensed under the [Apache License, Version 2.0](LICENSE). Third-party materials retain their own terms. See [NOTICE](NOTICE) and the [WASM notices](tools/wasm-notices/README.md).
