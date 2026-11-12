'use strict';
// Pemuat lz4.wasm (dibangun dari reference/lz4 lewat native/build.sh; pustaka lz4 berlisensi BSD-2-Clause).
// Menyediakan kompresi blok level 1..12 (3+ = LZ4 HC). Jika gagal dimuat, pemanggil jatuh ke lz4js.
const fs = require('fs');
const path = require('path');

let inst = null, failed = false, srcPtr = 0, dstPtr = 0, cap = 0, dstCap = 0;

function load() {
  if (inst || failed) return inst;
  try {
    const bytes = fs.readFileSync(path.join(__dirname, 'wasm', 'lz4.wasm'));
    inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
  } catch (e) { failed = true; inst = null; }
  return inst;
}

function ensure(n) {
  if (n <= cap) return;
  const x = inst;
  dstCap = x.bk_bound(n);
  // Area kerja selalu dialokasikan ulang di ujung memori (blok hanya membesar sampai 4 MB, jadi paling banyak beberapa kali).
  const base = x.memory.buffer.byteLength;
  const need = n + dstCap + 16;
  x.memory.grow(Math.ceil(need / 65536));
  srcPtr = base; dstPtr = base + n + 8; cap = n;
}

/** Kompres satu blok. Mengembalikan Buffer hasil, atau null jika tidak mengecil. */
function compressBlock(chunk, level) {
  const x = load();
  if (!x) return undefined;
  ensure(chunk.length);
  new Uint8Array(x.memory.buffer, srcPtr, chunk.length).set(chunk);
  const n = x.bk_compress(srcPtr, chunk.length, dstPtr, dstCap, level);
  if (n <= 0 || n >= chunk.length) return null;
  return Buffer.from(new Uint8Array(x.memory.buffer, dstPtr, n)); // salinan
}

module.exports = { compressBlock, available: () => !!load() };
