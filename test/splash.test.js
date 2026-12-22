'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'splash.js'), 'utf8');
function runSplash(search) {
  const els = { status: { textContent: '' }, version: { textContent: '' } };
  vm.runInNewContext(code, {
    URLSearchParams, JSON,
    location: { search },
    localStorage: { getItem: () => null },
    document: { documentElement: {}, getElementById: (id) => els[id] },
  });
  return els;
}

test('splash menampilkan versi dari query string', () => {
  assert.strictEqual(runSplash('?v=2.6.0').version.textContent, 'v2.6.0');
});

test('splash tanpa versi tidak menampilkan "v" kosong', () => {
  assert.strictEqual(runSplash('').version.textContent, '');
});
