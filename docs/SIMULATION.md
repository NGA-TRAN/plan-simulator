# Simulating a physical plan

The same physical plan can support two different questions. These examples
describe the roadmap; see the [operator catalog](operators/README.md) for
current coverage and [AGENTS.md](../AGENTS.md) for contributor rules.
The [physical plan import proposal and delivery log](PLAN_IMPORT.md) tracks
the two entry points: a completed Query Engine plan and local text import.

## Milestone 1: How could this plan execute?

Start with this DataFusion 56 **memory** scan, without execution metrics:

```text
DataSourceExec: partitions=4, partition_sizes=[4, 4, 4, 4]
```

The plan gives four lanes with four [assigned batches each](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/memory.rs#L81-L109).
It does not give row counts, worker placement or poll order. Polling each
open lane once per step illustrates one possible schedule. The sixteen
assigned batches need not yield sixteen returns: [the scan can split output](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/datasource/src/source.rs#L447-L477).

If a fixture also supplies two partitions of eight 1,024-row batches, we can
show both layouts **before execution** and explain why the memory source can
regroup whole batches. That is not an extra `RepartitionExec`. Without the
fixture, start at the four planned lanes. Even with both layouts, don't claim
to know which batches moved where without lineage evidence.

Another plan might assign `[28, 14, 14, 10]` and declare an output ordering.
That is a different scenario. Preserve both facts instead of rebalancing
the lanes or inserting a sort.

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

If observations conflict with the plan, show the mismatch. A fresh native
run can validate the model, but cannot recover the history of a different run.
