# DataFusion in the browser

This crate builds [DataFusion 56.0.0](https://github.com/apache/datafusion/tree/56.0.0)
to WebAssembly. The synchronous binding uses a fresh session per call.
The [native lesson references](../tools/reference/README.md) for ordered merge
and partition coalescing use this locked crate. Older fixtures use 55.2.0.

## Recording operator events

`run_sql(sql, options)` returns JSON with `engineVersion` from the linked
DataFusion crate, the physical plan, its nodes and the events recorded during
the run. Earlier recordings without `engineVersion` still play back.
`src/ui/common/dataFusion.ts` loads the module once per page and calls it.

Session options are JSON: `targetPartitions`, `batchSize`, `tables` and `config`.
Missing fields keep DataFusion's defaults. Each table is a memory table with
typed columns (int32, int64, float64, utf8, boolean) and rows in `batches`
(one partition) or `partitions` (several partitions):

```json
{"tables": {"t": {
  "columns": [{"name": "k", "type": "int32"}, {"name": "v", "type": "utf8", "nullable": false}],
  "batches": [[{"k": 7, "v": "a"}, {"k": null, "v": "c"}], [{"k": 1, "v": "e"}]]
}}}
```

Queries can also use virtual data such as `VALUES (...)`,
`generate_series(1, 20)` or `range(10)`.

Two mutually exclusive recording options select a lesson root **after** SQL
optimization and before instrumentation. Neither adds a gather:

- With `SELECT id, amount FROM t`, `limitLesson: {kind: "local", skip: 0,
  fetch: 2}` wraps the input in `LocalLimitExec` and drains every partition
  independently. Local limits require zero skip and a numeric fetch. Use
  `{kind: "global", skip: 1, fetch: null}` for `GlobalLimitExec` on one input
  partition. Global fetch can be a row count or `null` for no cap. Counts are
  nonnegative integers.
- With `SELECT k, v FROM t ORDER BY k ASC LIMIT 2`, `drainSort: true` drains
  the `SortExec(TopK)` outputs directly, bypassing a final
  `SortPreservingMergeExec` if present. The recording shows local streams,
  not the globally limited SQL result. DataFusion 56 still shares a TopK
  threshold across partitions, so a drained partition may emit fewer than
  two rows. A single-partition sort is already the root. A plan without a
  sort at either position is rejected.
  Add `orderedSortInput: true` to check the memory batches against the sort
  key and declare their order after planning. [SortExec](../docs/operators/SORT_EXEC.md)
  then forwards batches or limits each partition without building a heap.

## What is recorded

Every physical plan node is wrapped, and the memory pool is wrapped, so one run
records, in the single order it produced:

- `execute`, `poll-start` and `poll` for every node and partition. A `poll`
  holds its result: `pending`, `end`, `error`, or a `batch` with its rows.
- `memory-register`, `memory-grow`, `memory-shrink` and `memory-unregister` by
  consumer (for example `ExternalSorter[0]`), around the default
  `UnboundedMemoryPool`.

The run uses a current-thread Tokio runtime for operators that start tasks
such as RepartitionExec. [CoalescePartitionsExec](../docs/operators/COALESCE_PARTITIONS_EXEC.md)
uses `select_all` on WASM instead of the native sender tasks and channel.
The recording is one real execution order. It does not measure
time or show real parallel interleaving. Hash routing and memory byte counts can
differ from a native 64-bit build.

Local and global limit nodes expose `limit: {skip, fetch}`. Sort and ordered
merge nodes expose `sort.fetch` and `merge.fetch` respectively. A `null` fetch
means unbounded; zero means no rows. Older recordings may omit these fields.

`HashJoinExec` node metadata includes the physical join type, mode, NULL
equality, residual predicate presence and whether a dynamic filter expression
is attached. `keys` pairs the physical build/probe column names, or is null
when an expression, duplicate field name or type prevents reliable comparison
of the JSON rows. Neither individual key lookups nor pruned rows are recorded.

## Build

From the repository root with Node 24:

```sh
npm run build:datafusion -- --check
npm run build:datafusion
(cd datafusion-wasm && cargo test --locked --test recording)
node --test tests/core/dataFusion.test.ts
```

Use the Rust and `wasm32-unknown-unknown` target pinned in `rust-toolchain.toml`.
The full build also needs `wasm-bindgen-cli` 0.2.100. To install just that
executable locally, run `cargo install --locked --version 0.2.100 --bin
wasm-bindgen --root target/wasm-tools wasm-bindgen-cli` from `datafusion-wasm/`.
The script searches `PATH`, then `datafusion-wasm/target/wasm-tools/bin`.
Default output is the ignored `public/datafusion/`.

The WASM build exports `run_sql`.

Arrow's Zstd dependency needs both a wasm-capable clang and an archiver that
preserves wasm objects. Some Apple clang versions support wasm, but macOS
`ar` can return success with an empty archive, leading to undefined `ZSTD_*`
symbols at link time. `--check` compiles a C function, archives and indexes
it, then links a tiny Rust wasm module against it. The full build runs this
same preflight before compiling DataFusion.

Use `llvm-ar` from LLVM, **not** the host `ar`. The script checks beside clang,
on `PATH`, in the active Rust host tools, in Homebrew LLVM's usual locations
and under versioned names such as `/usr/bin/llvm-ar-18`. To override selection,
set `CC_wasm32_unknown_unknown` and/or `AR_wasm32_unknown_unknown` to absolute
executable paths. Explicit overrides must pass the check. No LLVM download
is automatic. For a local-only setup, a verified Rust `llvm-tools` distribution
for the pinned compiler and host also works: unpack `bin/llvm-ar` and its
matching `lib/` dependency under `target/wasm-tools/`, preserving their layout.

To check a fresh release without replacing working bindings, choose a new
ignored directory and use the same output override for the Node tests:

```sh
(
  export CARGO_TARGET_DIR="$PWD/datafusion-wasm/target/fresh"
  export DATAFUSION_WASM_OUT_DIR="$CARGO_TARGET_DIR/web"
  npm run build:datafusion
  node --test tests/core/dataFusion.test.ts
)
```

`Cargo.toml` pins the DataFusion and Arrow families to `=56.0.0` and
`=60.2.0` respectively. Pinning only the top-level crates would allow
compatible updates of their components. Use `--locked` for comparisons.

`cargo run --release --example native -- "<sql>" '<options>'` runs the same
recording natively, for comparison.
