# Operator contract template

Copy into a new operator document when that operator enters implementation.
Complete unknown fields explicitly; do not turn a research question into an
asserted contract.

## Identity and evidence

- Upstream project, version/commit and dependency lock:
- Source files and important constructor/property/execute/stream methods:
- Native tests or fixture-generation command:
- Printed name, aliases and source type name:
- Progress: R / S / E / U / C (each pending or completed with evidence):
- Supported modes, data types, expressions and configurations:
- Unsupported modes and known approximations:

## Plan and evidence

Follow the [simulation standard](../SIMULATION.md).

- Which supplied inputs and plan fields determine the operator's behavior?
- With no metrics, what can be derived, what is modeled, and what stays unknown?
- Which measurements or traces would replace each assumption, at what scope?
- How are missing, zero and conflicting evidence distinguished and tested?

## User requirements and settings variants

- Detailed requests for this operator and their current scope:
- Learning goals and requested comparisons:

| Control/flag | Kind: native operator / session-runtime / scenario / display | Default and valid combinations | Execution and concurrency effect | Visual effect | Source and acceptance case |
| --- | --- | --- | --- | --- | --- |
| To specify from the active operator's requirements | | | | | |

- Unit of work and limits on overlapping work:
- Baseline, individual setting changes, and meaningful combined cases:
- Open questions and proposed assumptions:

## Execution contract

- Input ports/roles and schemas:
- Required partitioning, ordering and boundedness:
- Output schema, partitioning, ordering and cardinality behavior:
- State per partition/task, shared state and dependencies:
- Demand, buffering, output readiness and completion:
- Cancellation, errors, limits/fetch and empty input:
- Memory/spill behavior modeled or omitted:
- Metric names, units, scopes, aggregation and collection limitations:

## Teaching scenario and UI

Apply the [operator layout and batch flow checklist](../PRESENTATION.md#operator-layout-and-batch-flow).

- Learning question:
- Default small input and expected output:
- User controls and validation:
- Semantic events and explanatory text:
- One outer box per operator: partition work areas and genuinely shared state:
- Pending input below, consumption boundary, returned output above and inspection:
- Input/output lane alignment, narrow-screen scrolling and any topology exceptions:
- Which visible behavior is measured, contractual or illustrative:
- Text-only/reduced-motion and keyboard interaction:

## Validation and integration

- Focused failing tests and expected failure reasons:
- Independent result/invariant checks:
- Native comparison, with ordering and timing comparison rules:
- Generated cases (empty, null, skew, batch boundaries, capacity):
- Composition scenario and invalid-input scenario:
- Visual review artifacts and relevant browser checks:
- Single/multiple partition layouts, batch motion, empty lanes and rewind checks:
- Source/version changes that require re-audit:

Report checks actually run separately from this proposed validation checklist.
