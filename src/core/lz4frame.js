'use strict';
// Codec LZ4 frame format (kompatibel dengan CLI `lz4`), streaming, tanpa dependensi native.
// Blok dikompresi dengan lz4js (ISC). Spesifikasi: https://github.com/lz4/lz4/blob/dev/doc/lz4_Frame_format.md
const lz4js = require('lz4js');
const wasm = require('./lz4wasm');

const MAGIC = 0x184d2204;
const BLOCK_SIZES = { 4: 64 << 10, 5: 256 << 10, 6: 1 << 20, 7: 4 << 20 };
const HISTORY = 64 << 10;

// ---------- xxHash32 (streaming) ----------
const P1 = 2654435761, P2 = 2246822519, P3 = 3266489917, P4 = 668265263, P5 = 374761393;
const rotl = (x, r) => (x << r) | (x >>> (32 - r));
const rd32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

class XXH32 {
  constructor(seed = 0) {
    this.seed = seed >>> 0;
    this.v = [(this.seed + P1 + P2) >>> 0, (this.seed + P2) >>> 0, this.seed, (this.seed - P1) >>> 0];
    this.total = 0;
    this.mem = Buffer.alloc(16);
    this.memSize = 0;
  }
  _stripe(b, i) {
    const v = this.v;
    for (let k = 0; k < 4; k++) v[k] = Math.imul(rotl((v[k] + Math.imul(rd32(b, i + k * 4), P2)) | 0, 13), P1) >>> 0;
  }
  update(buf) {
    let i = 0;
    const n = buf.length;
    this.total += n;
    if (this.memSize + n < 16) { buf.copy(this.mem, this.memSize); this.memSize += n; return this; }
    if (this.memSize) {
      const need = 16 - this.memSize;
      buf.copy(this.mem, this.memSize, 0, need);
      this._stripe(this.mem, 0);
      i = need; this.memSize = 0;
    }
    for (; i + 16 <= n; i += 16) this._stripe(buf, i);
    if (i < n) { buf.copy(this.mem, 0, i, n); this.memSize = n - i; }
    return this;
  }
  digest() {
    const v = this.v;
    let h = this.total >= 16
      ? (rotl(v[0], 1) + rotl(v[1], 7) + rotl(v[2], 12) + rotl(v[3], 18)) >>> 0
      : (this.seed + P5) >>> 0;
    h = (h + this.total) >>> 0;
    let i = 0;
    while (i + 4 <= this.memSize) { h = Math.imul(rotl((h + Math.imul(rd32(this.mem, i), P3)) | 0, 17), P4) >>> 0; i += 4; }
    while (i < this.memSize) { h = Math.imul(rotl((h + Math.imul(this.mem[i], P5)) | 0, 11), P1) >>> 0; i++; }
    h ^= h >>> 15; h = Math.imul(h, P2) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, P3) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }
}
const xxh32 = (buf, seed = 0) => new XXH32(seed).update(buf).digest();

// ---------- Pembaca byte dari async iterable ----------
class ByteReader {
  constructor(source) {
    this.it = source[Symbol.asyncIterator]();
    this.chunks = [];
    this.len = 0;
    this.done = false;
  }
  async read(n) {
    while (this.len < n && !this.done) {
      const { value, done } = await this.it.next();
      if (done) { this.done = true; break; }
      const b = Buffer.isBuffer(value) ? value : Buffer.from(value);
      this.chunks.push(b); this.len += b.length;
    }
    if (this.len < n) return null;
    const out = Buffer.allocUnsafe(n);
    let off = 0;
    while (off < n) {
      const c = this.chunks[0];
      const take = Math.min(c.length, n - off);
      c.copy(out, off, 0, take);
      off += take;
      if (take === c.length) this.chunks.shift(); else this.chunks[0] = c.subarray(take);
    }
    this.len -= n;
    return out;
  }
}

async function* chunked(source, size) {
  let parts = [], have = 0;
  for await (const value of source) {
    const b = Buffer.isBuffer(value) ? value : Buffer.from(value);
    parts.push(b); have += b.length;
    while (have >= size) {
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      yield all.subarray(0, size);
      const rest = all.subarray(size);
      parts = rest.length ? [rest] : []; have = rest.length;
    }
  }
  if (have) yield parts.length === 1 ? parts[0] : Buffer.concat(parts);
}

/**
 * Encoder: async iterable<Buffer> -> async iterable<Buffer> (frame LZ4).
 * opts: blockSizeId (4..7, default 7 = 4 MB), checksum (default true), level (1..12; 3+ = HC, default 1), onProgress(bytesIn, bytesOut)
 */
