# Native operator references

## Bike share: Peak hour counts

With Node 24, `npm ci`, Playwright Chromium and `tar` installed, run from
the repository root:

```sh
node tools/reference/fullPlans.mjs
node tools/reference/peakJoin.mjs --print
node tools/reference/peakJoin.mjs --analyze
```

Both checks use the same [pinned browser package](queryEngine.mjs) and verify
its SHA-256 before loading it. Set `QUERY_ENGINE_TGZ` to use a local copy of
the exact published archive instead of fetching it from npm.

The first checks the existing [two-aggregate lesson](../../docs/FULL_PLANS.md).
The [join lesson](../../docs/PEAK_HOUR_JOIN.md) check compares both modeled
builds and projected matches to the native rows, then verifies the unmeasured
plans and unordered answers for both
layouts and six optimizer profiles each. `--print` also prints the sample SQL
and both partitioned plans. `--analyze` separately checks observed counters
against the matching plan; differences need investigation, not a playback
schedule inferred from aggregate metrics. Neither check rewrites fixtures.

## DataSourceExec: local CSV and Arrow IPC

From the repository root with Python 3, rustup and `npm ci`:

```sh
python3 tools/reference/fileScan.py | volta run npm exec --offline -- prettier --parser json | diff -u fixtures/fileScan/datafusion-56.0.json -
volta run node --test tests/core/fileScanNative.test.ts
```

The first command runs [five native scans](fileScan.rs) and compares stdout
to the [reviewed fixture](../../fixtures/fileScan/datafusion-56.0.json);
the second checks the fixture without requiring Rust or WASM. Neither
rewrites expectations. The [runner](fileScan.py) copies the
recorder's manifest, lockfile and toolchain pin to a temporary directory
under `tools/reference/.cache/`, runs `cargo run --locked` with a separate
cached target, then removes the temporary crate and data files. Set
`CARGO_NET_OFFLINE=true` if the pinned dependencies are already cached.

