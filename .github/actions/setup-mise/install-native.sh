#!/usr/bin/env bash
set -euo pipefail

mise install --locked "$@"
mise env --paths >> "$GITHUB_PATH"
mise env --json | jq -r '
  {CARGO_HOME, RUSTUP_HOME, RUSTUP_TOOLCHAIN, JAVA_HOME} |
  to_entries[] | select(.value) | "\(.key)=\(.value)"
' >> "$GITHUB_ENV"
