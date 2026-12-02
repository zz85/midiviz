#!/bin/sh
# Build dussek.wasm from dussek/engine (Dussek's engine, vendored and patched: see README.md) and
# dussek/wasm (its C ABI for the worklet). Needs rustup's wasm32-unknown-unknown target.
# Then check it: node dussek/test/render.mjs && the native comparison (README.md).
set -e
cd "$(dirname "$0")/wasm"
RUSTFLAGS="-C target-feature=+simd128" cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/dussek_wasm.wasm ../dussek.wasm
ls -l ../dussek.wasm
