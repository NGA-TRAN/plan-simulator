# BufferExec lesson

Status: standalone lesson and shared-playhead model, updated December 30, 2026.
ID: `buffer-exec`. R/S/E/U implemented for this profile; C pending.

## Evidence and native choices

Apache DataFusion **55.2.0**, commit `500744d5c25499055e3b2ca46b022bc425989203`,
Arrow 59.2.0, upstream Cargo.lock.
[BufferExec / MemoryBufferedStream](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/buffer.rs)
starts a producer task when `execute` creates the stream. Byte permits apply
**per partition**, based on `RecordBatch::get_array_memory_size()`. The producer
fetches and reserves memory for a batch **before** waiting for queue permits.
Therefore queue capacity does not bound total memory: one fetched batch can wait
outside the queue, and downstream can hold returned batches.

Permits charged are `min(batch_memory, capacity)`. An oversized batch can occupy
the queue alone; it is not rejected merely for exceeding the capacity. Capacity
zero charges zero permits, removing this throttle (memory-pool enforcement still
applies). This differs from the
[hash-join buffering optimizer](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-optimizer/src/hash_join_buffering.rs)
setting `datafusion.execution.hash_join_buffering_capacity = 0`, which skips
buffer insertion. The rule can insert a probe-side
buffer so source work overlaps the join's build phase. Native task errors/panics,
memory-reservation failure and drop/cancellation differ from normal backpressure.
[Pinned manifest](../research/operators-55.2-sources.json).

## Shared playback

[`prepareBuffer(plan, stream?)`](../../src/core/bufferPlan.ts) takes the physical
`partitions` and per-partition `capacity` in bytes. Without a stream it supplies
only plan facts: no queue fill, counts, timing or completion. The model supports
capacities from 0 through `u32::MAX` to avoid a truncating native permit cast.
It does not insert operators or infer schedules from metrics.

The host supplies one [ordered input](../../src/core/planStream.ts) per partition,
including explicit empty partitions. Each batch has a unique ID, rows with
unique IDs, optional lineage and a declared `bytes` size. Byte counts are
nonnegative integers whose sum per partition must be a safe integer. A zero-row
batch is still a batch. All times are finite, nonnegative host playhead units.

- `at` is earliest upstream readiness. An optional `start` previews the next
  fetch only when the producer is free. A held batch blocks later fetches and
  upstream EOF, even past the declared `endAt`.
- `demandAt[p]` lists nondecreasing readiness times for successive downstream
  requests, not repeated polls of the same pending request. An early request
  waits for data. Equal times allow several returns in FIFO order in one frame.
  A short list, including `[]`, leaves any unrequested data in place. An
  optional request after the last batch can wait for EOF.
- `bufferFrame(prepared, time)` includes events through `time` and can rewind.
  `outputs` preserve batch IDs, rows, bytes and partitions; output `at` is the
  return time. Returning a batch releases its permits immediately. A waiting
  producer may need several releases to admit its batch. `inputEnded` means
  the producer saw EOF. `ended` means the partition is drained and EOF is available,
  not necessarily polled. `done` requires all partitions drained. `duration` spans
  supplied input end times and actual returns; it does not force completion.

