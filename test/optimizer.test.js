'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { optimizeImage, ssimScore, outputName } = require('../src/core/optimizer');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-opt-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function makePhoto(file, q) {
  const w = 800, h = 600, buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    buf[i] = (x / 3 + Math.sin(y / 20) * 40 + Math.random() * 6) & 255;
    buf[i + 1] = (y / 3 + Math.random() * 6) & 255;
    buf[i + 2] = (x + y) / 6 + Math.random() * 6;
  }
  await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: q }).toFile(file);
}

test('ssim identical = 1, different < 1', () => {
  const a = Buffer.alloc(64 * 64, 100), b = Buffer.alloc(64 * 64);
  for (let i = 0; i < b.length; i++) b[i] = (i * 7) & 255;
  assert.ok(ssimScore(a, a, 64, 64) > 0.999);
  assert.ok(ssimScore(a, b, 64, 64) < 0.9);
});

test('optimizes q95 JPEG and shrinks it', async () => {
  const src = path.join(tmp, 'p.jpg'), out = path.join(tmp, 'p-out.jpg');
  await makePhoto(src, 95);
  const r = await optimizeImage(src, out, { level: 'high' });
  assert.ok(r.sizeOut < r.sizeIn);
  assert.ok(fs.existsSync(out));
});

test('skips already compressed JPEG when requested', async () => {
  const src = path.join(tmp, 'low.jpg'), out = path.join(tmp, 'low-out.jpg');
  await makePhoto(src, 20);
  const r = await optimizeImage(src, out, { level: 'high', skipCompressed: true });
  assert.ok(r.skipped);
});

test('unknown level throws', async () => {
  await assert.rejects(optimizeImage('x.jpg', 'y.jpg', { level: 'nope' }));
});

test('outputName adds suffix', () => {
  assert.match(path.basename(outputName(tmp, '/a/foto.png', '-mini', 'jpg')), /^foto-mini\.jpg$/);
});
