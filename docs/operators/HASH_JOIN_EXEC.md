# HashJoinExec lesson

Status: standalone lesson with DataFusion WASM results and a separate host-driven model.
ID: `hash-join-exec`. R/S/E/U implemented for the restricted profile; C pending.

## Shared playback · DataFusion 56.0.0

[`prepareHashJoin(plan, stream?)`](../../src/core/hashJoinPlan.ts) accepts
physical `mode`, `type`, probe/output `partitions`, explicit `nullsEqual` and
`build` (left) and `probe` (right) schemas, each with ordered `columns` and one
nullable `key`. Set `keyType: "int32"` for signed 32-bit integers on **both**
sides, or use `"utf8"` (default). No casts or string/number coercion.
Without the two [streams](../../src/core/planStream.ts),
`hashJoinFrame(prepared, time)` returns only the plan, output columns and host
time. Work, rows and completion are unknown. No SQL, planner, fixture assignment,
metrics or private clock is involved.

- Supply complete, bounded, per-partition batches and `endAt` for both edges.
  Row and batch IDs must be unique **within each edge**. No missing cells:
  use explicit NULLs. Payloads are opaque strings, finite numbers or NULL.
  The host owns payload types and nullability checks.
- `projection` lists zero-based positions in output order: build then probe
  for pair joins, retained side only for semi/anti. Omit it for all columns.
  For `[station, name]` and `[station, hour]`, `[3, 0, 1]` returns `hour`,
  build `station`, `name`. On an unmatched probe the build fields are NULL.
  Inputs can share names but the selected names must be distinct in the
  name-keyed model. `[]` preserves row identities with no cells.
- CollectLeft requires one build stream, shared by all probes. Partitioned
  requires one build per probe; matchable keys must be colocated. The model
  rejects observed conflicts but does not certify distribution metadata, hash
  keys into partitions or move rows. The host must supply compatible distributions.
- `start` previews work; `at` commits it. Optional `stream.buildReadyAt`
  gives one index-ready time per build partition, at or after its EOF
  (default: EOF). `snapshot.buildReady` follows those tables. `probeReady[p]`
  means the probe can poll its table and hasn't ended, not that data exists.
  Partitioned probes wait only for their own table; CollectLeft probes all
  wait for table 0.
- With `stream.probeTiming: "poll"` (default), early probe work or EOF is
  invalid. With `"availability"`, upstream batches and EOF can be available
  earlier. An eager consumer starts and commits no earlier than the relevant
  build readiness, draining already available batches in order at that time.
  `snapshot.probe` and `lookups` show only consumed batches and their matches.
  A build with no matchable keys skips probing for Inner and both Semi
  joins; a build with no rows also skips probing for Left and LeftAnti.
  Such outputs end at build readiness with `skippedProbe`, not a consumed EOF.
- Build-side final rows enter the output at local probe EOF, or once at the last
  shared probe EOF (highest partition on a tie, an illustrative choice).
  Pair IDs encode `[leftId, rightId]` with NULL for an absent side. Lineage
  concatenates present sides in that order, falling back to each row's ID.
  Semi/anti joins retain the selected rows, including their IDs and lineage.
  Seeking backward only changes which work and returns are visible.

`stream.outputBatchSize` models `execution.batch_size`. Each output partition
has one internal coalescer for probe results **and** final build rows.
Lookup chunks are bounded by matched pairs before join-type selection, so
outer padding can make a chunk larger than the target. Final build rows
enter in target-sized slices plus a tail. A chunk larger than half the target
bypasses an empty buffer; if the buffer itself exceeds half, flush it first.
Otherwise combine and split at the target. EOF flushes any tail. `buffered`
shows projected rows still inside the join; only `outputs` may feed another
operator. Without a target, each nonempty probe result and build remainder
is a separate illustrative batch, as before.

