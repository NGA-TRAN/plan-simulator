# Working on Plan Simulator

Standalone lessons that simulate DataFusion physical operators. Start with
[README.md](README.md); lessons and their contracts are listed in the
[operator catalog](docs/operators/README.md). Proposals describe intended work;
do not report them as implemented behavior.

## Evidence and semantics

- Simulate the supplied plan without replanning. Use pinned [DataFusion source](https://github.com/apache/datafusion),
  not a renderer. Cite revision, settings and sources in the [contract](docs/operators/TEMPLATE.md).
  Flag unsupported behavior; never invent semantics or silently pass through.
- Label synthetic inputs and illustrative schedules. Respect verified behavior;
  never present a model as a replay. Separate plan facts, measurements,
  deductions and unknowns. Missing is not zero.
- Match evidence to its run and scope; flag conflicts. Don't infer exact timing,
  partition splits or worker placement from aggregate metrics.
- Keep supplied private plans, encoded share links, private source identities and
  implementation mappings in ignored `.local/` files. Public examples need
  synthetic schemas/data/settings and independently specified behavior backed by
  public evidence. Renaming a private implementation is not enough; do not copy
  its code, policies, formats or production constants into this repo.

## Design

- Build and review each operator as a standalone lesson before composing it into
  larger plans, unless the user asks for a specific composition.
- Specify settings and flags as behavior variants, including changes to visible
  structure and parallel work. Distinguish native settings, teaching assumptions
  and display controls.
- Keep operator semantics and the scheduler in `src/core/`, independent of React,
  rendering, browser APIs and plan-text parsing. Appearance belongs in presenters
  and follows [the shared presentation rules](docs/PRESENTATION.md). Review both
  themes when changing presentation.
- In every Query Plan, including previews, [focus every operator](docs/PRESENTATION.md#query-plan-operator-focus)
  with its live Basic Operator view driven by that plan. A totals table or
  standalone demo is not a substitute. Test every physical node in the outline.
- Make runs deterministic from scenario, seed, engine/model versions and scheduler
  policy. Animation speed must not change results or event ordering.

## Validation

- For new simulation behavior or semantic fixes, write a focused failing test
  first.
- Test the plan without metrics first. Validate supported cases against
  [pinned native DataFusion runs](tools/reference/README.md). Compare unordered
  outputs as multisets.
- For presenter changes, look at the rendered result and run the visual suite
  with `npm run test:visual:docker`.
  Reference PNGs are reviewed expectations; never auto-update them to silence a
  failure. See [the testing guide](docs/TESTING.md).
- Run the two browser suites one after the other; they share a test port.
