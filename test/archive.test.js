'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compress, decompress } = require('../src/core/archive');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-arc-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('file -> .lz4 -> same bytes', async () => {
  const src = path.join(tmp, 'a.txt');
  fs.writeFileSync(src, 'halo bingkai '.repeat(50000));
  const c = await compress([src], { outDir: path.join(tmp, 'o1') });
  assert.match(c.output, /\.lz4$/);
  assert.ok(c.sizeOut < c.sizeIn);
  const d = await decompress(c.output, { outDir: path.join(tmp, 'o2') });
  assert.deepStrictEqual(fs.readFileSync(d.output), fs.readFileSync(src));
});

test('folder -> .tar.lz4 -> extract', async () => {
  const dir = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'x.txt'), 'x'.repeat(10000));
  fs.writeFileSync(path.join(dir, 'sub', 'y.txt'), 'y'.repeat(10000));
  const c = await compress([dir], { outDir: path.join(tmp, 'o3') });
  assert.match(c.output, /\.tar\.lz4$/);
  const d = await decompress(c.output, { outDir: path.join(tmp, 'o4') });
  const found = [];
  (function walk(p) { for (const e of fs.readdirSync(p, { withFileTypes: true })) e.isDirectory() ? walk(path.join(p, e.name)) : found.push(e.name); })(d.output);
  assert.deepStrictEqual(found.sort(), ['x.txt', 'y.txt']);
});
