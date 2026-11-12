'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument } = require('pdf-lib');
const P = require('../src/core/pdftools');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-pdf-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function makePdf(name, pages) {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([300, 400]);
  const f = path.join(tmp, name);
  fs.writeFileSync(f, await d.save());
  return f;
}

test('parseRanges', () => {
  assert.deepStrictEqual(P.parseRanges('1-3,5', 6), [0, 1, 2, 4]);
  assert.deepStrictEqual(P.parseRanges('4-', 6), [3, 4, 5]);
  assert.throws(() => P.parseRanges('9', 6));
  assert.throws(() => P.parseRanges('abc', 6));
});

test('merge + info', async () => {
  const a = await makePdf('a.pdf', 2), b = await makePdf('b.pdf', 3);
  const r = await P.merge([a, b], { outDir: tmp });
  assert.strictEqual(r.pages, 5);
  assert.strictEqual((await P.info(r.outputs[0])).pages, 5);
});

test('split each page', async () => {
  const a = await makePdf('s.pdf', 3);
  fs.mkdirSync(path.join(tmp, 'sp'));
  const r = await P.split(a, { outDir: path.join(tmp, 'sp'), mode: 'each' });
  assert.strictEqual(r.outputs.length, 3);
});

test('compress: Flate photo becomes JPEG, output stays valid', async () => {
  const sharp = require('sharp');
  const w = 700, h = 500, buf = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) { const x = i % w, y = (i / w) | 0; buf[i * 3] = (x / 3 + Math.random() * 8) & 255; buf[i * 3 + 1] = (y / 2 + Math.random() * 8) & 255; buf[i * 3 + 2] = ((x + y) / 5 + Math.random() * 8) & 255; }
  const png = await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  const d = await PDFDocument.create();
  const img = await d.embedPng(png);
  d.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  const f = path.join(tmp, 'flate.pdf');
  fs.writeFileSync(f, await d.save());
  const r = await P.compressPdf(f, { outDir: tmp, level: 'balanced' });
  assert.ok(r.sizeOut < r.sizeIn * 0.6, `${r.sizeIn} -> ${r.sizeOut}`);
  assert.strictEqual(r.stats.converted, 1);
  assert.strictEqual((await P.info(r.outputs[0])).pages, 1);
});

test('PNG predictor reversal', () => {
  const { unPng } = require('../src/core/pdfcompress');
  // 2 baris x 3 piksel gray: baris 1 filter Sub, baris 2 filter Up
  const out = unPng(Buffer.from([1, 10, 5, 5, 2, 1, 1, 1]), 3, 1, 8);
  assert.deepStrictEqual([...out], [10, 15, 20, 11, 16, 21]);
});
