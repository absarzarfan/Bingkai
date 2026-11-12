#!/usr/bin/env bash
# Bangun src/core/wasm/lz4.wasm dari reference/lz4 (butuh clang + wasm-ld, LLVM >= 15).
set -euo pipefail
cd "$(dirname "$0")"
LZ4="${LZ4_SRC:-../reference/lz4/lib}"
[ -f "$LZ4/lz4hc.c" ] || LZ4="../../reference/lz4/lib"
clang --target=wasm32 -O3 -flto -nostdlib -mbulk-memory -isystem shim -I "$LZ4" \
  -DLZ4_HEAPMODE=0 -DLZ4HC_HEAPMODE=0 -DLZ4_STATIC_LINKING_ONLY_DISABLE_MEMORY_ALLOCATION=0 \
  -Wl,--no-entry -Wl,--export=__heap_base -Wl,--lto-O3 -Wl,-z,stack-size=1048576 \
  -o ../src/core/wasm/lz4.wasm glue.c "$LZ4/lz4.c" "$LZ4/lz4hc.c"
ls -l ../src/core/wasm/lz4.wasm
