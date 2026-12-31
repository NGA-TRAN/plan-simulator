# RepartitionExec: same rows, different destinations

Status: **implemented local teaching lesson**. Select
Repartition in the demo's Basic operators menu, or use `?lesson=repartition-exec`.
DataSourceExec remains available as its own lesson. The contract below describes
the finite standalone comparison and the host-driven exchange model.

The headless model is in `src/core/repartition.ts`; React/SVG presentation lives
in `src/ui/lessons/repartition/`. A native DataFusion 55.2.0 program verifies
round-robin batch routing and scalar coalescing. Its [fixture and reproduction
instructions](../../tools/reference/README.md) are checked in. DataFusion 56
evidence below covers an additional four-partition hash exchange. The model
does not calculate native hash values, reproduce concurrent scheduling or spill.

November 11 extension: the shared headless machine also supports finite
order-preserving **hash** exchange for the [connected Aggregate scenarios](AGGREGATE_EXEC.md#sorted-input-through-the-connected-plan).
This is not a new standalone Repartition UI switch. Teaching buckets now accept
A–I; the standalone A/B/C fixture is unchanged. Ordered exchange keeps a queue
per input/output pair, waits for a head or EOF from every live input, and merges
smallest keys into target-sized batches plus an EOF tail. It does not apply the
ordinary coalescer's bypass rule. Source evidence is pinned in the Aggregate
manifest; no new native ordered-exchange conformance claim is made.

## Shared plan playback

[`prepareRepartition(plan, stream?)`](../../src/core/repartitionPlan.ts)
models **one** supplied physical exchange. Give it the input and output
partition counts (1–8 each in this profile) and either `round-robin` or
`hash` with the grouping key names. There is no second comparison run.

- **Plan only:** `repartitionFrame(prepared, time)` exposes the plan.
  Without a stream, working batches, input completion and output state are
  unknown. The standalone A/B/C example is never substituted.
- **Plan and inputs:** supply `batches` by input partition, `endAt` for each
  input (even empty ones) and an `outputBatchSize` target. Each batch has a
  unique ID, a commit time `at`, and any number of rows with stable IDs, string
  keys and optional lineage. Use row IDs to look up original payloads. Input
  array positions define partition assignments; ties use input index, then
  supplied batch order. Empty batches do not advance a round-robin cursor.
- **Hash:** the host encodes each complete key tuple and supplies `destinations`,
  a map from key to output partition. Equal keys share an output, but different
  keys may collide. Missing or out-of-range destinations are errors. Label
  illustrative assignments separately from those observed in a specific run.
  `preserveOrder: true` supports multi-input hash merge only, with each input
  declared ascending by the encoded key and checked across batches. This
  profile does not implement ordered round-robin or unrelated sort expressions.
- **Playback:** prepare once. Optional `start` makes the batch and its routes
  visible during `[start, at)`; rows do not enter assembly until `at`.
  Pass the same playhead to each node, including on rewind. The frame reports
  working batches, ended inputs, buffered rows, merge waits and returned output
  history. `prepared.run.events` retains individual output batch IDs and
  boundaries. The host owns downstream transfers and any mapping to graph IDs.
  The standalone animation delays below are not applied to this interface.

See the [executable examples](../../tests/core/repartitionPlan.test.ts).

## Lesson: compare first, allow focus

Use one **RepartitionExec** lesson with two panels side by side:

- **Round-robin — route whole batches**
- **Hash by key — keep matching keys together**

Default to **Compare**, running both panels on a shared clock with identical
copies of the input. One Play/Pause, Reset, speed and timeline control both.
Provide a compact **Compare / Round-robin / Hash** view selector so a user can
focus on one explanation. Switching views pauses playback, preserves the shared
position and settings, and does not regenerate the dataset. A hidden panel can
be reconstructed at the shared time when shown again; it is not an independent
background run or a second editable workspace.

This comparison teaches **distribution**, not which mode wins a speed race. Show
rows per output and key placement instead of an ideal-speedup badge. Native CPU,
I/O, hashing costs and concurrent schedules are not measured by this lesson.

The host's Basic operators dropdown continues to select one operator lesson:
Scan or Repartition. Keep DataSourceExec as its current standalone lesson. A
connected **Scan → Repartition** animation belongs in a later Simple plans entry.
It must eventually connect real simulated batch events, not synchronize two
unrelated animations and imply a data dependency.

Two panels give each routing diagram more room than the three source comparisons.
On narrow screens, start in a single focused mode with the selector visible;
Compare remains available and stacks the panels. Preserve all input data and
semantics when changing presentation.

## What carries over from DataSourceExec

| Existing approach | Repartition lesson |
| --- | --- |
| Bottom-to-top flow | Input batches below; output batches above |
| Sequential file queues, parallel streams | Each input stream supplies an ordered batch queue; input streams can advance concurrently |
| Distinct files and batches | Repartition receives batches, so no file cubes inside this standalone lesson |
| Color and optional IDs | Color means **key** here; A/B/C letters reinforce color, while batch/row IDs preserve provenance |
| Compact operator badge | `Round-robin` or `Hash · key` inside RepartitionExec |
| Data emerges through the operator boundary | Route/split inside the operator; assembled output batches flow out naturally |
| Visible parallel streams | Show all 1–3 input streams and all 3 fixed output streams |
| One default button plus compact custom settings | One readable default, with shared input settings and a fixed output count |
| On-demand guide and polling inspector | Explain routing, buffering, demand and assumptions only when opened |

Show a batch as a vertical stack of small, filled row cells. At the
six-row default, every cell represents one real row in the teaching dataset;
letters and color show its key. Keep input batch labels such as `I0·B1`; selecting
one reveals stable row IDs. Do not overload key color with input-partition color.

Round-robin moves that whole stack toward its chosen output. Hash separates its
row cells by destination, then regroups them into output batches. Only active
movement needs a brief route highlight; avoid a permanent mesh of gray arrows.
Coalesced output batches receive output IDs and retain the set of contributing
input row IDs; an output batch must not pretend it came from just one input batch.

## Defaults and controls

Default button: **1 input → 3 outputs · 6 batches/input · 6 rows/batch**.
There are 6 input batches and 36 rows, with keys A, B and C evenly represented.
All three outputs are consumed. A visible legend explains `color = key`.

Start with roughly two seconds between batch arrivals on each input at normal
playback, with input streams advancing concurrently. That gives time to follow
the splitting/assembly, and roughly 12–16 seconds for the default demonstration
including final flights. This is a display/readiness scenario, not native timing;
use speed adjustment and Next event stepping for closer inspection. Steps advance both views to a shared event timestamp; they
do not expose one native poll at a time.

| Setting | Initial value | Kind and effect |
| --- | --- | --- |
| Input partitions | 1; choices 1, 2 and 3 | Scenario; changes how many upstream streams feed the operator |
| Output partitions | Fixed at 3 | Displayed as a value; all three output streams remain visible |
| Batches per input | 6, initially allow 1–12 | Scenario; supplies equal-length queues initially |
| Rows per input batch | 6, initially allow 1–12 | Scenario; controls the small row payload, not bytes or real query batch size |
| Key distribution | Even / Mostly A (75%) | Scenario; exposes colocation and skew |
| View | Compare / Round-robin / Hash | Display only |
| Playback | Existing play/pause/reset/seek/speed | Display pacing only |

Keep **output batch target = 6** initially, disclosed in the guide/inspector.
It is independent of the rows/input-batch setting. A later advanced control can
expose the target after batching is understood. Do not label it a universal maximum:
the audited implementation can pass larger pieces through unchanged.

The input choices and fixed output count constrain this lesson's UI; the
headless routing model still supports other counts for reference tests.
Valid changes take effect immediately, pausing the new run at zero. Blank
or invalid edits leave the last valid run intact. Restoring the same value
does not reset playback.

Use fixed, non-null A/B/C keys first, with unique row IDs. For other row totals,
define deterministic allocation and rounding before implementation and show the
actual resulting distribution. Different keys can collide in one output. Equal
key frequencies do not guarantee equal output loads for arbitrary partition counts.

Keep the footer and per-panel statistics small: input batches consumed and rows
emitted. Each output lane shows its emitted-row count and compact key composition.
Keep buffered/routed counts and detailed output-batch sizes in the inspector.
A final partial batch is visibly smaller, with its exact row count available.

## Concrete examples

For the default even input, I0 contains six copies of `ABCABC`. Choosing two
inputs adds I1 with six copies of `BCABCA`. Letters denote keys; every occurrence has its own row ID.
Use the deliberately illustrative hash mapping `A→0, B→1, C→2` at three outputs.
The guide must identify this mapping as illustrative, not native hash bucket IDs.

| Example | Round-robin output rows O0 / O1 / O2 | Hash output rows O0 / O1 / O2 |
| --- | --- | --- |
| Default: 1 input, 36 even rows | 12 / 12 / 12, mixed keys | 12 / 12 / 12, A / B / C respectively |
| 1 input, 36 mostly-A rows | 12 / 12 / 12, mixed keys | 27 / 5 / 4 |
| 2 inputs, 72 even rows | 24 / 24 / 24, mixed keys in each output | 24 / 24 / 24, A / B / C respectively |
| 2 inputs, mostly A, 72 rows: 54 A, 9 B, 9 C | 24 / 24 / 24, mixed keys | 54 / 9 / 9; A stays concentrated |

Equal row totals in the first comparison are useful: the difference is which
rows are together, not an invented throughput advantage. The skew example shows
why adding partitions does not split one hash key across those partitions.

For the two-input 75%-A fixture, use these six batches per input:

- I0: `AAABAA`, `AAACAA`, `AAABAA`, `AAACAA`, `AAABAA`, `AAACAA`.
- I1: `ACAAAB`, `ABAAAC`, `ACAAAB`, `ABAAAC`, `ACAAAB`, `ABAAAC`.

The generator repeats `AAABAAAC` across batches in release order. Custom totals
use a prefix of that pattern, so their actual key percentages can differ from
75%; the guide shows exact A/B/C counts. Even mode cycles A/B/C within each input,
offset by input ID, with deterministic rounding for nonmultiples of three.

For normal unordered round-robin, the audited initial cursor is
`floor(inputPartition × outputCount / inputCount)`. With 2→3, the routes are:

- I0: O0, O1, O2, O0, O1, O2.
- I1: O1, O2, O0, O1, O2, O0.

This is **one cursor per input**, not a single global rotor or both inputs always
starting at O0. Different-size batches would make even batch counts insufficient
to guarantee even row counts; add that case after the equal-batch default.

### Batch assembly belongs inside the operator

The proposed finite-input profile includes producer-side assembly per output,
shared by all inputs. Do not animate every split fragment as an immediately
returned output batch. Fragments can enter a small visible assembly area inside
RepartitionExec; the inspector explains why an output is waiting.

Match the audited no-fetch `LimitedBatchCoalescer`/Arrow scalar row behavior:

1. Set target T=6, bypass threshold L=floor(T/2)=3.
2. Ignore empty pieces.
3. If an arriving piece has more than L rows and the buffer is empty, emit it
   unchanged. If it has more than L rows and the buffer also exceeds L, flush
   that buffer first, then emit the arriving piece unchanged.
4. Otherwise append in order, emitting groups of T rows and retaining a tail.
5. Flush the remaining tail when **all input senders** for that output finish.

For the even default, round-robin's six-row batches pass through. Hash produces
two-row fragments per destination that combine into six-row batches. Both modes
finish with four batches and 24 rows per output under these chosen inputs.

For the hot-key fixture, A's four/five-row fragments pass through; B and C each
combine into a six-row batch plus a three-row tail. Thus this example has 12
round-robin output batches versus 16 hash output batches, while both preserve all
72 rows. This arithmetic is a source-based expectation, not a native fixture run.

This differs from the source lesson's per-file flush: repartition assembly can
combine contributions from multiple input streams. The target setting does not
mean every output must contain exactly T rows. Exact native batch boundaries can
also depend on input arrival order; keep that distinction explicit.

## Execution and timing contract

- Input/output schema: stable row ID and non-null string key. No SQL expressions,
  null semantics, filtering or aggregation in the first profile.
- Round-robin routes whole nonempty input batches with the per-input cursor above.
- Hash evaluates the teaching key-to-bucket function per row, preserves row order
  within each routed fragment, and sends every row to exactly one destination.
  The first hash function is an explicit teaching mapping, not a JavaScript port
  of native Arrow type hashing. Never imply different keys require different outputs.
- Inputs are finite and unordered globally. `preserve_order` is off. A deterministic
  scheduler defines ties, for example lower input ID first, without claiming it is
  DataFusion's concurrent arrival order. Both panels receive the same release schedule.
- After downstream demand starts execution, input tasks pull upstream, route,
  assemble and enqueue output. An output poll can return a ready batch or Pending;
  enqueueing wakes waiting consumers. One downstream poll is not one upstream read.
- Use source-backed output-channel events in the inspector. The native normal-mode
  gate depends on all live channels being nonempty, not a configurable fixed
  capacity per output. Avoid inventing a “queue of 2 batches” native guarantee.
- The first profile uses immediate consumers and ample memory, with fixed
  illustrative readiness intervals. No configurable slow consumer, spill, worker
  assignment or CPU contention yet. The gate/end/error contracts still need focused
  tests; unsupported slow-consumer modes must not silently use a fake gate model.
- End of one input is not end of an output. Drain completed batches, flush final
  assembly after the last input, and finish each output. An unused output can
  legitimately emit zero rows and still complete.
- Errors terminate the run visibly; cancellation releases scheduled work. Preserve
  these lifecycle contracts even though the first UI does not offer fault injection.
- Animation staggers input routing by 0.18 units per input and spaces output
  stacks by their displayed height plus a gap so successive batches do not overlap.
  Rows retain their batch order from top to bottom; this layout does not sort data.
  Detailed routes are shown for
  visible input/output lanes; collapsed lanes still contribute to all counts.
  The assembly display and output flights wait for this visual routing phase.
  This display queue does not change semantic rows, timestamps or order.
- The output window is 90 SVG units high. The operator sits 80 units higher,
  giving input queues 307 units of height within the same diagram. Output motion
  and dispatch spacing retain their existing pace, while the shorter clip lets
  completed batches leave view earlier.
- Do not convert M outputs into M cores or an M-times-faster claim. Compare placement
  and balance; an elapsed-time race would need an additional supported cost model.

Possible semantic events: input requested/ready, batch received, destination
selected, rows grouped, assembly buffered/flushed/bypassed, output enqueued/polled,
Pending/wake, input ended, output ended, cancelled and failed. The renderer must
not decide any routing or output-batch contents.

## Inline routing and assembly cues — November 18, 2026

The standalone presenter retains its existing operator bounds, controls and
moving rows. Small assembly cards identify the output and, for Hash, keys from
routes already shown. These key labels are observed from arrived route events;
they do not derive native bucket IDs or require different keys to occupy
different outputs. **Buffered · n / 6** counts rows held toward the six-row
target in that output's shared buffer. A dashed outline marks a nonempty
buffer. Select its fragment to inspect the original row IDs. Each card shows
whether it awaits first/more rows, is filling, or has ended. A partially ended
input set is explicitly distinguished from all inputs ending.
During active routing the header names the destination and the lower captions
hide so moving rows remain readable. Counts and wait/send reasons return after
the routing phase; held-row contents and the trace are unaffected.

A brief **Sent N** cue explains the latest returned batch. **Whole batch/piece**
means its ordered row IDs equal the actual arriving routed piece; **assembled**
means they differ; **EOF tail** means the return followed the final input end.
This is a deduction from trace identity/lifecycle events, not another
implementation of the coalescer's thresholds. The cue lasts at most 0.9 synthetic
units. A five-row hot-key piece can therefore be shown sent unchanged even when
the target is six. The target remains a target, not a minimum or maximum.

Small input-side captions show the most recently routed batch and its actual
destination (Round-robin) or nonempty output count (Hash). **Last** distinguishes
an earlier batch from active routing. Following successive batches reveals the
separate per-input round-robin cycles without introducing a global rotor or
previewing future routes. Simulated row values, IDs and destinations are unchanged.

These cues use the existing per-input stagger and assembly display delay; they
do not add a second animation schedule, new buffering, native latency or a slow
consumer model. Held rows come from `repartitionSnapshot` at the same delayed
time already used by the old assembly display. Send and EOF cues use only events
at or before that time. Pausing and seeking reproduce the same explanation.
The helper explicitly rejects preserved-order runs; the connected Aggregate
exchange retains its separate ordered-merge presentation.

The source basis below remains DataFusion 55.2.0 and Arrow 59.2.0, with finite
unordered inputs, no fetch, eager consumers and ample memory. Rechecked
`BatchPartitioner::new_round_robin_partitioner` / `partition_iter`,
`SharedCoalescer::push_and_drain` / `finalize`, and `PerPartitionStream` in
`repartition/mod.rs`; the channel source, DataFusion coalescer wrapper and Arrow
coalescer source hashes also match the existing manifest. The last-sender
finalization and unchanged-large-piece paths support the teaching cues. No new
native execution, concurrency, hashing or timing validation is claimed.

## Pinned source findings

**DataFusion 56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`):
the [per-input cursor](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L1053-L1069)
still starts at `floor(input × outputs / inputs)`. The
[pull loop skips empty batches](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L2291-L2337)
before [whole-batch round-robin or per-row hash routing](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L1235-L1281).
[Bounded ordinary inputs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L461-L478)
[share assembly per output until the last sender closes](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L254-L307).
The [half-target setting](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs#L43-L53)
and [Arrow 60.2.0 bypass](https://github.com/apache/arrow-rs/blob/60.2.0/arrow-select/src/coalesce.rs#L708-L733)
match the scalar cases below. [Preserved-order merge](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L2242-L2252)
requires ordered input and more than one input partition.

The four-partition test above uses `SELECT key, COUNT(val) AS n FROM t GROUP BY key`,
non-null Utf8/Float64 columns, four single-batch inputs, `targetPartitions=4`,
`batchSize=1024` and otherwise default recorder settings. In one run via
`datafusion-wasm/examples/native.rs`, the three `a` states went to P0 and
the two `b` states to P3. In a separate WASM run `a` went to P0 and `b`
to P1. These are observations, **not** a portable bucket mapping. The test
uses destinations from the same recording as its upstream batches, then
checks the key multiset and batch count per output. Poll sequences establish
order, not elapsed time. This checks assembly and conservation, not the hash
algorithm, scheduler or precise return times.

Reference: **Apache DataFusion 55.2.0**, commit
`500744d5c25499055e3b2ca46b022bc425989203`; its tracked Cargo.lock resolves Arrow
59.2.0. The local DataFusion working checkout is newer, so this audit reads git
objects from the exact pin instead of using working-tree Rust files. Source
hashes and URLs are in [the research manifest](../research/repartition-55.2-sources.json).

| Finding | Evidence |
| --- | --- |
| Each input gets its own task and BatchPartitioner; normal RR starts at floor(i×M/N) | [Task setup](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L562), [cursor constructor](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L981) |
| RR returns the original batch to one output; hash evaluates rows, groups indices and creates nonempty output fragments | [partition_iter and grouped take](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L1096) |
| Finite normal-mode inputs share one coalescer per output; unbounded/preserve-order paths differ | [Setup](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L466), [shared assembly](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L259) |
| Coalescing target has a half-target bypass optimization; it is not an unconditional output-size cap | [DataFusion wrapper](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/coalesce/mod.rs#L49), [Arrow 59.2.0 rule](https://github.com/apache/arrow-rs/blob/59.2.0/arrow-select/src/coalesce.rs#L444) |
| Output demand starts input-consuming tasks; inputs can read multiple batches before a downstream return | [execute](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L1621), [pull loop](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L2112) |
| Normal output streams poll channels and track completion across all input partitions | [PerPartitionStream](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/mod.rs#L2352) |
| Channels use a shared gate rather than a simple fixed per-output capacity | [Channel design](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/distributor_channels.rs#L20), [gate test](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/repartition/distributor_channels.rs#L521) |

The live [RepartitionExec API](https://docs.rs/datafusion/latest/datafusion/physical_plan/repartition/struct.RepartitionExec.html)
was also consulted and displayed 55.2.0; the manifest above is the reproducible
source reference. The focused native harness confirms both per-input routing
cycles and four coalescing cases (combine, oversized bypass, half-threshold and
buffer-first bypass). It does not validate the illustrative timing or hash IDs.

## Validation and remaining work

1. The local catalog and picker implement operator selection. Embedded lessons use the
   [lesson entry point](../../src/embed/localLessons.tsx).
2. Explicit batch/row IDs and deterministic even/hot fixtures are implemented.
   Headless tests were run failing before implementing the routing model.
3. Headless tests check row-ID multiset conservation; RR per-input start/wrap; unequal input
   lengths and batch sizes; hash key colocation and collisions; one output;
   more outputs than keys; zero-row batches/inputs; invalid zero counts; assembly
   target/bypass/EOF cases; demand, gate/wake, cancellation and error propagation.
4. A pinned Rust reference fixture validates native round-robin routes and
   coalesced contents. JavaScript regression tests compare with that recorded
   output. Full concurrent execution and hash conformance remain future work.
5. Browser checks cover shared playback, settings/reset, focus switching,
   lineage, optional panels, all three input choices with fixed outputs,
   operator switching and mobile. Deterministic PNG references cover routing,
   assembly, skew, three inputs with dense batches,
   mobile, the inspector and normal-motion emergence. Source regressions also run.

Later lessons/settings can add uneven batches, slow consumers with accurate gate
behavior, preserved ordering, range partitioning, memory pressure/spill, and
connected Scan → Repartition → Aggregate plans. They are not first-version switches.

See [TESTING.md](../TESTING.md) for recorded checks and visual-reference handling.
The default UI uses precomputed deterministic traces. Unmounting cancels animation;
the headless lifecycle separately supports demand start, cancellation and failure.
The eager-consumer profile tests the shared channel gate but does not expose a
slow-consumer control or claim to recreate DataFusion's scheduler.
