#!/usr/bin/env bash
# Typecheck → migrate → deploy → run the gating Cucumber suite → auto-rollback on failure.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run --silent types >/dev/null
npm run --silent typecheck
echo "▶ applying D1 migrations"
npx wrangler d1 migrations apply DB --remote
echo "▶ deploying"
# Recorded in every run file as source_commit; "-dirty" means uncommitted changes were deployed.
commit=$(git rev-parse --short HEAD)
git diff --quiet HEAD || commit="$commit-dirty"
npx wrangler deploy --var "GIT_COMMIT:$commit"

echo "▶ gating suite (not @wip, not @llm)"
if ! npm run --silent test:gate; then
  echo "✗ gating suite failed — rolling back to the previous version" >&2
  npx wrangler rollback --yes --message "auto-rollback: gating Cucumber suite failed"
  exit 1
fi

echo "▶ non-blocking: @llm and @wip scenarios"
bash scripts/cucumber.sh --tags '@llm or @wip' || \
  echo "⚠ @llm/@wip scenarios failed (release kept; see reports/cucumber.html)"
echo "✓ release complete"