The model assumes an ordinary in-memory build, no dynamic filter or prefetch
(`execution.hash_join_buffering_capacity = 0`), no residual predicate,
fetch, mark or null-aware join. Extra plan options are rejected. Hash
collisions, physical index choice, native order, worker placement and
execution latency are not modeled.
The letter-key examples share the relational selection rules and batch
assembler, not this schedule. The stations input uses this model directly.

### Internal output coalescing across all tabs

DataFusion 56 reads the [session batch size](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/exec.rs#L1766-L1805)
and [unconditionally constructs a `LimitedBatchCoalescer`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L562-L564)
per join stream. The [execution options](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/common/src/config.rs#L900-L929)
default to `batch_size = 8192` and `coalesce_batches = true`. The latter
does not gate this internal buffer. Neither probe prefetch nor merging
partitions is involved. Omitting the shared model’s optional target above
is an illustrative compatibility profile, not a DataFusion switch.

The lessons use a target of 4 (also try 2). With the default CollectLeft
inputs both partitions hold two matches at 9u. At 11u P0 returns four;
P1 has three pending until its own EOF at 12u. A final build chunk can
share a batch with earlier probe results. The [recorder check](../../tests/core/hashJoinRecording.test.ts)
and locked native 56.0.0 example both returned join batches of 4 and 3
with `coalesce_batches` set to either true or false (CollectLeft, one
partition, inner, target 4, default letter keys). This is evidence for
that run, not a guarantee of a particular interleaving or grouping.

Sources at `7e7ae72a820e2bf87da1205b96639fba334ed2f7` with the
[locked dependencies](../../datafusion-wasm/Cargo.lock):
[partition checks, build futures and projected indices](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/exec.rs#L1647-L1799),
[empty-side policies](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/common/src/join_type.rs#L136-L164),
[build, probe, visited bitmap and last-finisher emission](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/hash_join/stream.rs#L562-L1160),
[coalescer threshold](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs#L44-L55),
[Arrow 60.2.0 bypass](https://docs.rs/arrow-select/60.2.0/src/arrow_select/coalesce.rs.html#708-733)
and [join schema and index selection](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/joins/utils.rs)
(`build_join_schema`, `adjust_indices_by_join_type`, `need_produce_result_in_final`).

[Model tests](../../tests/core/hashJoinPlan.test.ts) verify plan-only state,
rewind, independent partitions, shared finalization and shortcuts. They compare
32 result multisets with DataFusion 56 WASM (both modes, eight types, both
NULL policies; target partitions 2, batch size 3, both
`datafusion.optimizer.hash_join_single_partition_threshold` and its `_rows`
counterpart set to zero for Partitioned, otherwise defaults). The locked
native example with those Partitioned settings and `FULL JOIN ... ON k IS NOT
DISTINCT FROM fk` returned four A pairs, one NULL pair and three unmatched
rows. It swapped physical sides and projected back to SQL column order; these
comparisons validate results, not physical placement or poll times.

The Int32 test also ran in the locked native example and WASM, target
partitions 1, batch size 4, otherwise defaults. `SELECT qty, k, city FROM l
JOIN r ON k = fk` produced CollectLeft Inner with embedded `[3, 0, 1]`.
After the two-row build, probe sizes `1, 2, 1, 3, 1` produced `4` after
probe batch three, `3` on batch four and `1` at probe EOF. This checks
packing in that case, not a general guarantee of identical native batches.

### Partitioned · Stations and rides

Open **Basic operators → Hash join → Partitioned → Input data → Stations and rides** or
`/?lesson=hash-join-exec&example=stations`. This [example](../../src/ui/lessons/hashJoin/StationJoin.tsx)
matches rides to station names. Coalescing is internal to the join, not
another execution mode or a separate operator. It uses the shared DataFusion
56 model above, with a [synthetic schedule](../../src/core/stationExamples.ts),
not a WASM recording. Letter keys in all three tabs use the teaching model below.

The Partitioned Inner join matches Int32 `station = ref`. Projection `[3, 1]`
returns `hour, name`; disable it to see both keys and payloads. With the
default two partitions the build inputs end at 2u and 6u. Their indexes
become ready at 3u and 7u. Probe previews show pending batches, not reads.
P0 buffers two projected rows at 3u, returns four at 5u, misses ref 9 at
7u, and flushes one row at EOF (11u). P1 returns four at 11u and ends at
13u. Try a target of 2 or just P0. The same detailed and compact diagrams
show the build tables on the left and probes on the right. Each input tile
is a whole batch. Select a table to inspect its index, a probe to compare
buffered matches with returned rows, or an output heading for all rows
returned by that partition.

All eight combinations of one/two partitions, target 2/4 and projection
on/off matched the locked native 56.0.0 result multisets (5 or 9 rows).
The native example used matching session partition and batch targets,
otherwise defaults, the same memory inputs, and `SELECT hour, name` or
`SELECT station, name, ref, hour` from `l JOIN r ON station = ref`. This
checks values, not optimizer choices, physical placement or readiness times.

## Original teaching model · evidence and native choices

Apache DataFusion **55.2.0**, commit `500744d5c25499055e3b2ca46b022bc425989203`,
Arrow 59.2.0, upstream Cargo.lock.
[HashJoinExec](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/hash_join/exec.rs)
defines constructor, distribution, schema and shared build state;
[HashJoinStream](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/hash_join/stream.rs)
waits for build, probes and emits post-probe build-side rows. See
[original source manifest](../research/operators-55.2-sources.json) and the
[expanded hash-join audit](../research/hash-join-55.2-sources.json). The latter also
pins `shared_bounds.rs`, `inlist_builder.rs`, `partitioned_hash_eval.rs`,
`common/src/join_type.rs`, and configuration definitions. A renderer's geometry
informs layout only; it is not evidence for execution semantics.

| Native choice | Implemented profile / remaining work |
| --- | --- |
| Partitioned | Build left partition p, then probe right p; fixture colocates equal keys on both sides |
| CollectLeft | One left input partition, one shared table, multiple right partitions; build remainder once after all probes |
| Auto | Planning choice; rejected as an execution mode in this model |
| Inner, Left, Right, Full | Matching pairs and appropriate unmatched rows with NULL padding |
| Left/Right Semi and Anti | Selected-side schema only; each selected row emitted once if qualified |
| Null equality | Ordinary NULL-not-equal and explicit NULL-equals-NULL supported |
| Null-aware anti join | Deferred; SQL NOT IN semantics are not the ordinary anti join plus null equality |
| Join filter, projection, fetch | Native capabilities; not exposed/evaluated here |
| Dynamic filter pushdown | Separate tab: TRUE placeholder, complete-build barrier, IN-list or hash membership, upstream row filtering, type eligibility and NULL preservation |
| Perfect-hash paths, range bounds | Native optimizations/coordination; not simulated |
| Batch size, output coalescing, fetch | The teaching trace models the 56.0.0 coalescer above; it does not implement fetch or claim measured batch order |
| Memory, spill, empty-build shortcuts | Build batches and index reserve memory; this ample-memory model has no byte estimates, spill, allocation path or native empty-build shortcut |
| Ordering | Native probe-order property is type-dependent (Inner, Right, RightSemi, RightAnti and RightMark); no general sorted/global-order claim, and no schedule/order equivalence claim here |
| Boundedness, emission, equivalences | Native properties derive from children, type and projection. This finite lesson uses complete bounded build inputs and finalizes after finite probe EOF; unbounded variants are unsupported |
| Input swapping | The optimizer may swap inputs/types before distribution/filter construction; physical left remains build. The lesson uses fixed physical sides, not SQL-side/original-plan placement |
| Other join algorithms | Separate execution nodes, not switchable HashJoin modes |

Equal partition counts alone do not make a partitioned join correct. Matching
keys must be colocated under compatible distribution on both inputs; compatible
range placement is possible too. The model generates valid inputs and does not
claim arbitrary imported partitions have been validated. It uses a declared
key-to-partition assignment, not DataFusion's exact hash bits.

In both modes, N physical probe partitions mean N output streams, including
empty streams. [Output partitioning](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/utils.rs#L1894-L1942)
can retain left or right partitioning or only its count. In Partitioned mode
[execution requires equal input counts](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/hash_join/exec.rs#L1423-L1437).
The count is not a promise of balanced work, hash distribution or final SQL
result partitioning after downstream operators.

## What runs in the browser for letter keys

The [lesson adapter](../../src/core/hashJoinRecording.ts) executes SQL against
the [pinned DataFusion WASM build](../../datafusion-wasm/README.md). It submits
the original fixture rows, including those a teaching filter would drop.
Both layouts use one query over both inputs with `targetPartitions` set to
the selected partition count and `batchSize` set to the chosen target. For Partitioned with more
than one partition the lesson requests zero single-partition thresholds. The optimizer can swap sides or pick a different
mode. Distinct `l`/`r` field prefixes preserve both payloads in the recorder's
name-keyed JSON, including before a final projection.

Root result batches provide IDs, keys and values. IDs distinguish duplicate
matches and do not appear in the lesson's output schema. The adapter checks
the returned identities, multiplicities and payloads against the model and
reports discrepancies instead of silently substituting synthetic results.
It reveals the SQL rows on the [model's timeline](../../src/core/hashJoin.ts).
In **Teaching steps**, indexing, the last lookup, partition progress, filtering
and batch grouping are illustrations, not recorded WASM events. Compact and
detailed views use the same clock and results. **DataFusion replay** switches
to the physical plan from that same query, including actual input and output
batches per partition. Changing timelines resets playback, not the query.
The mode, partition assignment and event order need not match the teaching trace.
Replay uses the same build
tables, probe partitions and output arrows as the teaching view.

## Settings and execution

Three teaching tabs: **CollectLeft**, **Partitioned**, and **Dynamic filtering**.
The UI starts with CollectLeft, Inner, two probe partitions, duplicate A keys,
no NULL keys and no active filter. The headless `DEFAULT_JOIN` retains its
Partitioned default for existing scenarios. Left keys A/A/B/C and right keys
A/A/A/B/D produce **seven** inner rows:
six A pairs plus one B pair. Without a filter, R5 probes D and returns no
rows. With a consumed filter it is rejected upstream. Build/probe intervals
default to 1/2 synthetic units respectively. Each probe interval splits into
a pull and a lookup, with any results pushed into the buffer at the interval end.
Controls expose 1–3 partitions and the eight join types. Duplicates, NULL rows,
null equality and intervals 1/2/4 are under **Input & timing**. The dynamic tab
also chooses layout mode, filter strategy/off, and whether the probe source
consumes the filter. Scenario intervals are not native performance knobs.
Settings immediately replace the run and pause at zero without remounting the
controls. Removing NULL inputs also clears NULL equality. The consumer toggle
appears only for an enabled filter and eligible join type. **Default example**
restores the selected tab's defaults and returns to teaching steps.

The **Dynamic filtering** tab uses a larger probe fixture with interleaved
misses: A/E/A/B/D/F/A/H by default. The same eight source rows go to WASM
with pushdown on or off. In the teaching trace, P0 sends three A rows and
rejects E; P1 sends B and rejects D, F and H. Four rows reach the inner join
instead of eight; the seven output pairs are identical for both settings.
The other tabs keep the original five-row probe fixture.

The left input is collected completely into retained payload rows. Native
`collect_left_input` then constructs its index (or supported perfect-hash array
path); the lesson shows a separate key-indexing pass after left EOF. Logical
key groups point to retained row identities, including duplicates. They are not
physical hash buckets. Half-unit indexing steps are teaching timing. Ordinary
NULL keys remain in retained payload but supply no matching index entry.

Left builds before right probes *for the relevant table*. Without an active
dynamic filter, a small partition can
probe and produce output while another partition is still building. CollectLeft
instead shares one completed build via the common dependency. Duplicate matches
multiply output; semi/anti joins do not multiply the selected rows. Outer joins
keep unmatched rows from the chosen sides. Build-side visited state supports final
unmatched/semi/anti output; CollectLeft emits that remainder once after every probe
partition finishes. Probe partition scheduling and the identity of the native last
finisher are not deterministic contracts.

The model exposes collection/EOF/index/build-ready, probe/buffer/end/output
events and tables, logical indexes, last lookups and visited state. Several
synthetic probe rows may contribute to one returned batch. Relational outputs are compared
as multisets. Both synthetic inputs have nullable Utf8 key and non-null Int64 value.
Payloads are 10,20,… on the left and 100,200,… on the right. L/R IDs are diagnostic
row labels. Pair-producing outputs retain **both** keys and payloads:
`l.key, l.value, r.key, r.value`; absent outer sides are NULL padded. Semi/anti
outputs expose only the retained side. No arbitrary expressions, non-equi joins,
empty-side control, spill or memory limits are modeled.
Cancellation/failure clears pending work and build state. Ample-memory counters
are illustrative row counts; bytes, peak memory and native durations remain unknown.

## Dynamic-filter contract

The source-backed profile assumes ample memory, one equality key, compatible
prepared partitions, no residual join filter, no projection/fetch, ordinary
anti semantics and `execution.hash_join_buffering_capacity = 0`. The probe source
is a **teaching row-filter consumer**, not a file-scan simulation. Filter-off
and unconsumed cases do not create a build accumulator/barrier.

- `HashJoinExec::create_dynamic_filter` creates a shared TRUE placeholder on
  right-side keys. `allow_join_dynamic_filter_pushdown` gates activation;
  execution also checks for a matching expression consumer in the probe subtree.
- In this eight-type profile, Inner, Left, LeftSemi, RightSemi and ordinary LeftAnti
  allow pruning impossible probe matches. Right, Full and RightAnti must preserve
  unmatched probe rows; a requested filter is visibly inactive and drops nothing.
  Native null-aware anti has additional nullable-build restrictions and is unsupported.
- `HashJoinStream::transition_after_build_collected` reports build information.
  Its [WaitPartitionBoundsReport](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/hash_join/stream.rs#L610-L653)
  waits until [SharedBuildAccumulator](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/hash_join/shared_bounds.rs#L444-L468) finalizes
  all relevant reports, publishes once and wakes waiters **before probe polling**.
  In Partitioned mode that includes every build partition; CollectLeft reports
  shared build data from output streams. The deterministic model represents the
  latter with one shared-build completion, not a native report/interleaving trace.
- Small builds can use `InListExpr`; larger builds use references to retained
  maps through `HashTableLookupExpr` / partitioned routing. The pinned defaults
  are **128 KiB key-array memory** and **150 distinct values per partition**.
  The tiny IN-list scenario fits these
  defaults; the hash-lookup scenario declares
  `optimizer.hash_join_inlist_pushdown_max_size = 0`. The model does not estimate
  native key-array bytes or reproduce native routing/hashing internals.
- The lesson displays membership over logical groups, assuming no hash collisions
  for the supplied keys. Native hash-only lookup can admit collision false positives;
  equality at the join still rejects them. Native
  code can combine membership with min/max bounds and use compatible hash/range
  routing. With `preserve_file_partitions > 0`, the audited implementation rejects
  partitioned Hash/Hash filtering, while compatible Range inputs can remain safe.
  Those variants are not controls in this lesson.
- Ordinary NULL keys cannot match and may be filtered. NULL-equals-NULL retains
  probe NULLs when the build has NULL. `preserve_probe_nulls` may widen native
  multi-key predicates; only the single-key case is modeled here.
- A passed filter is still a probe, not an output pair: the join finds duplicate
  matches and would apply any residual JoinFilter before recording matched rows.
  DataFusion can also use filters for file/row-group statistics pruning; the lesson
  counts only synthetic rows removed before join input. It builds no Bloom filter,
  estimates no saved I/O, and does not simulate a storage source or optimizer.
- Probe-side BufferExec prefetch could read before the filter is ready and reduce
  pushdown benefit. Capacity zero disables insertion of that native prefetch;
  composing it is outside this first review.

## Presenter and validation

In detailed and compact views, open queues feed one HashJoinExec outline.
Every build queue sits directly below its table on the left; every probe queue
feeds its own column on the right. Solid arrows represent input streams, not
workers. CollectLeft shows one build arrow and N probe arrows. Partitioned
shows N arrows on each side. Both show one output arrow directly above each
probe partition. Queues preview upcoming inputs; only a scheduled pull advances
the front batch. They do not measure buffer occupancy or model backpressure.
Creating a probe stream is distinct from [polling it](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/joins/hash_join/stream.rs#L685-L691).

Dashed links above the partitions show index dependencies. Once the global filter
is published, dashed links below the tables show the relevant keys at each
probe input. The two sides use compatible placement, so the local index keys
are exactly the subset of the published union that can match a given probe
partition. This is an explanation, not independent per-partition publication.
CollectLeft shares the full set. Each dashed arrow ends at the key check between
the source rows and the upward probe arrow. Rows moving up to the join leave
their original slots empty. Dropped rows stay crossed out in place with a
`Drop` label and never animate into the join. Batches, joined rows and table details open on click or
keyboard. The table height is fixed for a scenario, based on its input size;
narrow screens scroll the diagram horizontally without widening the document.
Paused stepping, seek and keyboard inspection provide a nonanimated path.

Runtime-source detail: the pinned `compute_properties` labels LeftSemi emission
Incremental, while `adjust_indices_by_join_type` returns empty intermediate
indices and `need_produce_result_in_final` includes LeftSemi. This lesson follows
the stream/finalization implementation and waits to emit build-side semi rows;
the plan-property label alone is not an observed emission schedule.

Focused failing tests preceded the model. Independent relational-oracle tests
cover all eight types, both modes and both null-equality policies. The pinned
native reference executes **96 cases** (2 modes × 8 types × 2 null policies ×
3 partition counts); all result multisets match, including NULL and duplicate rows.
Model tests additionally assert collection before indexing, duplicate references,
payload shapes and outer NULL padding, independent progress, the filter barrier,
upstream row conservation, safe type eligibility, no-consumer behavior and cleanup.
Both strategies preserve relational multisets across 96 mode/type/null/partition
combinations each. This is a source-backed dynamic-filter model, not newly measured
native pushdown conformance. Existing native fixtures cover the unfiltered identity/key
results, not the new payload columns or filter event timing. Browser checks exercise
controls, exact values, keyboard tabs, pause/seek/motion and mobile containment.
Native timing, batch packing and concurrent last-finisher placement are excluded.
[WASM adapter tests](../../tests/core/hashJoinRecording.test.ts),
[testing guide](../TESTING.md),
[native runner](../../tools/reference/README.md).

Before composition, validate both schemas, compatible key distribution, build
boundedness and downstream nullability. Re-audit if build sharing, finalization,
null semantics or distribution enforcement changes at the selected version.

## Shared presentation and vertical probe partitions

The refinement integrates the shared light/dark surfaces, categorical colors,
RecordBatch glyphs and stage timings from `src/presentation/`. Probe partitions
are parallel columns inside one HashJoinExec. Within each partition, the last
probe row flows upward to logical hash lookup and the output buffer. The
arrow above tracks returned batches and rows. Dashed blue paths express the build-index dependency; amber paths express
probe data flow. A partition's keyboard/click details retain full matching build rows
and actual output schemas/values. Partitioned retains one build table per pair;
CollectLeft retains a single shared table.

One-row input teaching batches make the shared RecordBatch shape explicit without
adding native packing claims. Each modeled output/remainder event has its own
batch envelope and partition. Simultaneous output events are never drawn as one
cross-partition batch. Output headings open the rows returned by that partition;
**Joined rows** shows all partitions. The teaching timeline separates lookup from emission without
changing filter safety or row multiplicities. The same native reference fixtures
and conformance limits continue to apply.
