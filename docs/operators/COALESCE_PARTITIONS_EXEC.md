# CoalescePartitionsExec

Standalone lesson `coalesce-partitions-exec`. How can one stream return rows
from several partitions without sorting them? R/S/E/U cover the bounded
profile below. C pending. A barrier across all inputs is not a native requirement.

## Identity and evidence

Apache DataFusion **56.0.0**, commit `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow **60.2.0**, [dependency lock](../../datafusion-wasm/Cargo.lock).
The Rust type and default printed name are `CoalescePartitionsExec`;
the limited variant adds `: fetch=4` or `: fetch=5` here. No aliases.

- [Constructor, properties, display, execute and limit behavior](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce_partitions.rs#L36-L303)
- [ObservedStream polling, slicing and release](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L520-L593)
  and [baseline metrics](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr-common/src/metrics/baseline.rs#L39-L86)
- [Upstream tests for merging, cancellation, panic, single input and fetch](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce_partitions.rs#L457-L700)

## Scenario and settings

The [fixture and adapter](../../src/core/coalescePartitionsRecording.ts)
use a synthetic memory table `t(id Int32 NOT NULL, amount Int32 NOT NULL)`.
IDs are unique and `amount = id × 10`. The batches below list IDs.
There is no declared source sort, even though each partition's IDs increase.

- **Partitions** (scenario and session target): 2–4, default 3. P0 supplies
  `[1 2 3] [4 5]`, P1 `[6 7] [8 9 10]`. Add P2 `[11]` at three. At four,
  also add P3 with no batches. One input stream per supplied partition.
- **Fetch** (SQL/native): All rows by default. `SELECT id, amount, row_number()
  OVER () AS r FROM t` needs one stream for the window. Stop at the output
  of the gather, before `BoundedWindowAggExec` and `ProjectionExec`.
  First 4 and First 5 execute `SELECT id, amount FROM t LIMIT n` instead.
  The gather is then the root; the source also receives fetch pushdown.
  Re-record rather than truncate an earlier run.
- **Runtime:** batch size 4, default optimizer settings and unbounded memory
  pool. **Display:** initially paused at 1×. Changing either setting records
  the new query immediately and pauses at zero. Seek, speed, theme and reduced
  motion do not change the recording.

In the default browser run, output P0 returns `[1 2 3] [6 7] [11] [4 5]
[8 9 10]`. The first batch leaves before the other inputs have supplied
anything. ID 4 follows 11: one partition does not imply global order.
Fetch 4 returns `[1 2 3] [6]`; ID 7 was read but not returned. Fetch 5
returns `[1 2 3] [6 7]`, then P2 supplies `[11]` without another output
batch. The native reference selected `[1 2 3] [4]` and `[1 2 3] [4 5]`
respectively. Neither order is required by SQL.

## Execution contract

One child, unspecified distribution and no required ordering. Preserve schema,
pipeline behavior and boundedness. Clear ordering and per-partition constants.
Output `UnknownPartitioning(1)` executes only at P0. Zero input partitions
is invalid. With one input, direct execution forwards its stream, wrapping it
only for fetch. The lesson excludes that case because these SQL plans do not
require a gather then.

With multiple inputs the operator is eager and cooperatively scheduled. Native
execution starts one task per partition feeding a shared bounded channel with
capacity equal to the input count. Producers can read ahead. On WASM,
`select_all` polls the child streams cooperatively. There is no guaranteed
rotation, row comparison, cross-input ordering or batch assembly. Unlike
[ordered merge](SORT_PRESERVING_MERGE_EXEC.md), a ready batch does not wait
for every input to supply a head or end. Forward whole batches in each
source's stream order. Without fetch, finish after every stream ends and
all batches have been returned. Pending and empty batches are not EOF.

One output counter limits the **total** rows. `ObservedStream` slices a
batch that exceeds the remaining budget and releases the inner stream.
On an exact boundary it polls the inner stream again before checking the
already met limit. Thus an extra read is possible, not required. Dropping
the stream releases upstream demand; absent input ends do not prove either
drain or cancellation. Errors fail the lesson. No injected errors, cancellation,
unbounded streams, spill, resource pressure, zero fetch, arbitrary SQL or
zero-row batches are selectable in this fixture.

Baseline metrics on output P0 include `output_rows` (rows), `output_batches`
(batches), `output_bytes` (bytes), `elapsed_compute` (time) and start/end
timestamps. The lesson counts completed polls, not aggregated metrics.
It does not estimate memory, timings, task placement or queue depth.

## Host-scheduled physical plan

[`prepareCoalescePartitions({ partitions, fetch }, stream?)`](../../src/core/coalescePartitionsPlan.ts)
models the supplied node, without running SQL or pushing fetch into its child.
Use a positive input count (including one), and a nonnegative safe integer
fetch or `null` for no cap. Without a stream, `coalescePartitionsFrame(prepared,
time)` has no snapshot or work estimate. The recorded lesson stays separate.

The host supplies a complete [PlanStream](../../src/core/planStream.ts).
`at` determines delivery; `start` only previews it. For simultaneous batches
from different inputs supply `order`, a list of **all** batch IDs, including
any unread suffix. Missing, repeated, backwards or out-of-order deliveries within a partition
are errors. `reads` and `inputEnded` are per source. `outputs[0]` retains the
source partition, batch and row IDs, cells and lineage, including on slices.
An empty batch is forwarded; an empty partition contributes only its end.

The illustrative consumer drains ready batches before same-time EOFs. It
polls immediately after an exact fetch (at time zero for fetch zero), so only
an already-ready batch can count as an extra read. A slice releases the
stream immediately. Unobserved ends stay unobserved after release. This
models demand at the gather, not producer read-ahead, channel contention,
worker placement, elapsed time or cancellation.

[Model tests](../../tests/core/coalescePartitionsPlan.test.ts) use the WASM
delivery order to check slices and reads, and compare complete outputs as
multisets with the pinned native cases. A separate native DF56 check with
the same table schema, batch size 4, target 3, inputs `[1 2 3]`, `[4 5]`,
empty and `LIMIT 4` returned `[1 2 3] [4]`. All three producers reported
EOF, which need not happen under a different schedule.

## Reading and checking playback

The [diagram](../../src/ui/lessons/coalescePartitions/CoalesceDiagram.tsx)
shows one box, aligned pending previews below, separate input states inside
and one returned stream above. Previews come from upcoming recorded reads,
not the entire supplied table. Only input EOF confirms an empty partition. The
From label and color trace a batch to its source by checked row identity;
they are not columns or recorded routing events. The browser adapter checks
the engine version, typed plan shape, schema values, batch boundaries and
ends. Unsupported or inconsistent recordings fail visibly.

Input and output batches take 1 display unit each, ends 0.4; pending adds
no step. The transfer path is illustrative. **Inspect data** includes input
history, rows omitted at fetch, returned batches and recent events. Click or
use Enter/Space on a batch to inspect, Escape to close. Reduced motion removes
travel and narrow layouts scroll as one diagram.

- [Native reproduction](../../tools/reference/README.md#coalescepartitionsexec)
  and [nine reviewed cases](../../fixtures/coalescePartitions/datafusion-56.0.json).
  [Core tests](../../tests/core/coalescePartitions.test.ts) check all settings,
  multiset conservation, legal per-input prefixes, the two fetch boundaries,
  empty input, snapshots and malformed recordings. Never compare native timing
  or require native and browser schedules to match.
- [Behavior](../../tests/browser/coalescePartitions.spec.ts) and
  [visual cases](../../tests/browser/coalescePartitions.visual.spec.ts) cover
  stepping, inspection, rewind, motion, embedding, mobile and both themes.
  Run sequentially per [testing guide](../TESTING.md).

Re-audit on DataFusion, Arrow, optimizer, recorder or fixture changes.
Review standalone before composing with a downstream single-stream consumer.
