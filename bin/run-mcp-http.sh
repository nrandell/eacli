#!/usr/bin/env bash
# Long-running Streamable HTTP MCP. Run this on the machine that holds the
# Everyone Active login and Playwright session (oakclaw, a mini, anything
# else). It is not tied to the machine you edit the repo on.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p .eacli-session/logs
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi
exec npm run mcp:http --silent