This is an illustrative schedule of successful finite streams with immediate
resumption, not a runtime replay. It omits task scheduling, errors, cancellation
and memory-pool limits. The same [per-partition execution](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/buffer.rs#L198-L249)
and [eager producer, permit and return steps](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/buffer.rs#L393-L513)
were checked in DataFusion **56.0.0**, revision
`7e7ae72a820e2bf87da1205b96639fba334ed2f7` (source only).
The [model tests](../../tests/core/bufferPlan.test.ts) compare eager reads and
FIFO order with the **55.2.0** [native fixture generator](../../tools/reference/operators.rs#L100-L151):
one partition, default task context, six two-row Int32 batches, and capacities
312, 1 and 0 bytes. The checks do not compare elapsed times.

## Standalone settings and execution

| Control | Kind | Default / supported choices | Effect |
| --- | --- | --- | --- |
| Queue capacity (B) | Native operator setting | 192; 0/32/64/128/192/384 | Queued permit ceiling per partition |
| Bytes per batch | Scenario estimate | 64; 64/128/256 | Changes capacity pressure without changing rows |
| Partitions | Scenario | 1; 1–3 | Independent producer, queue and consumer per partition |
| Producer interval | Scenario timing | 1; 1/2/4 units | Earliest next upstream batch |
| Consumer interval / start | Scenario demand | 4 (1/2/4/6) / 6 (0/3/6/10) units | Delayed polling exposes eager consumption and backpressure |
| Speed, seek, Next event | Display | Paused, 1× | Trace remains unchanged |

Changing a setting immediately replaces the run and pauses at zero, keeping
keyboard focus and playback speed. **Default example** restores the six
scenario controls. The intervals apply only to the standalone example.

Six batches per partition each hold two synthetic rows. FIFO output preserves
schema, row order, partition placement and batch boundaries. Producer polls stop
while a fetched batch waits for permits. Consumer polling releases queued permits;
pending demand receives the next available batch. EOF follows queue drainage.
At time 4 in the default, three batches occupy 192 bytes and a fourth 64-byte
batch waits outside the queue. Total modeled resident bytes are therefore 256.
Cancellation/error drops queue and fetched state and prevents later output.

This model uses declared batch sizes, not measured Arrow allocation footprints.
It omits memory-pool exhaustion, spilling, task panic timing and arbitrary child
plans. A zero-capacity example is finite, so it cannot exhaust an unbounded host
queue. There is no empty-source control. Native memory metrics cannot be inferred
from the displayed queued/in-flight counters or artificial durations.

## Presenter and validation

The operator has one shared heading and separate P0/P1/P2 partitions. Inside each partition,
read bottom to top: **producer / fetched batch → byte permits → FIFO queue →
consumer**. The oldest queued batch is at the top with a distinct outline. Each
token retains its full batch ID and declared bytes; clicking or pressing Enter
opens its row-count/size details without advancing playback. Buffer does not
split, merge, sort or repartition these batches.

The amber producer holds an actual fetched batch outside the queue when permits
are unavailable; upstream batch movement stops while it waits. An input batch
is not rendered as held or queued before the corresponding event. On return,
the consumer identifies the batch and its released permits. A green feedback
path connects that return to available permits, while an admission path explains
the waiting batch entering the queue. Permits may already have been reused in
the same displayed state; the brief **Queued** label identifies that admission.

The meter shows charged permits, separately from queued bytes. The nearby
equation shows queued + held bytes **here**, using declared sizes. It excludes
downstream ownership, upstream allocation and overhead; it is not measured RSS
or a global/native memory metric. Oversized batches show the explicit capped
cost, such as `min(256, 32) = 32 B`. Capacity zero explicitly says **unthrottled**
instead of drawing a full meter. Queue height accommodates the six-batch teaching
dataset; there is no native six-batch queue limit.

**Upstream ended** is distinct from **Stream drained**: input may finish while
queued batches remain. An early consumer can show **Waiting for data** before
the first actual return. Error/cancellation stops and clears held/queued state;
those model paths remain separate from ordinary capacity waiting and have no
new user control. The model's explicit `fail()` is a synthetic terminal stop,
not native error-drain conformance: native input errors/panics are sent through
the FIFO channel after earlier queued data, rather than becoming clean EOF.

Queued rows shift toward the front over 0.6 display units; a newly held batch
enters its clipped area over 0.3. Return/admission cues last at most 0.9. These
are explanations of already-consumed trace events, not extra processing time,
new batches or delayed semaphore changes. Output flights keep their existing
1.8-unit presentation tail. Reduced motion removes interpolation and moving
dots while retaining the same IDs, counts and states. Pending upstream tokens
show declared scenario batches; their approach follows the existing synthetic
fetch schedule, remaining continuous at a fetch boundary.

The [presenter](../../src/ui/lessons/buffer/BufferDiagram.tsx) and React-free
[activity projection](../../src/ui/lessons/buffer/bufferPresentation.ts) consume the existing
trace. `bufferPermitCost` is shared by the machine and usage accounting so the
native capped-charge rule has one implementation. The inspector uses the same
`bufferUsage` selector as the diagram. Mobile columns scroll locally; the guide,
inspector, playback and event stepping remain available. The other standalone
operators' presenters are unchanged.

### Source recheck, November 18, 2026

At the supported 55.2.0 pin, `MemoryBufferedStream::new` (line 399) spawns the
producer immediately. Lines 448–463 reserve memory before acquiring capped
permits; `poll_next` (line 486) shrinks the reservation and drops the owned permit
when returning an item. The loop also observes receiver closure, forwards input
errors and catches poll panics. These runtime paths and the optimizer's
zero-insertion distinction were reread from exact git objects and their hashes
match the existing source manifest.

The public development checkout at commit
`32dd1d2c5caf8563cdfd471ee5cbce77e9031376` was also compared. Its buffering,
permit acquisition and return steps retain the same behavior; changes to limit
propagation and protobuf conversion are outside this lesson. Reproducible
paths, revisions, hashes and links are in the
[Buffer flow source audit](../research/buffer-flow-sources.json). This is a source
audit, not a new native execution or timing observation.

Focused tests first failed without the module, then passed capacity/resumption,
FIFO, oversized/zero-capacity and cancellation/error checks. The actual pinned
native reference records how many batches upstream produces **before the first
downstream poll**, using notifications rather than wall-clock assertions: 4 for
three-batch capacity, 2 for an oversized batch, 6 at zero capacity. All three native
runs return batch identities 1–6 in order. The simulator matches those observations.
Native batch memory is 104 bytes in the generated fixture, independent of the UI's
64-byte teaching default. No native scheduling timings are compared.

See [testing](../TESTING.md), [reference runner](../../tools/reference/README.md)
and [fixture](../../fixtures/operators/datafusion-55.2.json). Composition must connect
actual upstream/downstream demand rather than use these standalone interval knobs.
Re-audit if semaphore accounting, memory reservations or buffering insertion changes.
