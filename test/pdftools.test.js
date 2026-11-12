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
