# Shared presentation rules

Start here when adding or reviewing a lesson.
Appearance and animation belong in `src/presentation/`. Operator contracts,
scheduler times, values, partition ownership, permits and completion stay in core.

## Operator layout and batch flow

Use this checklist with the [operator contract](operators/TEMPLATE.md). The
reference for a partition-preserving stream is [Projection](operators/PROJECTION_EXEC.md#presenter-and-validation).
[Filter](operators/FILTER_EXEC.md) uses the same layout but can change batch
boundaries. Document any operator-specific differences.

1. **One physical operator, one box, one heading.** A partition is a lane,
   not another operator. Put the name and common settings on the outer box.
   Inside, arrange P0, P1, … side by side, each with a labeled work area for
   its own state. Show genuinely shared state once. Separate comparison runs
   or distinct nodes in a connected plan may each have their own box.
2. **Read bottom to top.** Align each upstream input, its work area and
   emitted output on the same vertical axis when the partition is preserved.
   Keep parallel lanes in one row. On narrow screens scroll the whole diagram
   horizontally, keeping the shared title visible. Don't wrap partitions into
   separate cards or scroll input and output independently.
3. **Below: pending inputs.** Put the next batch nearest the lower edge.
   Move the queue upward as the playhead approaches the next consumption
   event. Clip at the edge, remove consumed batches, and count any additional
   upstream batches out of view. An input preview is not work already done.
4. **Inside: explain the work.** Show only the current or explicitly labeled
   latest activity, buffers and decisions the contract supports. Distinguish
   waiting, a batch with no matches, and end of stream. Do not show a passed
   row as returned just because it qualified.
5. **Above: actual output.** Start a batch at the upper edge only on its
   return event. Move it up its own lane, newer batches below older ones.
   Clip history to the viewport; keep returned rows and totals available for
   inspection. Never assume one output per input. Keep the output lane visible
   even when no batch is returned. Use the same batch glyph, partition color,
   column order and row labels on both sides unless the operator changes them.
6. **Honor topology.** A scan can start with files. A repartition can have
   different input and output counts; show the exchange. A join has distinct
   input roles and dependencies. A blocking sort must not emit while reading.
   Neither lane positions nor synchronized animation imply worker placement.
7. **Connected operators, including Full Plans:** show a batch between
   operators only from its return until the downstream consumer accepts it.
   Drive both ends from the same playhead. Show retained rows and buffering
   inside the consumer, not as copies on the connection. On normal completion
   all drained connections must be empty. Keep output history at the final
   result or in the inspector. Distinguish genuinely unrequested inputs after
   an early stop from transfers still in progress. Check stepping, rewind and
   reduced motion at both ends of a transfer.
8. **Polling in Query Plans:** show returned batches and buffer contents.
   Do not animate inferred polls. One returned batch does not establish
   the number or order of `poll_next` calls, especially across exchanges.
   Require a verified poll trace for the same plan and runtime before
   showing individual calls. See [the evidence boundary](PLAN_IMPORT.md#polling-evidence).

Use [OperatorFrame](../src/ui/common/OperatorFrame.tsx) for playback, help and
inspection. [OperatorFlow](../src/ui/common/OperatorFlow.tsx) covers compact
tokens; for batch tables, reuse [batchFlow](../src/presentation/batchFlow.ts)
and [DataBatch](../src/ui/common/DataBatch.tsx). Keep positions a function of
the playhead. Reduced motion shows the same events without spatial travel.

**Review before adding references:** test one and multiple partitions where
supported. Count operator bodies and work areas. Check before/after consumption,
no early output, empty output, final flush, rewind, pause, keyboard inspection,
both themes, reduced motion and narrow embedded layouts. Check the rendered
frames as well as the row and batch assertions.

## Query Plan operator focus

Apply this to every physical node in every layout, including previews and
repeated operators on different branches.

- Use the DataFusion operator name in the overview. Double-click, touch,
  keyboard activation and Inspect must open the same detailed scene. Reuse
  the Basic Operator presenter or its shared parts, with the actual plan's
  inputs, expressions, partition assignments and state. No standalone demo
  data, second clock, or totals-only fallback.
- Use [PlanFocus](../src/ui/fullPlans/PeakFocus.tsx) for Back, the operator
  heading, explanation and Jump to operator. Distinguish repeated names by
  relation, mode or expression. Keep playing or paused while entering,
  switching and leaving focus. Pause for data inspection. Escape closes the
  inspector first, then returns to the plan with keyboard focus restored.
- Fit the operator diagram to its pane by default. Keep zoom independent of
  the overview, other operators and the other Compare pane. Fit operator
  restores automatic sizing. Only the live diagram scales, not its controls,
  inspector or playback. Use the shared operator or hash join scroll surface.
- Pinch over a plan or operator to zoom around the pointer. Keep ordinary
  two-finger scrolling native and leave page zoom alone outside the diagram.
  Pinching the overview turns off Follow flow; pinching an operator does not
  move the overview or change playback.
- Follow rule 7 above at both ends of every connection. Dotted links inside
  a join show which index each probe uses, not additional batch transfers.
- Test the full outline, not just the most interesting node. Check each
  scene, the same batch across adjacent operators, switching while playing,
  rewind and drain. See [the branching test](../tests/browser/joinPreview.spec.ts).
- In [Custom Plans](PLAN_IMPORT.md#physical-trees-v2-inputs), repeated nodes
  use their physical position, not the operator name, as identity. Show
  actual input and output widths separately at exchanges and joins. Display
  column slots as well as names in row inspectors. Keep 64-bit cells exact.
  Use the plan's batch target, label modeled routing, and distinguish
  buffered, ready and returned rows. [Check the join](../tests/browser/customPlans.spec.ts)
  at first match, first return, completion and rewind.

## Color roles

[`theme.css`](../src/presentation/theme.css) owns raw paint values.
[`colors.ts`](../src/presentation/colors.ts) exposes roles for SVG/TypeScript;
HTML uses the same CSS variables. Do not add local colors or duplicate palettes
in presenters. A focused test enforces that boundary.

| Area / meaning | Role |
| --- | --- |
| Page and lesson card | `--page`, `--surface` |
| Every operator body | `--operator-surface`, `--operator-border` |
| Tables, queues, vectors and processing nodes | `--activity-surface` |
| Input/output tracks, with optional data-identity tints | `--lane` |
| Every RecordBatch envelope | `--batch-surface`, `--batch-border` |
| Folded file outline | `--file-border` |
| Stable data identities from input through output | `DATA_COLORS`, `KEY_COLORS`, `PARTITION_COLORS` |
| Primary/secondary text, including small captions | `--ink`, `--muted` |
| Dependencies and active paths | `--edge` or data identity |
| Focus and selection | `--accent*` |
| Waiting and pressure | `--warning*` |
| Transfers and released permits | `--success*` |
| Computed expressions | `--computed*` |
| Failures and incomplete stops | `--danger*` |

Normal operator/work surfaces are opaque. State tints are deliberate exceptions
for selection, waiting, transfers and pressure. A data shade or fading token is
not a container background. SVG rectangles identify neutral roles with
`data-surface="operator"` or `"activity"`; state-tinted areas use their state.

The page follows the system light/dark preference automatically. CSS
[`color-scheme`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/color-scheme)
also adapts native controls; `light-dark()` selects the palette alternative.
Hosts can set `data-theme="light"` or `data-theme="dark"` on a container/root,
or override semantic variables there. Remove the override to follow the system.
Painting an unrelated ancestor background cannot reliably communicate theme
intent; use this explicit contract. Theme changes do not restart a run.

Filled categorical tiles keep their identity across themes and use `COLORS.onData`
for labels. Colored text uses `dataInk(color)` for adaptive identity ink.
Shaded file/group data use `shadedDataAppearance` to choose black/white label ink
from sRGB luminance rather than rank. Keep IDs, keys, outlines and descriptions;
color must supplement their meaning.

Palette tests check text at **4.5:1** against shared surfaces and meaningful
operator outlines at **3:1**, following
[WCAG text contrast](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum)
and [non-text contrast](https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast).
These checks are not a complete accessibility audit of every scene/state.

## Data shapes

[`DataGlyphs.tsx`](../src/ui/common/DataGlyphs.tsx) supplies `FileGlyph` and
`RecordBatchFrame`; [`dataGlyphs.ts`](../src/presentation/dataGlyphs.ts) owns their
shared geometry and file identity mapping. Files have a folded corner.
RecordBatches have a flat envelope and optional identity band.

Use one [inspection hint](../src/ui/common/Inspection.tsx) above each simulation.
[`DataBatch` and `RowBatch`](../src/ui/common/DataBatch.tsx) include a magnifier,
tooltip and keyboard handling. For a custom SVG target, pair `InspectMark` with
[`inspectAction`](../src/ui/common/inspectAction.ts), a label and a title. Mark
only the region that opens details, never an inert buffer or every cell inside
one button. Click, tap, Enter and Space open details. In the plan overview,
clicking the operator body selects it; its magnifier opens it directly.

Cells carry existing key/partition shades. A solid envelope groups one modeled
batch, including round-robin routing; individual hash-routing rows have no batch
envelope. Dashed envelopes identify
unfinished assembly or merge fragments. Data colors do not measure memory, time
or native allocation. File inputs in Scan use `fileDataColor` where
there is no more specific partition/key palette.

The [pinned DataFusion audit](research/DATA_REPRESENTATION.md) distinguishes source
input variants, provider planning, RecordBatch streams and illustrative packing.
Memory scans start with assigned batches, not file glyphs. Keep the solid left
band on both inputs and returns. Use the supplied partition color when lineage
is known and a neutral band when it is unknown, including plan-only slots.
Filter, unordered Repartition and detailed HashJoin share the
[output buffer](../src/ui/common/OutputBuffer.tsx). **Buffered · n / target**
counts rows held for assembly. In a plan-only memory scan, Filter shows
the assumed percentage of a batch instead of unknown row counts.
A dashed outline means rows are held. Filter
and HashJoin have a buffer per stream; Repartition shares each output buffer
across senders. Ready batches are no longer assembling, but only returned
batches count as output. This is not a separate BufferExec queue.

All three HashJoin tabs show the buffer inside each probe lane. Only returned
batches move up the output arrow. The letter-key example uses one-row input teaching batches.
**Partitioned → Stations and rides** uses the same
[join diagram](../src/ui/lessons/hashJoin/HashJoinFlow.tsx) with multi-row inputs.
All four `(stationID, time)` orders use the same
[aggregation diagram](../src/ui/lessons/aggregate/AggregateDiagram.tsx).
The grouping key stays visible inside AggregateExec. Input batches show
`stationID` and `time` under fixed headers; output adds `count`. Each partition
has its own hue and each pair keeps its shade across views. A station boundary
may return several batches together.
Counters update at the event; travel is staggered so the batches stay legible.

## Animation timing

[`motion.ts`](../src/presentation/motion.ts) owns profiles in display units.
At **1×**, every lesson advances **one unit per second**. The speed menu scales
the whole playhead. Scan's former 1.25 multiplier has been removed. Pause, seek,
event stepping and reduced motion retain their existing roles.

All Basic Operators default to event navigation. Embedded hosts can set
`showEventNavigation={false}` without resetting the playhead or changing the run.
**Previous event** and **Next event**
step between distinct timestamps. Simultaneous changes stay together.
**Jump to milestone** uses [named stops](../src/core/operatorMilestones.ts)
from the current execution, not animation durations. A match, a ready batch
and a return may coincide or happen separately. Omit unobserved stops.
Between named stops, show the latest visible event and its time. `+N` counts
other kinds of action at that instant. The inspector shares the same selection.
In comparison views, derive stops only from the visible runs. Distinguish
inferred decisions (such as TopK evictions) from recorded batch returns.
For Query Plans, map the stop to the host clock before seeking; a local
timestamp is not a plan checkpoint number.

| Profile | Separate stages and current defaults |
| --- | --- |
| Generic flow | Input approach 1; output flight 1.8 |
| Scan | Read highlight 0.85; output flight 1–2, adapted to batch density |
| Repartition | Input approach 0.9; routing 0.7; input stagger 0.18; output 1.6; sent receipt 0.9 |
| Aggregate | Input hold 0.2, capped by arrivals; update/merge highlight up to 1.2; output 1.8 |
| Filter | Continuous input travel between reads; output emergence 1.8 per returned batch, not per match |
| Projection | Poll illustration up to 1.2; output emergence 0.8; normalized entry/expression/result/fade phases |
| HashJoin | Input approach up to 0.8; index highlight 0.5; lookup flow half the probe interval; match highlight up to 1.8; output flight up to 0.8 |
| Buffer | Enqueue 0.9; dequeue/FIFO shift 0.6; returned receipt 0.9; output flight 1.8 |
| Sort | Generic flow for batches; reorder 0.8, each row moving for 0.4 of it in sorted order |
| Sort Preserving Merge | Approach up to 1 before a recorded input; winning head moves to the shared builder over 0.4; output flight 1.8 on return |
| Coalesce Partitions | Generic flow: approach up to 1 before a recorded read, then move the batch toward the single output over 1. Only returned rows emerge over 1.8, retaining the source color. |
| Local and Global Limit | Approach up to 1 before a read. Label skipped, selected and excluded rows in the lane. Only a recorded return starts the 1.8-unit output flight. Unrequested batches stay below the operator. |

Different stages deserve different timings when they teach different things:
routing should remain visible, output needs readable spacing, and a queue shift
should be shorter than a full flight. Avoid a speed knob for every line.

Some motion follows trace dependencies: Scan files move with read progress,
Buffer input follows fetch readiness and stops under backpressure, and Projection
input interpolates between polls. Highlights stop at the next relevant event.
Producer/consumer intervals, pressure holds and connected-plan arrival dependencies
remain model/scenario settings. Animation timing is not native processing time.

Spatial geometry stays in views. Derive output spacing and playback tails from
the drawing duration, so final batches finish moving. Use consumed events for
state labels and receipts. Retain reduced-motion and paused inspection paths.

## Future lessons and refinements

Reuse surfaces on every partition and the existing data/state roles. New roles
need both theme alternatives and contrast checks. Add a motion stage only with a
concrete consumer; preserve dependencies, output tails and row conservation.
Review both themes, mobile, optional panels, and active/waiting/failure states.
Run behavior and visual suites sequentially, inspect intentional image changes,
then run visual checks without update flags.

HashJoin adopts these roles, glyphs and timing profiles.
Its probe partitions use tall parallel lanes with data flowing upward. Dashed blue
paths show build-index dependencies; amber paths show probe data. Each probe lane
keeps its own output arrow, running total and inspector even on a miss. Joined
rows remain available by partition outside the diagram. Dynamic-filter links
end at the input key check. Rejected source rows stay crossed out there and
never move up a probe arrow.

HashJoin uses one simulation timeline. Switching between compact and detailed
views preserves the playhead, pending rows and returned batches. The output
arrow starts at the event that increments the returned-row counter.
