# ProjectionExec lesson

Status: standalone lesson and shared-playhead model, updated December 30, 2026.
ID: `projection-exec`. R/S/E/U implemented for the profiles below; C pending.
The user authorized the remaining rollup lessons before composition.

## Supplied physical plans (DataFusion 56)

[`prepareProjection(plan, stream?)`](../../src/core/projectionPlan.ts) takes a
physical partition count, unique input names and ordered expressions. With
only the plan, output names are known but batches, progress and completion
are unknown. It does not parse SQL, run a planner or generate example rows.

The host can supply batches by partition, row IDs, optional lineage and an end
time per partition. Each batch retains its ID unless the host gives an output
ID. `projectionFrame(prepared, time)` follows the host clock in either direction.
An optional `start` previews the work until `at`, when input and output count
together. This interval illustrates one poll; it is not measured compute time.
An empty partition, a zero-row batch and a batch with zero columns are distinct.

Expressions can select, reorder, repeat, rename and omit columns, add or
multiply non-null safe integers, or bin timestamps in fixed seconds. Every
expression reads the original input, never a sibling alias. For example,
`COUNT(*)` can name an upstream column; aliasing it to `trips` does not count
anything here. Missing columns are errors, not NULL values. The host must
resolve ambiguous names and supply typed values for computation. Arbitrary
SQL, type coercion, overflow, pending polls and errors are not modeled here.

