#!/usr/bin/env bash
# PROTOTYPE. Usage: run.sh <web|cli> <empty target folder>. The agent sees only the Blueprint and the mapping rules.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$2" && cd "$2"
cp "$here/$1/pizza.blueprint.json" "$here/mapping-rules.md" .
claude -p --safe-mode --strict-mcp-config --model opus --permission-mode acceptEdits \
  --allowedTools "Bash(bun *)" "Bash(bunx *)" --output-format json --max-budget-usd 20 \
  "Build the application that pizza.blueprint.json describes, following mapping-rules.md. These two files are all there is, and nobody can answer questions while you work." > ../"$1".result.json
