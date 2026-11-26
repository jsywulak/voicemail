#!/usr/bin/env bash
# Sign in once, then run Cucumber (4 parallel workers sharing that session).
# Extra arguments go to cucumber-js, e.g. scripts/cucumber.sh --tags @llm
set -euo pipefail
cd "$(dirname "$0")/.."
export NODE_OPTIONS='--import tsx'
node features/support/session.ts
exec npx cucumber-js "$@"
