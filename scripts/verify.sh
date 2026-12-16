#!/usr/bin/env bash
# Verify by tier: bash scripts/verify.sh <fast|changed|full>
#   fast     context check, spec lint, typecheck, lint
#   changed  fast + unit tests related to files changed since the merge base with main
#            (all unit tests when a config file changed or nothing maps to a test)
#   full     fast + all unit tests + build + sandbox image + integration tests (needs Docker;
#            NET_DOJO_SKIP_DOCKER_TESTS=1 skips the Docker suites and says so)
# Run exactly as: ~/.agents/bin/verify-receipt run <tier> -- bash scripts/verify.sh <tier>
set -euo pipefail
cd "$(dirname "$0")/.."
tier="${1:-}"
case "$tier" in
  fast|changed|full) ;;
  *) echo "usage: bash scripts/verify.sh <fast|changed|full>" >&2; exit 2 ;;
esac

if [ ! -d node_modules ]; then
  echo "node_modules is missing: run npm ci first" >&2
  exit 1
fi

bash scripts/check-context.sh
"$HOME/.agents/bin/spec-lint" --root .
npm run -s typecheck
npm run -s lint

if [ "$tier" = changed ]; then
  base="$(git merge-base HEAD main 2>/dev/null || git rev-parse HEAD)"
  mapfile -t files < <( { git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u \
    | grep -E '\.(ts|tsx|mjs|json)$' | grep -v -E '^(docs|livrables|sources)/' || true)
  if [ "${#files[@]}" -eq 0 ]; then
    echo "verify changed: no code file changed; no unit tests to run"
  elif printf '%s\n' "${files[@]}" | grep -q -E '(^|/)(package(-lock)?\.json|tsconfig[^/]*\.json|vitest[^/]*\.ts|vite\.config\.ts|eslint\.config\.mjs)$'; then
    echo "verify changed: a config file changed; running all unit tests"
    npx vitest run
  else
    # Deleted files cannot be related; vitest skips names that do not exist.
    npx vitest related --run --passWithNoTests "${files[@]}"
  fi
fi

if [ "$tier" = full ]; then
  npx vitest run
  npm run -s build
  npm run -s test:e2e
  if [ "${NET_DOJO_SKIP_DOCKER_TESTS:-}" = 1 ]; then
    echo "verify full: NET_DOJO_SKIP_DOCKER_TESTS=1, Docker integration suites are SKIPPED" >&2
  else
    npm run -s sandbox:build
  fi
  npm run -s test:int
fi
echo "OK: verify $tier"
