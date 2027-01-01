# Bring your own DataFusion physical plan

**First slice: import and compatibility checks.** This is an internal API,
not a new UI or playback engine. The [two curated lessons](FULL_PLANS.md)
remain usable independently.
Start with bounded, single-node DataFusion 56 plans. Success means a new
combination of supported operators works without new code for that query.

## Intended user experience

1. **First priority: Query Engine → Explain or Explain Analyze → Simulate.**
   Put **Simulate** next to **Visualize plan** on the completed result. Open
   that exact physical plan with the selected built-in dataset, layout and
   submitted settings. Never read a newer editor draft, replan, rerun SQL
   or switch to a preset. Keep **Simulate sample plan** as the separate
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
is needed to build Simulator. Neither integration is wired into the app yet.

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
  assignment. Runtime splitting, scheduling and buffer flushes come next.
- Scope: Tiny shop v1, default layout, DataFusion 56.0.0. One unordered
  `DataSourceExec` with unknown distribution and no fetch, Int32 and Utf8
  fields, nullable Int32 `FilterExec` (`>=`, `>`, `=`, `<`, `IS NULL`),
  and `ProjectionExec` column slots with simple names and optional aliases.
  A filter's embedded `projection` is not a separate `ProjectionExec` and
  is rejected. No casts, compound predicates, wrappers or guessed defaults.
- Import limits: 1,048,576 UTF-16 units, 512 nodes, depth 64 (root 0),
  1–4 physical partitions, up to 64 batches each, 100,000 source rows and
  1,000,000 source cells. These are Simulator limits, not DataFusion limits.

Run `node --test tests/core/planImport.test.ts` with Node 24. The tests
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

**Request v1 (for review, not a published API).** Common fields: explicit
navigation ID, origin, exact physical text and producer/version when known.
Use an in-memory request, not a URL. Keep navigation identity separate from
the identity of the submitted query. The two origins have different evidence:

- **Completed query:** opt in to simulation inputs at submission. On
  Simulate, the host resolves the original completed run, then hands off
  the run identity and self-contained data. Use the resolved **unannotated**
  `physicalPlan` for both Explain and Analyze. Keep `measuredPlan` for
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
  Do not generalize eager unary draining to a join, early limit or bounded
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

## Delivery log and approval gates

Update this list on each handoff with decisions, evidence, remaining limits
and review links. Simulator owns validation, composition, presentation and
end-to-end checks. Coordinate upstream changes independently. Existing
release candidates do not depend on this work.

- **Investigated:** parser behavior, catalog limitations and one manually
  bound comparison above. This is not automatic import.
- **PR 1 — import and report:** internal validator and binding tests in
  place. Upstream contracts are experimental; no new public embedding API.
- **Next — PR 2, compose and verify:** compile those nodes into one stream and
  timeline. Verify the Tiny shop cases against the pinned engine without
  metrics first. Include negative and unseen examples. Use a test-only
  resolver until the actual host can supply verified inputs.
- **PR 3 — first user review:** wire the known-dataset entry, live overview,
  focus, controls and inspection. Coordinate Visualizer's separate change.
  Confirm Analyze uses its own plan and no metrics drive playback. Check
  both themes, mobile, keyboard, rewind and return from another tool.
- **PR 4 — local text import:** reuse the same path with seeded inputs,
  editable assumptions, paste/upload and clear unsupported-plan feedback.
- **Subsequent slices:** aggregation and exchange, then branching joins.
  Validate the four Bike share trees, 22-row results and intermediate
  invariants including buffered vs returned matches. Extend to sort, merge,
  limits, buffers and file sources only as supported by native evidence.
  Review browser memory and event budgets before allowing larger plans.

**Deferred:** metrics-constrained simulation and trace replay. Retain provenance
and scope now; follow [the evidence rules](SIMULATION.md) later. A measured
total cannot establish the identity or arrival time of an individual batch.
