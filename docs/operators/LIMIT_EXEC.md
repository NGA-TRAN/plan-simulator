# LocalLimitExec and GlobalLimitExec

**Can a limit of two return six rows?** Yes, if three partitions each have
their own limit. A global limit counts once, on a single input stream.
It needs a gather or [ordered merge](SORT_PRESERVING_MERGE_EXEC.md) upstream
if the data starts in several partitions.

## Try it

- `/?lesson=local-limit-exec` · **Fetch 2**. At 4.9u P0 and P2 have returned
  two rows each. P1 has returned `[11]` and selected `[12]`. Step once:
  `2 + 1 + 2` becomes `2 + 2 + 2`. Add a fourth partition: it is empty.
  No other partition can use its allowance.
- `/?lesson=global-limit-exec` · **Skip 1, Fetch 3**. From `[7,3,5] [9,1,8] [4,6]`,
  skip 7 and return `[3,5] [9]`. IDs 1 and 8 were read but excluded.
  The last batch was never requested. Change **Skip** to **4**: the first
  batch supplies three skips, the second supplies one and returns `[1,8]`.

Both preserve input order and slice batches without combining them. Reaching a
positive fetch stops reads even at a batch boundary. **Fetch 0** returns no
rows but can still read input: DataFusion polls and skips before checking fetch.
The lessons allow counts from 0 to 24 and **All rows** for global fetch.

## Shared playback

[`prepareLimit({ kind, partitions, skip, fetch }, stream?)`](../../src/core/limitPlan.ts)
accepts nonnegative safe integer counts. `local` needs at least one partition,
zero skip and finite fetch. `global` needs one partition and allows `fetch: null`
for no cap. Without a [stream](../../src/core/planStream.ts), work is unknown.

`limitFrame(prepared, time)` commits reads and returns together at `at`,
preserving row IDs, cells and lineage. `ended` includes early stops;
`inputEnded` requires child EOF. An empty partition waits for its own end.
An empty batch can pass through outside a skip. Within the same skip poll,
even an exact skip continues past empty batches until data, EOF or pending.

## Evidence and checks

Apache DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`),
[Arrow 60.2.0](../../datafusion-wasm/Cargo.lock), default memory pool, batch
size 4, session target = partition count (1–4). Synthetic non-null Int32
`id` and `amount = id × 10`, no declared ordering.

- The [recorder](../../datafusion-wasm/README.md) wraps the optimized child of
  `SELECT id, amount FROM t` in the explicit physical limit. SQL optimization
  could otherwise remove it. See [Local](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L350-L530),
  [Global](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L33-L251)
  and [LimitStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L876).
- Compare reads, output slices and ends **per partition**. The [lesson](../../src/core/limitRecording.ts)
  infers row decisions and illustrates timing. Only recorded returns count.
  See [native cases](../../fixtures/limit/datafusion-56.0.json), [WASM](../../tests/core/limitRecording.test.ts),
  [shared playback](../../tests/core/limitPlan.test.ts) and [browser tests](../../tests/browser/limit.spec.ts).
