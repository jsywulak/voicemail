#!/usr/bin/env bash
# Install a git pre-commit hook that blocks commits containing secrets (gitleaks).
# Run once after cloning: scripts/install-hooks.sh
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
command -v gitleaks >/dev/null || { echo "gitleaks is not installed: brew install gitleaks" >&2; exit 1; }

hook=.git/hooks/pre-commit
cat > "$hook" <<'HOOK'
#!/usr/bin/env bash
# Installed by scripts/install-hooks.sh — blocks commits containing secrets.
# Uses .gitleaks.toml at the repo root. To bypass for a false positive, add a
# `gitleaks:allow` comment on that line (never use --no-verify for real secrets).
if ! command -v gitleaks >/dev/null; then
  echo "pre-commit: gitleaks not installed (brew install gitleaks); refusing to commit unscanned." >&2
  exit 1
fi
exec gitleaks git --pre-commit --staged --redact --no-banner --verbose
HOOK
chmod +x "$hook"
echo "✓ installed $hook (gitleaks $(gitleaks version))"
