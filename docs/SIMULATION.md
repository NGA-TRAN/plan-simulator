# Simulating a physical plan

**Use the plan as given. Explain missing behavior without inventing evidence.**
This is the design standard for new lessons and composed plans, not a claim
that every operator already accepts arbitrary plans or traces. See the
[operator catalog](operators/README.md) for current coverage.

## Milestone 1: How could this plan execute?

Start with the physical plan, even if there are no metrics. Preserve the
operators, edges, input roles, modes, expressions, partitioning and ordering
it specifies. A standalone lesson can supply a small, explicitly defined
plan. A full plan can supply the same facts to the operator. Neither should
ask a fresh optimizer to decide what the supplied plan meant.

For example, consider this DataFusion 56 **memory** scan:

```text
DataSourceExec: partitions=4, partition_sizes=[4, 4, 4, 4]
```

Show four lanes with four assigned batches each. The sixteen batches follow
from the plan. Their row counts, the original dataset layout and the order in
which consumers poll the lanes do not. A lane is not a physical worker.

If a fixture also supplies two partitions of eight 1,024-row batches, we can
show both layouts **before execution** and explain why the memory source can
regroup whole batches. That is not an extra `RepartitionExec`. Without the
fixture, start at the four planned lanes. Even with both layouts, don't claim
to know which batches moved where without lineage evidence.

`partition_sizes` counts [assigned batches for this source](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L81-L109).
It is not a row count or a promise about returned batches: [the scan can split
output](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/source.rs#L447-L477).
Another plan might assign `[28, 14, 14, 10]` and declare an output ordering.
Preserve both facts. Do not balance away the difference or insert a sort.

Use a documented, deterministic model for missing inputs or scheduling where
the operator contract permits it. Label that playback as one possible run.
Changing a teaching assumption must not rewrite the plan. Exploring a different
plan is a separate scenario. An unsupported operator or mode is a visible
boundary, never a pass-through.

## Milestone 2: What happened in this execution?

Enrich the same simulation with evidence for the **same plan and run**.
Match the node, partition, unit and scope before using an observation.
Different parts of one plan may have different levels of detail:

- **Operator metrics.** `EXPLAIN ANALYZE` might establish 16,384 rows in and
  2,048 rows out of a filter. That gives 12.5% overall selectivity, not the
  surviving row IDs or a per-partition percentage.
- **Partition metrics.** Show measured skew where available. Missing lanes
  are unknown, not empty. Counts and durations don't give a poll sequence.
- **Event traces.** Replay recorded polls, pending responses, batches and
  completions in the order established by the trace. Without timestamps,
  playback spacing is still illustrative. Don't turn per-lane order into a
  recorded global timeline.

Constrain the model with compatible evidence. If the evidence conflicts
with the plan or with another observation, expose the mismatch and leave
the affected behavior unresolved. Do not silently replan, discard a
measurement or synthesize events and call the result a replay.

## Review checklist

1. Identify each important fact as **supplied** (input data), **declared**
   (plan or contract), **measured** (observed in this run), **derived**
   (show the inputs), **modeled** (state the assumption), or **unknown**.
   Keep this distinction visible where it affects interpretation.
2. Describe demand, state, dependencies and completion in the
   [operator contract](operators/TEMPLATE.md). Keep parsing and display
   outside the operator semantics. Playback speed must not affect event order.
3. Test the plan without metrics first. Include a case where the plan differs
   from a default, and distinguish missing from zero. When adding evidence,
   test that it constrains only the facts it actually establishes.
4. Validate against [pinned references](../tools/reference/README.md).
   A fresh DataFusion run can check the model. It cannot recover the history
   of someone else's run. Compare unordered results as multisets.