`groups[p]` is the supplied file order. `streams[p]` lists observed
`[file_id, keys]` batches in return order, after checking the ID on every row.
The tests compare model returns for [two CSV orders](../../docs/operators/DATASOURCE_EXEC.md#native-check-fixed-csv-groups)
(`runs`, batch size 50) and [uneven IPC groups](../../docs/operators/DATASOURCE_EXEC.md#native-check-uneven-groups-and-file-boundaries)
(`smallScans.unevenIpc`, batch size 4). The other two `smallScans` compare
native CSV and IPC boundaries for identical rows, including empty files;
these are not model checks. `fileRows` lists CSV row counts and `inputBatches`
lists stored IPC batch lengths, both in file ID order starting at F1.

## SortPreservingMergeExec

From the repository root, build the native example in the same locked crate
as the browser recorder (DataFusion **56.0.0**, Arrow **60.2.0**):

```sh
(cd datafusion-wasm && cargo build --locked --release --example native)
node tools/reference/merge.ts
```

Review the output against [the four cases](../../fixtures/merge/datafusion-56.0.json).
Each `batches` entry contains the output rows `[k, v]` from one root batch.
The [lesson contract](../../docs/operators/SORT_PRESERVING_MERGE_EXEC.md)
defines the supplied source partitions, SQL, session settings and tie rules.
This compares result batches, not native poll interleaving or timing.

## CoalescePartitionsExec

Build the same locked native example as above, then run
`node tools/reference/coalescePartitions.ts`. Review the [nine cases](../../fixtures/coalescePartitions/datafusion-56.0.json)
against the [contract](../../docs/operators/COALESCE_PARTITIONS_EXEC.md).
Each batch lists the returned IDs at the gather, before any window function.
The generator checks `amount = id × 10`. The browser and native builds can
interleave inputs differently. Compare full results as multisets and check
each limited result as a prefix of a valid interleaving, not against the
particular IDs selected by the other build.

## LocalLimitExec, GlobalLimitExec and SortExec (TopK)

The [16 cases](../../fixtures/limit/datafusion-56.0.json) use the same locked
native crate (DataFusion **56.0.0**, Arrow **60.2.0**). To reproduce the
observations and run the WASM comparison:

```sh
(cd datafusion-wasm && cargo build --locked --example native)
node tools/reference/limit.ts datafusion-wasm/target/debug/examples/native
node --test tests/core/limitNative.test.ts
```

Omit the binary path to use the release build above. Review the printed
output before updating the fixture. All cases use bounded memory tables,
batch size 4 and a session target matching the supplied partition count.

- `limits`: [limitQuery](../../src/core/limitRecording.ts) supplies non-null
  Int32 `id` and `amount = id × 10`. The recorder wraps the optimized scan
  in a physical limit. Each lane lists source batches read, whether the source
  returned EOF and output ID batches. Zero fetch can still read input; a
  `null` fetch means offset only.
- `sorts`: [the Sort input](../../src/core/sortRecording.ts) has three batches
  assigned round-robin. `ORDER BY k ASC` or `DESC` with `LIMIT 3` and
  `drainSort: true` records `[k, v]` batches for each SortExec partition.
  The shared cutoff can leave fewer than three rows in a nonempty partition.
  Compare key batches and check source membership, allowing different tied
  winners at the cutoff.
- `connected`: ordinary `ORDER BY k ASC LIMIT 3 OFFSET 2` over two partitions.
  Sort and Merge each have fetch 5. `merge` records batches delivered to
  GlobalLimitExec; `batches` records its returns. Neither boundary cuts a tie,
  so compare key batches and row multisets, not tie order.

## Repartition

`repartition.rs` runs against an archive of DataFusion **55.2.0**, commit
`500744d5c25499055e3b2ca46b022bc425989203`, with its Cargo.lock (Arrow 59.2.0).

```sh
python3 tools/reference/run.py /path/to/datafusion > /tmp/repartition-reference.json
```

The runner reads the exact git object, never modifies the upstream checkout, and
builds in a temporary directory. It requires Rust/Cargo and access to any missing
registry dependencies. Review the output before updating
`fixtures/repartition/datafusion-55.2.json`; ordinary JavaScript tests never
regenerate reference expectations.

The checked-in fixture was generated by native execution on November 9, 2026,
using Cargo 1.99.1 on macOS arm64. It validates the actual BatchPartitioner
round-robin cycles and whole-batch preservation, plus LimitedBatchCoalescer
assembly, half-target bypass and EOF tails. Headless regression tests consume
that fixture and compare the corresponding simulator behavior.

This is a focused native reference, not end-to-end query conformance. Native
hash values, concurrent channel schedules, ordering preservation, spilling,
failure timing and scan packing have not been validated by this harness.

## Aggregate

```sh
python3 tools/reference/run.py /path/to/datafusion aggregate > /tmp/aggregate-reference.json
```

`aggregate.rs` uses the same exact DataFusion pin and locked dependencies. The
reference in `fixtures/aggregate/datafusion-55.2.json` was generated by actual
Rust execution on November 10, 2026. It constructs grouped AggregateExec plans
for SUM/AVG, Single/Partial/Final (including partitioned variants), 1–3 partitions
and sorted/unsorted input: 36 cases. An observed source records batches consumed
and EOF status at each output, checking early group emission as well as values.
Final inputs are generated by native Partial aggregation. A separate unequal-weight
AVG example verifies (1,10) + (3,90) → 25, not the average of the two means.

The profile enables migration aggregation, disables skip-partial by setting its
ratio threshold to 1.0, uses output batch size 2, non-null Utf8 keys and Float64
values, ample memory and eager consumers. Group placement is prepared explicitly;
SQL optimization and distribution enforcement are not exercised. Native timing,
pressure/skip/spill traces, nulls and global aggregation remain out of scope.
The simulator's optional pressure exercise is independently checked for repeated
state merging and conservation; its threshold is not a native memory measurement.

## Sort

```sh
python3 tools/reference/run.py /path/to/datafusion sort > /tmp/sort-reference.json
```

`sort.rs` uses the same DataFusion pin. The reference in
`fixtures/sort/datafusion-55.2.json` was generated by native execution on
November 19, 2026. It builds `SortExec` directly over a single-partition
`TestMemoryExec`: 56 cases of ASC NULLS LAST / DESC NULLS FIRST on a nullable
Int32 key, 1–4 rows per batch and 0–6 batches. `batch_size` equals rows per batch.
An observed source records input batches consumed and EOF at each output.
The memory pool is unbounded, so nothing spills. TopK, `preserve_partitioning`,
sorted input and the merge path are out of scope. See
[fixture scope](../../fixtures/sort/README.md).

## Projection, Buffer and HashJoin

```sh
python3 tools/reference/run.py /path/to/datafusion operators > /tmp/operators-reference.json
```

`operators.rs` executes the same pinned native engine: 36 ProjectionExec cases
(including two arithmetic cases added November 17 and two Date bin cases added
November 18, 2026), three BufferExec cases and 96 HashJoinExec cases. The generated JSON is retained
in `fixtures/operators/datafusion-55.2.json` and consumed by headless regression
tests. See [fixture scope](../../fixtures/operators/README.md) for the exact
expressions, schemas, memory observations, modes, join types and null policies.
The arithmetic and Date bin projection cases also observe one input read per output, with no
read-ahead, over four two-row batches per partition. ArrayRef identity checks
record retained input arrays and distinct computed result-array objects, without
measuring allocation counts or bytes. Values and FIFO progress are
checked; artificial simulator times and native concurrent schedules are not compared.
