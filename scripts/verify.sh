#!/usr/bin/env bash
# Verify by tier: bash scripts/verify.sh <fast|changed|full>
#   fast     context check + spec lint (typecheck and lint join in phase 3). Must pass from day one.
#   changed  fast + unit tests related to the diff (not implemented yet: no code)
#   full     changed + build + integration tests (not implemented yet: no code)
# Run exactly as: ~/.agents/bin/verify-receipt run <tier> -- bash scripts/verify.sh <tier>
set -euo pipefail
cd "$(dirname "$0")/.."
tier="${1:-}"
case "$tier" in
  fast|changed|full) ;;
  *) echo "usage: bash scripts/verify.sh <fast|changed|full>" >&2; exit 2 ;;
esac
not_yet() { echo "NOT IMPLEMENTED YET: $* (expected until that task lands; see AGENTS.md)" >&2; exit 1; }

bash scripts/check-context.sh
"$HOME/.agents/bin/spec-lint" --root .
# ponytail: phase 3 adds npm run typecheck and npm run lint here; `changed` must then scope tests to the diff from git merge-base HEAD main.
if [ "$tier" = changed ] || [ "$tier" = full ]; then
  not_yet "unit tests (no code yet; phase 3)"
fi
if [ "$tier" = full ]; then
  not_yet "build and integration tests (no code yet; phase 3)"
fi
echo "OK: verify $tier"