async function* encode(source, opts = {}) {
  const bsId = opts.blockSizeId || 7;
  const blockMax = BLOCK_SIZES[bsId];
  if (!blockMax) throw new Error('blockSizeId harus 4..7');
  const checksum = opts.checksum !== false;
  const level = Math.min(12, Math.max(1, opts.level | 0 || 1));
  const useWasm = wasm.available();
  if (level >= 3 && !useWasm) throw new Error('Modul LZ4 HC (lz4.wasm) tidak tersedia');
  const flg = 0x40 | 0x20 | (checksum ? 0x04 : 0); // versi 01, blok independen, content checksum
  const bd = bsId << 4;
  const desc = Buffer.from([flg, bd]);
  yield Buffer.from([MAGIC & 255, (MAGIC >>> 8) & 255, (MAGIC >>> 16) & 255, (MAGIC >>> 24) & 255, flg, bd, (xxh32(desc) >>> 8) & 255]);

  const hash = checksum ? new XXH32() : null;
  const table = new Array(1 << 16).fill(0);
  const dst = Buffer.allocUnsafe(lz4js.compressBound(blockMax));
  let inBytes = 0, outBytes = 7;
  for await (const chunk of chunked(source, blockMax)) {
    if (hash) hash.update(chunk);
    const head = Buffer.allocUnsafe(4);
    let body = useWasm ? wasm.compressBlock(chunk, level) : undefined;
    if (body === undefined) { // cadangan JS murni (hanya level cepat)
      table.fill(0);
      const n = lz4js.compressBlock(chunk, dst, 0, chunk.length, table);
      body = n === 0 || n >= chunk.length ? null : Buffer.from(dst.subarray(0, n));
    }
    if (body === null) { head.writeUInt32LE((0x80000000 | chunk.length) >>> 0); body = Buffer.from(chunk); }
    else head.writeUInt32LE(body.length);
    inBytes += chunk.length; outBytes += 4 + body.length;
    yield head; yield body;
    if (opts.onProgress) opts.onProgress(inBytes, outBytes);
  }
  const end = Buffer.alloc(checksum ? 8 : 4);
  if (checksum) end.writeUInt32LE(hash.digest(), 4);
  yield end;
  outBytes += end.length;
  if (opts.onProgress) opts.onProgress(inBytes, outBytes);
}

/**
 * Decoder: async iterable<Buffer> -> async iterable<Buffer>. Mendukung blok independen/dependen,
 * checksum blok dan konten, ukuran konten, serta skippable frame. Frame bisa digabung (concatenated).
 */
async function* decode(source, opts = {}) {
  const r = new ByteReader(source);
  let inBytes = 0, outBytes = 0, frames = 0;
  for (;;) {
    const magicBuf = await r.read(4);
    if (!magicBuf) { if (!frames) throw new Error('File kosong atau bukan format LZ4'); return; }
    const magic = magicBuf.readUInt32LE(0);
    inBytes += 4;
    if ((magic & 0xfffffff0) >>> 0 === 0x184d2a50) {
      const sz = await r.read(4); if (!sz) throw new Error('Skippable frame terpotong');
      const skip = sz.readUInt32LE(0);
      if (skip && !(await r.read(skip))) throw new Error('Skippable frame terpotong');
      inBytes += 4 + skip; continue;
    }
    if (magic !== MAGIC) throw new Error(frames ? 'Data tidak dikenal setelah frame LZ4' : 'Bukan file LZ4 (magic number salah)');
    const head = await r.read(2); if (!head) throw new Error('Header LZ4 terpotong');
    const flg = head[0], bd = head[1];
    if ((flg >> 6) !== 1) throw new Error('Versi frame LZ4 tidak didukung');
    const independent = !!(flg & 0x20), blockCrc = !!(flg & 0x10), hasSize = !!(flg & 0x08), contentCrc = !!(flg & 0x04), hasDict = !!(flg & 0x01);
    const blockMax = BLOCK_SIZES[(bd >> 4) & 7];
    if (!blockMax) throw new Error('Ukuran blok LZ4 tidak valid');
    if (hasDict) throw new Error('Frame dengan dictionary belum didukung');
    const extra = await r.read((hasSize ? 8 : 0) + 1); if (!extra) throw new Error('Header LZ4 terpotong');
    const descBytes = Buffer.concat([head, extra.subarray(0, extra.length - 1)]);
    if (((xxh32(descBytes) >>> 8) & 255) !== extra[extra.length - 1]) throw new Error('Header LZ4 rusak (checksum header tidak cocok)');
    inBytes += 2 + extra.length;

    const hash = contentCrc ? new XXH32() : null;
    const win = Buffer.allocUnsafe(HISTORY + blockMax);
    let hist = 0;
    for (;;) {
      const sb = await r.read(4); if (!sb) throw new Error('File LZ4 terpotong');
      const word = sb.readUInt32LE(0);
      inBytes += 4;
      if (word === 0) break;
      const raw = !!(word & 0x80000000), size = word & 0x7fffffff;
      if (size > blockMax) throw new Error('Blok LZ4 melebihi ukuran maksimum');
      const body = await r.read(size); if (!body) throw new Error('File LZ4 terpotong');
      inBytes += size;
      if (blockCrc) {
        const c = await r.read(4); if (!c) throw new Error('File LZ4 terpotong');
        inBytes += 4;
        if (c.readUInt32LE(0) !== xxh32(body)) throw new Error('Checksum blok tidak cocok (file rusak)');
      }
      let out;
      if (raw) {
        out = Buffer.from(body);
        if (!independent) { // simpan riwayat
          const keep = Math.min(HISTORY, hist + out.length);
          const merged = Buffer.concat([win.subarray(Math.max(0, hist - (keep - out.length)), hist), out]);
          merged.copy(win, 0); hist = merged.length > HISTORY ? HISTORY : merged.length;
        }
      } else {
        const start = independent ? 0 : hist;
        let end;
        try { end = lz4js.decompressBlock(body, win, 0, size, start); } catch (e) { throw new Error('Blok LZ4 rusak'); }
        out = Buffer.from(win.subarray(start, end));
        if (!independent) {
          const total = end;
          if (total > HISTORY) { win.copyWithin(0, total - HISTORY, total); hist = HISTORY; } else hist = total;
        }
      }
      if (hash) hash.update(out);
      outBytes += out.length;
      yield out;
      if (opts.onProgress) opts.onProgress(inBytes, outBytes);
    }
    if (contentCrc) {
      const c = await r.read(4); if (!c) throw new Error('File LZ4 terpotong');
      inBytes += 4;
      if (c.readUInt32LE(0) !== hash.digest()) throw new Error('Checksum konten tidak cocok (file rusak)');
    }
    frames++;
  }
}

module.exports = { hcAvailable: wasm.available, encode, decode, xxh32, XXH32, BLOCK_SIZES };
