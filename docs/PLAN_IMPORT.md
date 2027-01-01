# Bring your own DataFusion physical plan

**Experimental Query Plans embed (`CustomPlanSimulation`).** This player
is separate from the [two curated lessons](FULL_PLANS.md) and the standalone
lesson picker. It requires a host with Query Engine and the strict parser.
Start with bounded, single-node DataFusion 56 plans. Success means a new
combination of supported operators works without new code for that query.

## Intended user experience

1. **First priority: Query Engine → Run, Explain or Explain Analyze → Simulate.**
   Put **Simulate plan** next to **Visualize plan** on the completed result. Open
   that exact physical plan with the selected built-in dataset, layout and
   submitted settings. Never read a newer editor draft, replan, rerun SQL
   or switch to a preset. Keep **Open plan lesson** as the separate
   no-execution shortcut to the curated walkthroughs.
2. **Simulator → Import plan.** Paste or upload a text plan locally. Preview
   the physical tree and review missing data assumptions. Start with
   deterministic synthetic inputs. Let the user change those inputs, not the
   supplied physical tree. No SQL execution, file fetching, automatic sharing
   or persisted plan text. File names in a plan are labels, not resources.

Both entries use the same validator, models, playback and inspection UI.
Default to one plan. Keep imported runs independent of the lesson picker.
Pause when hidden; returning restores the playhead, viewport and focus.
Starting another simulation is an explicit action, not a side effect of
switching tools. Preserve the existing [sample API](../src/fullPlans/contract.ts).

Always distinguish **input data** from **execution**. Even with exact inputs,
the schedule is illustrative. For Analyze say: “Simulating the physical plan.
Execution metrics are not used for playback.” Never call it a replay.

## Current implementation

The [import boundary](../src/planImport/importPlan.ts) accepts a strict
parser function. The host supplies it; never substitute the tolerant display
parser. [Structural types](../src/planImport/contract.ts) describe the
required subset of both APIs. No sibling checkout, engine package or parser
is needed to build Simulator. The [React entry](../src/embed/customPlans.tsx)
accepts inputs from a host. The text import workflow is still future work.