DataFusion **56.0.0**, revision `7e7ae72a820e2bf87da1205b96639fba334ed2f7`,
Arrow 60.2.0: [execution uses the same partition](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/projection.rs#L447-L464),
[one upstream poll maps one batch](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-plan/src/projection.rs#L764-L779)
and [the projector preserves row count even with no expressions](https://github.com/apache/datafusion/blob/7e7ae72a820e2bf87da1205b96639fba334ed2f7/datafusion/physical-expr/src/projection.rs#L1018-L1037).

Native and WASM checks of the [synthetic fixture](../../tests/core/projectionPlan.test.ts)
used `SELECT station_id, total AS trips FROM t`, `targetPartitions=4` and
`batchSize=1024`. The scan already omitted `hour`. Projection renamed `total`
and returned one batch per partition with 2, 1, 1 and 1 rows respectively,
including one NULL. The regression compares cells and batch boundaries within
each partition, without assuming global poll order or elapsed time.

## Standalone lesson and earlier native evidence

The interactive examples use DataFusion 56 WASM recordings with illustrative
playback times. The independent fixture model and earlier native checks below
are separate from the host-supplied schedule.

Apache DataFusion **55.2.0**, commit `500744d5c25499055e3b2ca46b022bc425989203`,
locked Arrow 59.2.0. [Source hashes](../research/operators-55.2-sources.json).
[ProjectionExec and ProjectionStream](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-plan/src/projection.rs)
construct a schema from expressions/aliases, execute the same input partition,
and map each successful input batch to one output batch. Pending, errors and EOF
propagate. `ProjectionStream::poll_next` (lines 696–705) polls upstream once,
projects a ready batch and returns the output in the same poll. There is no
internal batch queue, read-ahead or cross-batch accumulation. Expression evaluation
can still allocate arrays and use input/output memory.

[Column::evaluate](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-expr/src/expressions/column.rs#L121-L124)
clones an Arrow array reference for a retained column. The
[expression evaluator](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-expr-common/src/utils.rs#L411-L430)
evaluates expressions sequentially against the original input batch and converts
results to arrays of the batch's row count. The
[Projector](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-expr/src/projection.rs#L910-L971)
assembles those arrays into a batch with a prepared output schema. These are
per-batch operations inside one poll, not separate workers or queue stages.

[BinaryExpr](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/physical-expr/src/expressions/binary.rs)
supports the arithmetic example's small, non-null Int32 operands/results.
[DATE_BIN](https://github.com/apache/datafusion/blob/500744d5c25499055e3b2ca46b022bc425989203/datafusion/functions/src/datetime/date_bin.rs)
is a scalar expression inside ProjectionExec. This lesson restricts bins to fixed
seconds. The model/display uses seconds relative to 2024-01-01 00:00:00 UTC;
native fixtures use Arrow nanosecond timestamps and serialize results as seconds.

Projection preserves encounter order, partition membership and batch boundaries.
Its projection mapping determines downstream ordering/distribution metadata;
computed expressions do not automatically preserve an input key's metadata.
The arithmetic fixture retains a sorted a column. The Date bin fixture includes
boundary/NULL timestamps and repeats for larger inputs, without sorting. A sorted
or unsorted input retains its original row sequence. Projection may also be
embedded in another operator or optimized away in native planning.

## Settings and execution

| Control | Kind | Default / choices | Visible and semantic effect |
| --- | --- | --- | --- |
| Example tabs | Scenario / expression choices | Arithmetic; Date bin | Changes input/output schemas and fixture; resets playback while retaining settings |
| Arithmetic expressions | Fixed expression profile | `a`, `a + b`, `a * b` | Retains a, computes two columns, omits b |
| Date bin expressions | Fixed expression profile | `key`, `date_bin(timestamp)`, `value` | Retains key/value; replaces timestamp with bin start |
| Bin width / origin | Expression arguments; Date bin only | 60 seconds / 0; widths 30/60/120, offsets 0/15 | Changes bin boundaries; NULL remains NULL |
| Partitions / rows per batch | Scenario | 1 / 2; each 1–3 | Independent partitions and retained batch boundaries |
| Input batches per partition | Scenario | 4; 1–12 | Each partition gets this many full batches; partitions scale total work |
| Inspect inside | Display explanation | Closed | Opens one batch's column dependencies, reuse/computation and assembly; pauses playback |
| Projected rows | Display | Closed | Opens all returned rows at current playback position; pauses playback |
| Default example | Scenario reset | Current tab's defaults | Retains selected tab; resets its settings and playback |
| Playback / seek | Display | 1×, paused | No effect on values or semantic event ordering |

Settings take effect immediately and pause playback at zero.
Both examples default to four two-row batches per partition. Input schemas are
illustrative; projection can accept many columns.

Arithmetic's default input/output is:

| a | b | a + b | a * b |
| --- | --- | --- | --- |
| 1 | 2 | 3 | 2 |
| 2 | 4 | 6 | 8 |
| 3 | 1 | 4 | 3 |
| 4 | 3 | 7 | 12 |
| 5 | 0 | 5 | 0 |
| 6 | -2 | 4 | -12 |
| 7 | 2 | 9 | 14 |
| 8 | 4 | 12 | 32 |

For larger inputs a increases through the total row count; b repeats
2, 4, 1, 3, 0, -2. Date bin uses keys A/B/C, values 10/20/30/etc. and the following
repeating timestamps. With default width 60 and origin 0:

| timestamp (s) | date_bin(timestamp) (s) |
| --- | --- |
| -1 | -60 |
| 0 | 0 |
| 59 | 0 |
| 60 | 60 |
| 61 | 60 |
| NULL | NULL |
| 119 | 60 |
| 120 | 120 |

The fixed-second rule is `origin + floor((timestamp - origin) / width) * width`;
NULL stays NULL. Output key/value exactly match each input row. The diagnostic
row ID is lineage, not a data column. Fixture preparation assigns rows round-robin
to partitions while retaining per-partition encounter order; projection itself
does not repartition.

The teaching scheduler supplies one batch per partition every two illustrative
units. Input/output events have the same timestamp and consecutive sequence
numbers, with no held-batch state or processing-delay timer. Cancellation/failure
stops pending work. Output history is retained for simulation inspection.

## Presenter and validation

Both tabs use one Streaming projection card with input/output batch tables.
The Date bin table allocates extra width to the expression header; NULL is shown
explicitly. Multiplication is displayed as `×` for the `*` expression. Upstream
batches move continuously below the operator and clip to the available space,
including partial batches at the edges. Any additional batches are counted.
Emitted batches move into the space above the operator as display history;
older batches gradually leave the viewport as newer ones arrive.

Inside the operator, the original column values follow dependency paths into
the expressions and their output arrays. Both a and b feed addition and
multiplication; retained columns are labeled Reused, expressions Computed.
Date bin uses the same flow for key/timestamp/value, including NULLs. The native
column contract supplies the dependency paths; movement is illustrative.

The lead-in to each input/output timestamp stretches one poll into an animated
explanation using that batch's known fixture values. It does not emit rows early,
introduce a held-batch state or change counters, event times, results or ordering.
Idle paths show column labels, not queued data. Playback/seek drives all motion;
speed changes only display pace. The animation does not measure native compute
duration, allocation or scheduling.

Click/Enter/Space on a batch opens its values; output inspection pairs it with
its original inputs. **Inspect inside** explains one batch in expression order,
then assembles its output. Input arrays used by the selected expression are
highlighted. Output arrays show Reused/Computed badges and actual model values.
Both operands of arithmetic expressions read the original input arrays; DATE_BIN
highlights timestamp and shows width/origin parameters. The last step displays
the assembled output table with unchanged row order/count.

The inspector selects from returned batches, defaulting to the most recent one.
Before the first return it labels its first-batch sample as a preview; this does
not advance playback, emit output or change row counters. Explanation steps are
display controls, not simulation events or native duration measurements. The JS
model retains row records; the inspector groups their values by column to explain
the native Arrow contract. Reused describes native ArrayRef sharing, not a claim
that the JS snapshots share memory. Native schema/property preparation stays an
explanation, not a newly simulated execution phase.

**Projected rows** opens the full returned-row table in the
existing details dialog. It starts with zero returned rows before playback,
shows only emitted rows, and stays closed until requested. Inspect data also
includes the full supplied input. The tabs support arrow keys/Home/End and retain
keyboard focus. Three-partition Date bin expands the card to fit all partitions on
desktop; partitions scroll locally on narrow screens. One shared
ProjectionExec heading represents the operator, with P0/P1/etc. on the next
line above their column flows. The shared heading stays visible while partitions
scroll sideways.

Focused tests first failed on the missing date-bin profile, then passed explicit
boundary/NULL/schema/key/value results, origin shifts, row/batch conservation,
determinism, same-poll output and cancellation/failure. Configurable counts
1/4/12 are exercised across all supported partitions and batch sizes. Browser
checks cover visible values, optional results, tab/playback/default behavior,
keyboard focus and mobile scrolling. Continuous input travel is checked during
playback, pause and across an input/output boundary; edge batches remain partial.
Reviewed visual frames use 3.3 units, inline arithmetic at 1.7 and inline Date bin
at 5.7, with a full Date bin results dialog at 8.5 units.

The pinned native runner covers **36 Projection cases**. Two arithmetic and two
Date bin cases use four two-row batches per partition with 1–2 partitions. Source
observations record zero reads before polling and 1/2/3/4 reads at the four outputs.
Schemas, cells and batch boundaries match per partition. For these four cases,
`Arc::ptr_eq` also checks each returned array against the original batch arrays.
`outputArraySources` records `[a, null, null]` for Arithmetic and
`[key, null, value]` for Date bin. A null entry means a distinct result-array object;
these checks do not measure allocations, total bytes or all underlying buffers. All 34 previous
Projection, 3 Buffer and 96 HashJoin results remain unchanged. Older headless
select/rename, time-bin/reading-alias and zero-column profiles retain their
fixtures and coverage; they are separate from the two current UI examples.

See [validation record](../TESTING.md), [fixture scope](../../fixtures/operators/README.md)
and [reference runner](../../tools/reference/README.md). Arithmetic NULLs/overflow,
arbitrary schemas/expressions, calendar intervals, timezone conversion, fetch,
spill, resource measurements and whole-plan scheduling are outside this lesson.
Composition remains pending: validate field indices/types and propagate the
post-projection schema/properties before feeding a downstream operator.
