#!/bin/sh
# Run a visual npm script inside the Playwright image that CI uses, so local
# runs compare against the same Linux references. Usage:
#   sh tools/visual-docker.sh test:visual [playwright args...]
# Dependencies install into a container-only volume; the host's node_modules
# is left alone.
set -eu
script="$1"
shift
version=$(node -p "require('./package.json').devDependencies['@playwright/test']")
exec docker run --rm --ipc=host \
  -v "$PWD":/work -v /work/node_modules -w /work \
  "mcr.microsoft.com/playwright:v${version}-noble" \
  sh -c 'npm ci --no-audit --no-fund >/dev/null && npm run "$0" -- "$@"' \
  "$script" "$@"