The host request stays at version 1. Query Engine's separate
`simulationInputs.version` selects the binding profile: use **2** for
[physical trees](#physical-trees-v2-inputs), **1** for the original unary
profile below. Neither path executes SQL or consumes a metrics trace.

### Building and verifying the Query Plans player

From a clean committed checkout with the pinned Node version and `npm ci`,
run `npm run build:custom-plans`. The [builder](../tools/build-custom-plans.mjs)
exports one React module and its [host declaration](../tools/custom-plans.d.ts),
not a standalone app. Each build creates a new ignored review directory.
Give the host the printed bundle directory, commit ID and SHA-256 of
`SHA256SUMS`. Verify the inventory digest, every listed file and `REVISION`
before loading the candidate. A commit ID is required; do not substitute a
mutable preview label. Use HTTPS or loopback for Web Crypto.

For a release, build from the merged revision. Attach `SHA256SUMS` and the
five files it lists (`custom-plans.js`, `custom-plans.d.ts`, `LICENSE`,
`NOTICE`, `REVISION`) as individual assets under `custom-plans-<full commit>`.
Pin the inventory digest independently. Download into a clean directory,
compare the digest and revision to the reviewed pins, then run
`shasum -a 256 -c SHA256SUMS`. Keep the license and notice with the player.
This package does not replace the separate `query-plans-*` lesson archives.

The host owns React 18, Query Engine, the strict parser and navigation.
Show introductory guidance when no simulation is available. Keep one current
plan mounted in memory. Pass `onNewPlan` to show **New plan in Query Engine**;
the callback opens the editor without submitting SQL or clearing the simulation.
The embed renders **SQL & settings** itself. Do not duplicate it in the host.
It shows the completed run's `request.sql` and `physicalPlan` (Run or Explain) or
`measuredPlan` (Analyze), plus source layout, planned scans and settings for
validated plans. Neither the editor draft nor measured text is a playback
input. Do not persist run objects in URLs or browser history.

### Original unary profile (V1 inputs)

- `inspectPhysicalPlan(text, parse)` preserves the physical child paths
  and source spans in root-first order. A supported outline still needs
  inputs. A failed parse never produces a partial tree. Unsupported
  semantics leave a successfully parsed tree available for inspection.
- `importQueryPlan(completed, resolved, parse)` accepts the **trusted
  in-memory** result of resolving that completed submission. It checks
  identity, settings, scan assignments and the exact UTF-8 plan fingerprint
  (including any final newline, via Web Crypto). This is not a decoder for
  user-supplied JSON. The source resolver owns dataset integrity; matching
  metadata alone cannot authenticate arbitrary cell values.
- `ready` means the plan is bound, not executed. The result contains actual
  physical partitions, assigned source batches with projected rows, and
  typed steps in child-to-parent order. It has no private clock, engine
  handle or SQL dependency. A returned batch is **not** inferred from an
  assignment.
- [prepareUnaryPlan](../src/core/unaryPlan.ts) takes a bound plan, not SQL
  or plan text. Each lane models dependencies between returned batches.
  Partitions can be at different stages. Only returned batches move up.
- For these finite synchronous chains, first compute dependencies with the
  shared operators using input ordinals, then resolve them to teaching times
  from the result consumer. [Projection](operators/PROJECTION_EXEC.md)
  maps one input batch at a time. A [Filter](operators/FILTER_EXEC.md) can
  consume multiple inputs before returning a batch, or have another batch
  ready without more input. Its last flush on input EOF is a batch,
  not output EOF. The scan reads each assignment once and splits it
  independently at the batch target (see `BatchSplitStream` below).
- Try **First match** at 2 / 2 in the first acceptance case: P0 has one
  match buffered and needs more input. At the same playhead P1
  returns two matches to Projection. **First partition finished** appears
  when one result lane ends before the others.
- `unaryFrame(run, time)` seeks all three Basic Operator models and the
  result collector together. A batch is in transit from return until
  acceptance, then the consumer works until commit. Buffered matches and
  previews never cross an edge. `run.stops` groups equal times for stepping in
  either direction. These times are teaching units, not engine measurements.
- Scope: versioned default-layout inputs, DataFusion 56.0.0. Eligibility
  follows capabilities, not dataset names. Tested with Tiny shop v1. One unordered
  `DataSourceExec` with unknown distribution and no fetch, Int32 and Utf8
  fields, nullable Int32 `FilterExec` (`>=`, `>`, `=`, `<`, `IS NULL`),
  and `ProjectionExec` column slots with simple names and optional aliases.
  A filter's embedded `projection` is not a separate `ProjectionExec` and
  is rejected. No casts, compound predicates, wrappers or guessed defaults.
- Import limits: 1,048,576 UTF-16 units, 512 nodes, depth 64 (root 0),
  1–4 physical partitions, up to 64 batches each, 100,000 source rows and
  1,000,000 source cells. Before scheduling, bound scan slices × stages
  to 100,000 and input rows × sum of stage output widths to 2,000,000.
  Reject oversized playback without discarding a safely parsed tree.
  These are Simulator limits, not DataFusion limits.

Run `node --test tests/core/{planImport,unaryPlan}.test.ts` with Node 24. The tests
use explicit parser outputs and synthetic bindings to exercise the boundary.
Packed upstream compatibility is a separate integration check.

## Feasibility evidence

Reference: [published Query Engine alpha.4](../tools/reference/queryEngine.mjs),
DataFusion 56.0.0, built-in Tiny shop v1, optimizer defaults, preview limit
50. Submit each of the following separately via `explain`, `analyze` and
`run` for verification only. Production simulation must not issue these calls.

```sql
SELECT id FROM orders
```

```sql
SELECT amount FROM orders
```

At target partitions 1 and batch size 4, both explain as exactly
`DataSourceExec: partitions=1, partition_sizes=[3]`. Their first results are
101 and 40 respectively. **The plan text alone cannot identify scan columns.**
The [public API](https://github.com/NGA-TRAN/plan-query-engine/blob/ca0199aabd916732e2d9e8613491d974c640ad2e/src/core/queryApi.ts)
has a catalog, not a complete scan binding. Orders has eight rows in three
supplied batches `[3, 3, 2]`, but only three preview rows. Do not parse SQL
to guess the physical projection or use a result preview as source data.

### First end-to-end acceptance case

```sql
SELECT id AS order_id, amount FROM orders WHERE amount >= 30
```

```text
ProjectionExec: expr=[id@0 as order_id, amount@1 as amount]
  FilterExec: amount@1 >= 30
    DataSourceExec: partitions=1, partition_sizes=[3]
```

- At 1 / 4 (target partitions / batch size), bind `orders` columns `[0, 3]`
  from the [public fixture](https://github.com/NGA-TRAN/plan-query-engine/blob/ca0199aabd916732e2d9e8613491d974c640ad2e/src/datasets/tinyShop.ts).
  The filter reads **scan output** slot 1, not table slot 1.
- With this explicit test binding, the existing [Filter](operators/FILTER_EXEC.md)
  and [Projection](operators/PROJECTION_EXEC.md) models matched all five
  `(order_id, amount)` pairs: `(101,40)`, `(104,60)`, `(105,30)`, `(107,45)`,
  `(108,50)`. Compare as a multiset. After two inputs, three matches were
  buffered, none returned. The model then returned four rows and flushed one
  at end of input. Rewind restored the three pending matches. Analyze reported
  five output rows and two batches, **not** their sizes or event ordering.
- At 2 / 2 the scan reported two partitions with `[2, 1]` assigned batches.
  At 4 / 1024 it reported **one** partition with `[3]`. Both gave the same
  multiset. Do not substitute target partitions for physical partitions or
  infer which batch went where. A batch of three rows assigned at target
  batch size two can return as two rows then one; see DataFusion 56's
  [BatchSplitStream](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/stream.rs#L646-L722).
- Change alias, column order, predicate and threshold; test no matches, a
  short tail and a plan without Projection. Test a second schema and a
  previously unseen plan without adding query-specific logic.

### Parser findings

The host's [plan-viz](https://github.com/NGA-TRAN/plan_viz) 0.1.35
`ExecutionPlanParser` preserved operator names and depth for all four
[Bike share plans](../src/fullPlans/evidence) (9, 5, 11 and 7 nodes).
In 12 Tiny shop cases, including its six presets, parsed Explain and Analyze
names, depths and properties matched after excluding the separate `metrics`
property. This checks syntax, not operator support or run identity.

The parser is intentionally useful for display but its returned tree alone
is insufficient to authorize simulation. Two top-level scans returned only
the first; repeated `partitions=1, partitions=2` retained only `2`; an indent
jump from level 0 to 3 was accepted. Request opt-in strict parsing with
source spans and diagnostics. If losslessness cannot be established, block
simulation. Never silently skip text, wrappers, flags or child branches.

The Visualizer `simple-filter`, `hash-join` and `join_aggregates` examples
contain explicit `CoalesceBatchesExec`. It is not `CoalescePartitionsExec`
or implicit Filter buffering. Use these as negative tests before adding
verified support. A recognized operator name does not establish support for
every expression, flag, type or DataFusion version.

## Proposed boundaries

**Host.** Plan Visualizer owns the result action, navigation, local file
picker and session lifetime. Reuse the same text entry conventions in
Simulator. The host supplies a separate, versioned import request, not a
`QuerySampleReference` or a new catalog lesson. No Query Engine runtime
dependency in Simulator. Lazy-load the parser outside the simulation core.

**Custom Plans v1 (experimental).** A separate React entry
`CustomPlanSimulation` accepts `request: { version: 1, origin: "query-engine",
completed, resolved, learning? }`, `parsePhysicalPlanStrict`, `navigationRequestId`,
`theme` and `active`. Pass the completed run and its resolution together,
in memory, discarding any obsolete asynchronous response. Do not use the
navigation ID as a React key. Give each explicit Simulate action a fresh
navigation ID; leave it stable on ordinary navigation. Reopening the same
submission and binding preserves state. A new request ID or binding starts
paused at zero, even for identical SQL. Keep one current simulation mounted.
Deactivation pauses; reactivation restores viewport, focus and playhead
without auto-resuming. No persistence across replacement or unmount.

With `simulation.6` or later, select the `listDatasets()` entry matching **both**
`completed.request.dataset.id` and `.version` and pass its `learning` in the
request. The host sorts entries by `learning.order`. Simulator shows the
`description` before playback. Expand **Simulation goal** to see the plan-specific
cue, `focus` and the dataset's broader `objectives`. Omission is supported:
never guess copy from a dataset name or use learning goals to infer behavior.
**SQL & settings** separates original table partitions and batch counts from planned
scan assignments, ordering, target partitions and runtime batch size.

The two intended origins have different evidence:

- **Completed query:** opt in to simulation inputs at submission. On
  Simulate, the host resolves the original completed run, then hands off
  the run identity and self-contained data. Use the resolved **unannotated**
  `physicalPlan` for Run, Explain and Analyze. Keep `measuredPlan` for
  display; never strip it to reconstruct a plan or run a second Explain.
  Validate exact plan bytes, engine build, dataset, layout and settings.
- **Text import:** physical text, selected producer profile, seed and explicit
  teaching assumptions. Keep missing facts unknown until supplied or modeled.
  Never automatically identify a dataset by matching plan text.

**Source resolver.** Query Engine is authoritative for built-in data. Use
an optional, versioned companion to the completed result, generated from
the same physical tree. Address each scan by ordered child path from the
root, not table name alone. Include relation identity, physical output
schema in slot order, source column mapping, physical batch assignments and
declared properties. Resolve the original typed source batches on demand,
with nulls and identities preserved. Handle repeated scans independently.
No source rows on initial submission. Once resolved the snapshot must
remain usable after engine disposal; report unavailable bindings explicitly.
Never quietly replace known inputs with synthetic ones.

**Text and semantic validation.** Accept raw indented physical text, not
SQL table envelopes, distributed plans or dumps. Use `plan-viz/parser`
for tree syntax. Keep its representation outside `src/core/`.
Build typed nodes keyed by child path with ordered inputs, options and source
locations. Bind each expression by input slot and type; distinguish aliases
and repeated names. Check arity, partition counts, distribution, ordering,
aggregation states and supported flags against the [operator contracts](operators/README.md).
Do not optimize or add missing nodes. Treat `metrics` as separately scoped
evidence only when unambiguously parsed. Preserve the original text locally.

Return **ready**, **needs input** or **unsupported**, with node, source
location, reason and remedy. Keep a reliable tree inspectable even when
playback is unavailable. Malformed text must not produce a plausible partial
simulation. Enforce input size, nesting, node, partition, row, fan-out and
event budgets before allocating work and during expansion. Stop with a
specific diagnostic on overflow. Never partially display a truncated run as
complete.

**Synthetic inputs.** Generate bounded, seeded batches per physical scan.
Respect printed batch counts, column references, order, key ownership and
join relationships. Expose missing schema/types, row counts and batch target
as assumptions. Later support skew, match frequency and group cardinality
through input generation, never by overriding operator outputs. Reject
inconsistent constraints. Changing assumptions resets only that simulation.

## Execution and display

- Start with bounded, fully consumed unary streams. Adapt the existing
  [stream contract](../src/core/planStream.ts) and prepared operator models,
  not standalone demos. Carry ordered schema, stable batch and row identities,
  lineage, partition and explicit end-of-stream. A scan assignment is not a
  return. Give returned data and end markers to consumers in order; a consumer
  may buffer, return zero or many batches, or flush after its last input.
- Model root demand separately from upstream availability. Precompute a
  deterministic event sequence for supported finite plans. Use stable tie
  ordering and distinguish availability, consumption, state update, return,
  transfer and completion. Use one playhead, independent of animation speed.
  Do not generalize synchronous unary pulls to a join, early limit or bounded
  queue. Require tested pull, cancellation and backpressure rules before
  enabling those combinations. A direct probe waits for local build readiness;
  an independently scheduled exchange can have data available earlier.
- Reuse [planOutline](../src/core/fullPlans/planOutline.ts) for leaf, unary
  and build/probe trees. Compute layout from children and partition widths,
  not Bike share node names. Keep actual operator names, bottom-up flow,
  plan tree, pan/zoom, keyboard/touch and [live Basic Operator focus](PRESENTATION.md#query-plan-operator-focus).
  Overview, details, milestones and batch inspectors derive from the same
  events. Only returned batches cross an edge. Test rewind at every boundary.
- Keep curated teaching annotations separate. Validate both layouts of both
  lessons before migrating anything. Do not treat a summary of `(station,
  hour)` contributions as raw rides for another query.

## Physical trees (V2 inputs)

Request `simulationInputs: { version: 2 }` when submitting Run, Explain or
Explain Analyze. Run requires `simulation.7` or a compatible engine. The
completed Run's original SQL and unannotated `physicalPlan` must match the
resolved request and plan. Preview rows (possibly truncated) are never inputs.
Pass the original completed run and the result of `resolveSimulationInputs`
through the same host API. Keep the payload in memory: Int64 and UInt64 use
`bigint`, including range cuts. The strict parser receives the unannotated
physical plan. Simulator never reads dataset IDs or SQL to choose an operator.

`importPhysicalPlan` checks the completed and resolved manifests, then
[binds](../src/planImport/bindTree.ts) the supplied tree in physical preorder.
Every descriptor must match the operator and child path. Bind columns by
position; projected names can repeat. Validate source type, width, nullability,
batch identity, lane membership and row count before using projected cells.
One to eight physical partitions per operator; this playback budget is not
a DataFusion limit. A larger actual width returns `PARTITION_LIMIT` with the
operator and counts, even if the session target differs. Any printed scan
fetch must match its binding.
For range scans, verify ascending
integer keys (nulls first), the entire within-partition ordering and every
row's cut interval. Equality belongs on the right. Do not redistribute.
When an inner join projects away both equivalent range keys, require unknown
distribution with the original probe width and no ordering on the missing key.

The [operator binder](../src/planImport/physicalOperators.ts) and
[distribution checks](../src/planImport/physicalDistribution.ts) require
supported expressions, modes, schemas and compatible input properties.
The [tree player](../src/core/physical/playback.ts) composes:

- Memory scans, Int32 predicates and column/alias projections. A source
  assignment can yield multiple slices. Only returned batches enter an edge.
  [FilterExec](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/filter.rs#L1722-L1798)
  evaluates the predicate against its child, then keeps the embedded
  projection's columns in slot order. `projection=[]` preserves the number
  of passing rows for e.g. COUNT(*), without inventing a value column.
  Up to 16 flat `AND` terms may compare a nullable Int32 slot with an Int32
  literal (`<`, `<=`, `=`, `>=`, `>`) or test `IS NULL`. Following
  [DataFusion's Kleene AND](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr/src/expressions/binary.rs#L1538-L1562),
  FALSE dominates UNKNOWN and only TRUE survives. This models the decision,
  not the engine's predicate evaluation order. Reject unbound or partial terms.
- Computed `ProjectionExec` columns: an aliased [Int32 → Int64 cast](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr/src/expressions/cast.rs#L571-L599)
  or one signed `+`, `-`, `*` or `/` per output. Bind both operands against
  the immediate child, including explicit widening casts. Require at least
  one typed column; a decimal integer literal must fit that operand width.
  Validate output type and nullability. Only direct slots carry key identity.
  For the Query Engine's default non-ANSI profile, [DataFusion 56 arithmetic](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr/src/expressions/binary.rs#L641-L652)
  propagates NULL, wraps signed sums, differences and products at 32 or 64
  bits, and divides toward zero. Zero divisors and division overflow stop
  playback. Use exact `bigint` intermediates. Reject nested arithmetic in
  one expression, narrowing casts, `TRY_CAST` and non-integer arithmetic.
  Separate physical projections can compute and reuse intermediate columns.
- [Grouped and global aggregates](PHYSICAL_AGGREGATE.md) with verified state slots,
  including Partial → FinalPartitioned and clustered SinglePartitioned.
  `gby=[]` accepts unclustered Partial → gather → Final or Single. An
  optimizer-folded COUNT(*) over `PlaceholderRowExec` has no scan and
  remains outside this profile; never synthesize an aggregate for it.
- [Hash or round-robin exchanges](PHYSICAL_EXCHANGE.md). Hash buckets are
  illustrative, never claimed as DataFusion's assignments.
- [Inner and left hash joins](PHYSICAL_JOIN.md) with shared or partitioned
  builds. A direct probe waits for its index. An exchange can route upstream
  batches earlier and must respect downstream availability on return.
- [Unordered gather](operators/COALESCE_PARTITIONS_EXEC.md), with arrival ties
  broken by input lane, and [local, global and pushed limits](PHYSICAL_LIMIT.md).
  Early termination only covers direct memory sources and bounded gathers.
  An unordered limit can return different row identities on another schedule.
- [Sort and TopK](PHYSICAL_SORT.md) and [ordered merge](PHYSICAL_MERGE.md).
  `SortExec(TopK)` in V2 metadata corresponds to the explicit positional
  `TopK(fetch=N)` on a printed `SortExec`, not a synthesized sort.
  The sorted Bike share plans at target 1 merge ordered partial states.

Eleven standalone operator families now have bounded V2 profiles. `BufferExec`
still needs per-batch Arrow memory charges for its permits. Row count, visible
cell values and target batch size cannot establish those charges.

This is a finite model with ample memory by default. Select
one or all eligible unordered grouped Partials to model early emission
after each nonempty update. The runtime pool is shared; each partition
responds to its own reservation failure. The exercise changes only playback,
does not set a memory limit and is not a broadcast flush. The schedule, aggregate
packing and tie order are illustrative, not a native poll or channel trace.
It gates receivers and serializes returns; it does **not** propagate arbitrary
channel pressure to sender tasks or model spill, general cancellation or
adaptive partial aggregation. A skipped probe stops playback explicitly.
Source limits: 100,000 rows, one million cells and 10,000 scan slices total.
The tree also budgets four million output cells and 100,000 events. Operator
limits may be tighter. Inspectors page large row sets without truncating data.

**Physical argument binding.** Query Engine `simulation.5` supplies
`aggregateArguments` per measure, in the immediate child's schema. Validate
column positions, `Int64(1)` as `1n`, and the supported exact Int32
widenings (SUM → Int64 and AVG → Float64). Reject other casts, computed
arguments, incomplete metadata and inconsistent positions. Merge arguments
must match the producing Partial's `stateFieldIndices` in order, including
both AVG inputs. `count(o.id)` on the `customer-orders` left join binds the
nullable order ID at slot 1, not the non-null customer ID at slot 0. A SQL
qualifier or a Partial **output** slot alone cannot establish that fact.

**Casts can be invisible.** In `simulation.4` at 4/16 on Medium shop,
`COUNT(TRY_CAST(region AS INT))` and `COUNT(region)` both printed as
`count(orders.region)` with identical state types but different results.
`SUM(TRY_CAST(amount AS TINYINT))` also lost the cast. Analyze lacked
logical text. For older V2 payloads without argument bindings only, the
importer rejects aggregate submissions with missing SQL or explicit cast
markers in the original request, even in comments. This conservative veto
does not interpret SQL or prove that implicit casts are absent. Duplicate
names still stop with `AMBIGUOUS_COLUMN` on those older payloads. Prefer
`simulation.5` or later for integration.

**Partition target.** The optimizer target is not a scan override. DataFusion
56 [redistributes whole memory batches](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L143-L159)
and [can decline repartitioning](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L641-L650).
At batch size 16, Medium shop `tier-totals` with targets 1, 2, 3, 4 has
users/orders scan widths 1/4, 2/4, 1/4, 1/4 respectively. Users has only
two source batches and orders already has four partitions. Show the bound
widths and any downstream exchanges; never force either scan to the target.

For Bike share `hourly-peak` (batch size 1,024, `simulation.5`), target 1
on mixed inputs keeps two rides partitions of 40 batches each. Each runs
Partial COUNT before CoalescePartitionsExec gathers both for Final COUNT.
With sorted ranges and target 4 the scan instead supplies 23, 18, 21 and
20 batches in key order. Both Bike share presets return 22 rows in these
two configurations. With `simulation.6`, sorted ranges at target 1 use
SortPreservingMergeExec. At target 4 the sorted join defaults to CollectLeft.
Setting both `hash_join_single_partition_threshold` and
`hash_join_single_partition_threshold_rows` to zero in Query Engine produces
Partitioned without a gather in this example. The simulator never changes modes.

**Playhead and milestones.** V2 work intervals are quantized teaching
units, not measured durations. Scans, routing and aggregation scale with
rows relative to the batch target. Filters charge for all tested rows and
additional retained rows. Probe work considers input and matched pairs.
Projecting whole columns stays a short fixed operation. Computed projections
scale with the input row count. Equal work may
finish simultaneously. Both work dots and transfers follow the same
playhead; reduced motion hides dots. Milestones use actual scheduled
events, combine coincident stops, and omit events that do not occur. A
last join return is not necessarily a tail flush.

## Delivery log and approval gates

Update this list on each handoff with decisions, evidence, remaining limits
and review links. Simulator owns validation, composition, presentation and
end-to-end checks. Coordinate upstream changes independently. Existing
release candidates do not depend on this work.

- **Investigated:** parser behavior, catalog limitations and one manually
  bound comparison above. This is not automatic import.
- **[PR 1 — import and report](https://github.com/NGA-TRAN/plan-simulator/pull/37):** internal validator and binding tests in
  place. Upstream contracts are experimental; no new public embedding API.
- **Local slice 2 — compose and verify:** bounded Scan, Filter and Projection
  chains, independent partition completion, step and rewind. In the local
  integration check (12 Tiny shop queries × three settings × Explain/Analyze),
  42 supported cases matched published alpha.4 schemas and complete result
  multisets after disposal of the resolver. The other 30 stopped explicitly.
  The check validates results and seek consistency, not native timing.
- **Local slice 3 — first user review:** `CustomPlanSimulation` renders
  the live overview, milestones, operator focus and row inspection. The
  [browser fixture](../tests/browser/fixtures/custom-plans.tsx) supplies
  synthetic responses. Run `npm run test:e2e -- customPlans` to exercise
  the host lifecycle and playback. Separately, the packed integration check
  uses real Tiny shop Explain and Analyze responses and the strict parser.
  Validate the same bundle inside Visualizer before any release.
- **Local demand checks:** Query Engine `0.1.0-alpha.4.simulation.2` and
  `plan-viz` `0.1.36-parser.0`, 15 Tiny shop queries including the three
  introductory presets × settings 1/4, 2/2, 2/1, 4/1024 × Explain/Analyze.
  Of 120 submissions, 80 matched the published alpha.4 output schemas and
  multisets; 40 stopped explicitly. Playback rewound exactly after
  engine disposal. At 2/1 the first
  acceptance case returned six scan slices on P0 and two on P1. This checks
  the supplied Tiny shop data, not compatibility with future larger builds.
- **Local V2 assessment** (`0.1.0-alpha.4.simulation.4`, strict parser
  `0.1.36-parser.0`, DataFusion 56.0.0): 50 submissions, Explain and Analyze.
  Compared ordered field lists and complete unordered row multisets with a
  separate Query Engine Run, never an execution inside the importer.
  36 matched and 14 stopped explicitly. Tiny shop 2/2: four presets matched
  both ways; sort, computed projections and unbound sources were rejected.
  Medium shop 4/16: 600 orders in 21 original batches yielded 39 scan
  slices. Region totals had four rows, tier totals three. An unambiguous
  left join counting `o.user_id` matched 48 users in both join modes.
  `customer-orders` stopped at the ambiguous `id` in both modes on this older build. Bike share
  4/1024: both peak queries on both layouts produced 22 rows. Used
  `subset_repartition_threshold=0` and also tested the join with both
  `hash_join_single_partition_threshold` and its `_rows` counterpart zero.
  This checks final results and rewind, not native hash buckets or timing.
- **Additional Medium shop sweep:** 44 Explain comparisons at partitions /
  batch size 1/64, 2/32, 4/16 and 4/8, including repeated settings from
  the V2 assessment. All matched. Cases included a self-join (600 rows),
  an ungrouped left join (604 rows), a zero-row grouped result, AVG by
  region, multiple measures by user, and a filter feeding grouped totals.
  The local host exercised all 69 operator occurrences across ten supported
  plans, both themes, mobile, rewind and a rejected ambiguous plan.
- **Local V2 follow-up (`simulation.5`):** 40/50 baseline comparisons
  matched including the original `customer-orders` with both join strategies
  in Explain and Analyze. The other ten stopped explicitly (sort,
  computed projection or unsupported source). All 44 additional comparisons
  and 48 projected-filter and global comparisons matched. Tested simultaneous
  COUNT(o.id) and COUNT(*) at targets 1–4 in Explain and Analyze: all four
  unmatched customers had counts 0 and 1 respectively, out of 48 customers.
  Filtered global aggregation with no matches returned one row
  `(NULL, NULL, NULL, 0)` for SUM, MAX, AVG and COUNT. The 22 pressure
  variants (including each eligible node separately and together) preserved
  final multisets. These are model checks against independent query results,
  not proof of memory pressure or timing in the original runs.
- **Local `simulation.6`:** 44/50 baseline comparisons matched. Six rejected
  cases were the computed join projection and two unbound sources, each in
  Explain and Analyze. An additional 60 comparisons covered ordering, TopK,
  merged aggregates and limits: 48 matched (including ordered sequences),
  and 12 unordered limit cases checked cardinality, uniqueness and input
  membership instead of assuming a particular subset. No timing claims.
- **Local `simulation.7`:** all 20 catalog presets, both Bike share layouts,
  Run/Explain/Analyze, targets 1, sample default and 8, plus the sorted peak
  join at 6 (`hash_join_single_partition_threshold = 0`). Batch targets
  3/16/1024 for Tiny shop/Medium shop/Bike share. Of 228 cases, 210 matched
  DataFusion schemas and row multisets. Tiny shop's original Join → Project
  returned eight orders with `CAST(amount@2 AS Int64) * 2 as doubled` in
  all nine target/action combinations. The 18 explicit rejections are
  generated series and inline values without source bindings. The
  six-partition join returned 22 rows. Mixed
  long morning rides returned 1,382 trips totaling 118,163 minutes.
- **Future local text import:** reuse the same path with seeded inputs,
  editable assumptions, paste/upload and clear unsupported-plan feedback.
- **Subsequent slices:** validate bounded sender pressure before expanding
  the profile. Extend to buffers and file sources only as supported by native evidence.
  Review browser memory and event budgets before allowing larger plans.

**Deferred:** metrics-constrained simulation and trace replay. Retain provenance
and scope now; follow [the evidence rules](SIMULATION.md) later. A measured
total cannot establish the identity or arrival time of an individual batch.

## Polling evidence

DataFusion 56.0.0 (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`):
[Projection](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/projection.rs#L764-L774)
polls its input once per call. [Filter](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/filter.rs#L1722-L1798)
can drain buffered output first or consume several inputs. With no spill,
[clustered SinglePartitioned](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/aggregates/clustered_single_stream.rs#L293-L397)
can continue reading if no group is complete.

These rules do not establish an execution trace. For multiple root partitions,
[`execute_stream`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/execution_plan.rs#L1811-L1825)
uses [cooperative `select_all` on WASM, independent tasks on native](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce_partitions.rs#L221-L259).
Repartition [runs input tasks](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L578-L622);
an [output channel can return `Pending`](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L2547-L2586)
and be polled again. Neither EXPLAIN text nor matching native results
establishes those calls, retries or their order. Do not infer them.
