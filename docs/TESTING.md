# Testing a lesson

Follow the [setup instructions](../README.md#run-locally) first. Run
`npm run ci:local` from the repository root with Docker running. It checks
Rust formatting and Clippy, builds the locked WASM recorder, verifies the
[WASM notice inventory](../tools/wasm-notices/README.md), then runs the JS
checks and both browser suites in the pinned Playwright image.

GitHub Actions runs the same command on pull requests to `main` and pushes
to `main`. The required check is **Plan Simulator CI**. For a draft opened
before CI was added, marking it ready for review or pushing a new commit
triggers the check. If the branch is missing the workflow, update it from
`main` first.

## Focused checks

```sh
npm run format:check
npm run lint
npm test
npm run build
```

`npm run build` includes TypeScript checking. To focus on one test file,
run e.g. `node --test tests/core/hashJoinExplanation.test.ts`. Recorder
tests load the generated bindings in `public/datafusion/`. For native Rust
tests run `(cd datafusion-wasm && cargo test --locked)`.

Write a failing test before adding or changing modeled behavior. Compare
against [native fixtures](../tools/reference/README.md) at the version
specified by the contract. Compare unordered rows as multisets, including
duplicates and NULLs. Do not assert a particular interleaving unless the
operator guarantees it.

## Browser checks

Run the two suites **sequentially**. Both use port 4188.

```sh
npx playwright install chromium
npm run test:e2e
npm run test:visual:docker
```

For example, `npm run test:e2e -- hashJoin` selects the join behavior tests.
Visual tests use the Linux browser pinned by the Playwright dependency.
Inspect failures in `test-results/` and check both light and dark themes.
Reference images in `tests/browser/baselines/` are reviewed expectations.
Update only intentional changes, review the images in the PR, then run
the visual suite again without update flags.
