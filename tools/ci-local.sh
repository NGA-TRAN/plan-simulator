#!/usr/bin/env bash
# Run from the checkout being tested. Never dispatch Actions or update snapshots.
set -euo pipefail

if [[ ! -f datafusion-wasm/build.sh || ! -f playwright.config.ts ]]; then
  echo "Run from the plan-simulator repository root." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Start Docker first (for Colima: colima start)." >&2
  exit 1
fi

export PATH="$PATH:$PWD/datafusion-wasm/target/wasm-tools/bin"
if [[ $OSTYPE == darwin* && -x /opt/homebrew/opt/llvm/bin/clang ]]; then
  export PATH="/opt/homebrew/opt/llvm/bin:$PATH"
fi
if [[ $(wasm-bindgen --version 2>/dev/null || true) != 'wasm-bindgen 0.2.100' ]]; then
  echo "Need wasm-bindgen 0.2.100; see datafusion-wasm/README.md." >&2
  exit 1
fi
# Clippy also builds C dependencies, before build.sh selects its own tools.
if [[ -z ${AR_wasm32_unknown_unknown:-} ]] && command -v llvm-ar >/dev/null; then
  export AR_wasm32_unknown_unknown
  AR_wasm32_unknown_unknown=$(command -v llvm-ar)
fi

version=$(node -p "require('./package.json').devDependencies['@playwright/test']")
image="mcr.microsoft.com/playwright:v${version}-noble"
echo "Local checks: $(git rev-parse --short --verify HEAD 2>/dev/null || echo initial) · $image"
git status --short

# Older build scripts always read target/ and Vite always reads public/datafusion/.
unset CARGO_TARGET_DIR DATAFUSION_WASM_OUT_DIR
(
  cd datafusion-wasm
  cargo fmt --check
  cargo clippy --locked --release --target wasm32-unknown-unknown --lib -- -D warnings
)
npm run build:datafusion

node --test tools/wasm-notices/generate.test.mjs

# Send working files (including new, non-ignored source) and the built bindings.
# Exclude .git, ignored private data, host node_modules and Cargo output.
inputs() {
  git ls-files -z --cached --others --exclude-standard |
    while IFS= read -r -d '' file; do
      if [[ -f "$file" || -L "$file" ]]; then
        printf '%s\0' "$file"
      fi
    done
  printf '%s\0' public/datafusion/plan_sim_datafusion{.js,_bg.wasm}
}

# One clean Linux container, one install, two sequential suites on port 4188.
# Keep Playwright failure artifacts accessible after removing the container.
mkdir -p test-results
inputs | COPYFILE_DISABLE=1 tar -cf - --null -T - |
  docker run --rm -i --ipc=host -e CI=true -w /work \
    -v "$PWD/test-results:/work/test-results" "$image" sh -eu -c '
      tar -xf -
      npm ci --no-audit --no-fund
      npm run format:check
      npm run lint
      npm test
      npm run build
      npm run test:e2e
      npm run test:visual
    '
echo "Local checks passed."
