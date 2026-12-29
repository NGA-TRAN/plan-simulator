# Plan Simulator

Explore how Apache DataFusion physical operators work, one batch at a time.
Choose a lesson, change its inputs, then step through the operator to see
which rows move, wait or leave the pipeline.

The [12 Basic Operators](docs/operators/README.md) cover Scan, Filter,
Projection, Repartition, Buffer, Aggregate, HashJoin, Sort, SortPreservingMerge,
CoalescePartitions, LocalLimit and GlobalLimit.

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
Rebuild the WebAssembly module after changes to the recorder.

## Contributing

Start with the [operator template](docs/operators/TEMPLATE.md), [presentation
rules](docs/PRESENTATION.md) and [testing guide](docs/TESTING.md). Open a
focused pull request for each new lesson. `npm run ci:local` runs the checks
with Docker.

The standalone app starts in `src/ui/app/`. The [embedded entry point](src/embed/localLessons.tsx)
exports `LESSONS` and `OperatorLesson` for React hosts.
The separate [Full Plans v1 contract](docs/FULL_PLANS.md) is available for
review; the full-plan simulator is not yet part of the app.

Original contributors: Nga Tran and Ben Bellick. This is an independent
educational project, not an Apache Software Foundation project.

## License

Unless otherwise noted, Plan Simulator's original code, documentation,
tests, teaching data and images are licensed under the
[Apache License, Version 2.0](LICENSE). Third-party materials retain their
own terms. See [NOTICE](NOTICE) and the [WASM notices](tools/wasm-notices/README.md).
