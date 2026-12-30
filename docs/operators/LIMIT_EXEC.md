# LocalLimitExec and GlobalLimitExec

Standalone lessons `local-limit-exec` and `global-limit-exec`. Research,
small fixtures, recording adapter and presenters (R/S/E/U) cover the bounded
cases below. For C, GlobalLimit also appears above the [ordered merge](SORT_PRESERVING_MERGE_EXEC.md)
when Skip is positive. A connected LocalLimit lesson is not included.

## Evidence and scope

Apache DataFusion 56.0.0, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow 60.2.0, [locked dependencies](../../datafusion-wasm/Cargo.lock).
The Rust types and physical names are `LocalLimitExec` and `GlobalLimitExec`.

- [Global constructor, properties, display, input requirement and execute](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L33-L251)
- [Local constructor, partitioning and execute](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L350-L530)
- [LimitStream and upstream tests](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/limit.rs#L634-L876)
- [Baseline metrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr-common/src/metrics/baseline.rs#L39-L86)

The [recorder](../../datafusion-wasm/README.md) wraps the optimized child of
`SELECT id, amount FROM t` in the requested physical operator **before**
instrumentation. A SQL LIMIT could disappear or be pushed into another
operator. This example does not claim SQL would produce these exact plans.

## Controls and teaching data

Each valid change records a fresh run and pauses at zero. Invalid custom fetch
text leaves the last valid run intact. Default example clears the draft.
The bounded memory table has non-null Int32 `id` and `amount = id × 10`,
session batch size 4 and default memory pool.
The supplied partitions are a scenario choice, not a measured distribution.
The session target matches their count. No declared ordering.

- Local: select 1–4 partitions (default 3) and native Fetch 0–24 (default 2).
  Each partition has its own counter, with no skip and no shared row allowance.
- Global: one input and output. Native Skip 0–24 (default 1), Fetch 0–24
  (default 3) or All rows (no cap). Skip counts across input batches.
- Speed, stepping, seeking, layout and theme affect presentation only.

P0 supplies `[7,3,5] [9,1,8] [4,6]`. P1 supplies `[11] [12,13,14]`,
P2 `[21,22,23,24]` and P3 is empty. Take the first N partitions.
The default local outputs are `[7,3]`, `[11] [12]` and `[21,22]`: six rows,
not two. Global uses P0 alone: skip 7, return `[3,5] [9]`, exclude 1 and 8
from the last read and leave `[4,6]` unrequested.

## Stream contract

Both preserve schema and input order and neither sorts. Local preserves the
partition count; global requires a single partition and is not itself a gather.
Each stream can emit immediately after skipping, without draining input.
For n input rows it returns `max(0, n - skip)` rows capped by fetch if set.
An exhausted short input does not transfer its allowance to another partition.

While skipping, consume whole batches and slice the first batch that crosses
the offset. Forward the selected portion without combining adjacent batches.
Pending is not EOF. With a positive fetch, reaching it even exactly at a batch
boundary releases the input. With **zero** fetch the physical stream may still
poll its child: it checks the count after polling and skipping. No output
batch is returned then. A missing child EOF is not proof of task cancellation.
Errors fail the lesson explicitly. Arbitrary schemas, empty record batches,
unbounded streams, injected cancellation, allocator accounting and spill are
outside the fixture. Baseline `output_rows` and `elapsed_compute` are per
partition (rows and time); display counts use actual poll results, not aggregate
metrics or predicted runtime.

## Host-scheduled physical plans

[`prepareLimit({ kind, partitions, skip, fetch }, stream?)`](../../src/core/limitPlan.ts)
uses the same slice rules as the recorder. Counts are nonnegative safe integers.
`local` requires one or more partitions, zero skip and a finite fetch.
`global` requires one partition and allows `fetch: null` for no cap. The model
does not insert an exchange or optimize the plan. Without a stream,
`limitFrame(prepared, time)` leaves the snapshot and work unknown.

The host supplies a complete [PlanStream](../../src/core/planStream.ts)
including per-partition end times. `start` is a preview only. In this
illustrative schedule each partition polls all ready batches at `at`, committing
reads and any returns together. `reads` retains whole batches; `skipped`
counts rows per partition. `outputs` keeps source batch IDs, row IDs, cells
and lineage. `ended` includes early stops; `inputEnded` requires an actual
child EOF. An empty partition waits for its own end. There is no timer, simulated
read-ahead, spill or injected error.

An empty batch can pass through when not skipping. Within `poll_and_skip`,
even an exact skip keeps polling past empty batches until a nonempty result,
EOF or pending. A later host time means a new poll. In additional DF56 native
checks using the above schema and batch size, local fetch 1 on P0 `[] [1 2]`
and empty P1 returned `[] [1]` on P0 only. Global skip 3 fetch 1 on a single
ready stream `[1 2 3] [] [4 5]` returned only `[4]`.
[Model tests](../../tests/core/limitPlan.test.ts) compare per-partition reads,
ends and slices against WASM and the pinned native fixtures.

## Playback and checks

[The adapter](../../src/core/limitRecording.ts) verifies the typed plan,
partition IDs, input rows, output slices and ends. Each completed poll stays
in per-partition order. A read, inferred row classification, return and end take
1.2, 0.8, 0.8 and 0.4 teaching units respectively. A 0.1-unit stagger per
partition separates steps; overlap is illustrative. Selected rows are not
counted as returned until the recorded output. The supplied batches below
the box are previews, including any left unrequested. From is a source batch
label, not a third column. Inspect data lists all row decisions; Enter/Space
opens a batch and Escape closes it. Reduced motion keeps the same snapshots.

Compare exact slices **within each partition**, not interleaving or timing, using
the [native harness](../../tools/reference/README.md) and [DF56 cases](../../fixtures/limit/datafusion-56.0.json).
See [native checks](../../tests/core/limitNative.test.ts), [adapter tests](../../tests/core/limitRecording.test.ts),
[browser behavior](../../tests/browser/limit.spec.ts) and [visual cases](../../tests/browser/limit.visual.spec.ts).
Re-audit on changes to DataFusion, Arrow, the fixture or recording hooks.
