#!/usr/bin/env bash
# Builds the shared Rust core for the browser into web/src/wasm.
set -euo pipefail
cd "$(dirname "$0")/.."

wanted=$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' crates/inn-wasm/Cargo.toml)
found=$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2 || true)
if [ "$found" != "$wanted" ]; then
  echo "Need wasm-bindgen $wanted, found ${found:-none}. Run:" >&2
  echo "  cargo install wasm-bindgen-cli --version $wanted --locked" >&2
  exit 1
fi

cargo build --release --locked --target wasm32-unknown-unknown -p inn-wasm
wasm-bindgen --target web --out-dir web/src/wasm \
  target/wasm32-unknown-unknown/release/inn_wasm.wasm
