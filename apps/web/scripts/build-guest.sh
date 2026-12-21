#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
crate=../../native/guest-wasm
cargo build --manifest-path "$crate/Cargo.toml" --locked --target wasm32-unknown-unknown --release --target-dir "$crate/target"
wasm-bindgen --target web --out-dir guest-wasm "$crate/target/wasm32-unknown-unknown/release/supaterm_guest.wasm"
vp build --mode guest
cp cloudflare/guest-headers dist-guest/_headers
