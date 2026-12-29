# Working on Plan Simulator

Standalone lessons that simulate DataFusion physical operators. Start with
[README.md](README.md); lessons and their contracts are listed in the
[operator catalog](docs/operators/README.md). Proposals describe intended work;
do not report them as implemented behavior.

## Evidence and semantics

- Follow the [simulation standard](docs/SIMULATION.md) for standalone and full
  plans. Preserve supplied plan facts; never replan to fill a gap. Test the
  plan without metrics first. Match later observations to their run and scope;
  surface conflicts instead of overriding the plan or the evidence.
- Record the upstream project, version/commit, configuration and source for every
  operator contract, using [the operator template](docs/operators/TEMPLATE.md).
  A plan-viz renderer is evidence about rendering, not execution behavior.
- Distinguish supplied data, measured values, declared contracts, deductions,
  teaching assumptions and unknowns. Zero is different from unknown.
- Do not infer exact timing, partition distributions or worker placement from
  aggregated metrics. Never label generated events as recorded execution.
- Unsupported operators and modes must remain explicit. Do not silently execute
  an unknown operator as a pass-through.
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
- Make runs deterministic from scenario, seed, engine/model versions and scheduler
  policy. Animation speed must not change results or event ordering.

## Validation

- For new simulation behavior or semantic fixes, write a focused failing test
  first.
- Compare supported semantics with pinned native fixtures
  ([harness](tools/reference/README.md)). Compare unordered outputs as multisets.
- For presenter changes, look at the rendered result and run the visual suite
  with `npm run test:visual:docker`.
  Reference PNGs are reviewed expectations; never auto-update them to silence a
  failure. See [the testing guide](docs/TESTING.md).
- Run the two browser suites one after the other; they share a test port.
