'use strict';
// Arsip LZ4: file tunggal -> .lz4, folder / banyak file -> .tar.lz4 (setara `tar | lz4`).
const fs = require('fs');
const path = require('path');
const tar = require('tar');
const lz4 = require('./lz4frame');

const nowMs = () => Number(process.hrtime.bigint() / 1000000n);

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = p.endsWith('.tar.lz4') ? '.tar.lz4' : path.extname(p);
  const base = p.slice(0, p.length - ext.length);
  for (let i = 1; ; i++) if (!fs.existsSync(`${base} (${i})${ext}`)) return `${base} (${i})${ext}`;
}

async function totalSize(paths) {
  let sum = 0;
  const walk = async (p) => {
    const st = await fs.promises.lstat(p);
    if (st.isDirectory()) for (const n of await fs.promises.readdir(p)) await walk(path.join(p, n));
    else sum += st.size;
  };
  for (const p of paths) await walk(p);
  return sum;
}

function check(signal) { if (signal && signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true }); }

async function writeStream(iterable, file, signal) {
  const out = fs.createWriteStream(file);
  try {
    for await (const chunk of iterable) {
      check(signal);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((res, rej) => { out.once('error', rej); out.end(res); });
  } catch (e) {
    out.destroy();
    await fs.promises.rm(file, { force: true });
    throw e;
  }
}

/** paths: file / folder. Mengembalikan { output, sizeIn, sizeOut, ratio, ms, mbps }. */
async function compress(paths, { outDir, blockSizeId = 7, checksum = true, level = 1, onProgress, signal } = {}) {
  if (!paths.length) throw new Error('Tidak ada file');
  const sizeIn = await totalSize(paths);
  const single = paths.length === 1 && (await fs.promises.stat(paths[0])).isFile();
  const first = paths[0];
  const dir = outDir || path.dirname(first);
  await fs.promises.mkdir(dir, { recursive: true });
  const baseName = paths.length === 1 ? path.basename(first) : path.basename(path.dirname(first)) || 'arsip';
  const output = uniquePath(path.join(dir, single ? `${baseName}.lz4` : `${baseName}.tar.lz4`));

  let source;
  if (single) source = fs.createReadStream(first, { highWaterMark: 1 << 20 });
  else {
    const cwd = path.dirname(first);
    const same = paths.every((p) => path.dirname(p) === cwd);
    if (!same) throw new Error('Semua item harus berada di folder induk yang sama');
    source = tar.c({ cwd, portable: true }, paths.map((p) => path.basename(p)));
  }
  const t0 = nowMs();
  const enc = lz4.encode(source, { blockSizeId, checksum, level, onProgress: (i) => onProgress && onProgress(Math.min(99, sizeIn ? (i / sizeIn) * 100 : 0)) });
  await writeStream(enc, output, signal);
  const ms = Math.max(1, nowMs() - t0);
  const sizeOut = (await fs.promises.stat(output)).size;
  return { output, sizeIn, sizeOut, ratio: sizeOut ? sizeIn / sizeOut : 1, ms, mbps: sizeIn / 1048576 / (ms / 1000), kind: single ? 'file' : 'tar' };
}

/** Ekstrak .lz4 / .tar.lz4. Mengembalikan { output, bytes, ms, mbps }. */
async function decompress(file, { outDir, onProgress, signal } = {}) {
  const dir = outDir || path.dirname(file);
  await fs.promises.mkdir(dir, { recursive: true });
  const isTar = /\.tar\.lz4$/i.test(file);
  const total = (await fs.promises.stat(file)).size;
  // Stream dibuat saat dekoder mulai membaca. Listener 'data' membuatnya mengalir lebih dulu, sehingga data hilang
  // selagi menunggu mkdir (arsip .tar.lz4 sesekali dilaporkan kosong).
  async function* input() {
    let read = 0;
    for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
      read += c.length;
      if (onProgress) onProgress(Math.min(99, (read / total) * 100));
      yield c;
    }
  }
  const dec = lz4.decode(input());
  const t0 = nowMs();
  let bytes = 0, output;

  if (isTar) {
    const name = path.basename(file).replace(/\.tar\.lz4$/i, '');
    output = uniquePath(path.join(dir, name));
    await fs.promises.mkdir(output, { recursive: true });
    const unpack = tar.x({ cwd: output });
    const finished = new Promise((res, rej) => { unpack.once('close', res); unpack.once('end', res); unpack.once('error', rej); });
    try {
      for await (const chunk of dec) {
        check(signal);
        bytes += chunk.length;
        if (!unpack.write(chunk)) await new Promise((r) => unpack.once('drain', r));
      }
      unpack.end();
      await finished;
      // Satu folder tunggal di dalam arsip: angkat satu tingkat agar tidak bersarang (src/src).
      const entries = await fs.promises.readdir(output);
      if (entries.length === 1 && (await fs.promises.stat(path.join(output, entries[0]))).isDirectory()) {
        const hoisted = uniquePath(path.join(dir, `.bingkai-${entries[0]}`));
        await fs.promises.rename(path.join(output, entries[0]), hoisted);
        await fs.promises.rm(output, { recursive: true, force: true });
        const finalPath = uniquePath(path.join(dir, entries[0]));
        await fs.promises.rename(hoisted, finalPath);
        output = finalPath;
      }
    } catch (e) {
      unpack.destroy && unpack.destroy();
      await fs.promises.rm(output, { recursive: true, force: true });
      throw e;
    }
  } else {
    const name = /\.lz4$/i.test(file) ? path.basename(file).replace(/\.lz4$/i, '') : `${path.basename(file)}.out`;
    output = uniquePath(path.join(dir, name));
    const counted = (async function* () { for await (const c of dec) { bytes += c.length; yield c; } })();
    await writeStream(counted, output, signal);
  }
  const ms = Math.max(1, nowMs() - t0);
  return { output, bytes, ms, mbps: bytes / 1048576 / (ms / 1000) };
}

module.exports = { compress, decompress };
