# Physical RepartitionExec

[`executeExchange`](../src/core/physical/exchange.ts) models one supplied,
bounded, unordered exchange, with ample memory and **all outputs drained**.
It uses the supplied batch target and partition counts. There is no replanning,
fetch, cancellation, spill, range routing or order-preserving merge.

## Evidence

The [Repartition lesson](operators/REPARTITION_EXEC.md#pinned-source-findings)
lists the pins. In DataFusion **56.0.0** (`7e7ae72a820e2bf87da1205b96639fba334ed2f7`):

- [Input tasks](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L2300-L2337)
  skip empty batches. [RoundRobinBatch](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L1053-L1069)
  starts at `floor(source × outputs / inputs)` per source and
  [routes whole batches, while Hash groups row indices by destination](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L1235-L1281).
- [Ordinary bounded inputs](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L465-L482)
  [share one assembler per destination until its last sender closes](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/repartition/mod.rs#L254-L310).
  [Half the target](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/coalesce/mod.rs#L43-L53)
  is the [Arrow 60.2.0 bypass threshold](https://github.com/apache/arrow-rs/blob/60.2.0/arrow-select/src/coalesce.rs#L708-L733).
  A larger piece can pass through intact, even larger than the target.

The [tests](../tests/core/physicalExchange.test.ts) compare the shared
`BatchRouter` and `BatchAssembler` through this adapter with the existing
[native 55.2 fixture](../fixtures/repartition/datafusion-55.2.json) for
round-robin and scalar assembly. These rules were cross-checked in the 56
and Arrow sources above. Synthetic tests include four outputs with targets
16 and 1,024, not a recording of the sample plans.

## Teaching choices

Hash **destinations are illustrative**. The model hashes the complete ordered
tuple of type names and scalar values (including nulls) with a deterministic
32-bit mixer. Equal tuples with the same output count meet across independent
exchanges even when columns have different names or positions. Distinct keys
can collide. This is not DataFusion's hash implementation or bucket assignment.

Routes commit one transfer plus one work interval after departure, with ties
broken by source lane then batch order. A route update refers to the original
source batch. A separate destination update snapshots the shared assembly
buffer, excluding completed batches awaiting departure. The last sender closes
one transfer after the latest upstream end, including empty sources. Only then
can a residual tail leave assembly. Each lane serializes departures one stride
apart, respecting downstream availability. These are illustrative times and
interleavings, not a model of native channel backpressure or worker placement.

Trace limits are local safeguards, not engine settings: 1–8 lanes per side,
100,000 rows, 8,192 input and 8,192 output batches, 8,192 rows per input batch
or target, and one million retained buffer row references. Hash keys have at
most 16 slots, 128 characters per type name, 4,096 per string and 16 million
encoded UTF-16 units across the run. Excessive shapes fail without truncation.
