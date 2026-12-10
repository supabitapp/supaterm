#!/usr/bin/env bash
# Runs the Swift pipe tests against a host build of native/iroh.

set -euo pipefail

module_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

MACOSX_DEPLOYMENT_TARGET=14.0 cargo rustc --manifest-path "${module_dir}/../../../../native/iroh/Cargo.toml" --locked --lib \
  --crate-type staticlib
swift test --package-path "${module_dir}"
