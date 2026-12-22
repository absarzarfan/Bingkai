'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compareVersions, checkForUpdate, API_URL } = require('../src/core/update');

test('compareVersions mengikuti urutan semver, bukan urutan teks', () => {
  assert.strictEqual(compareVersions('2.6.0', '2.6.0'), 0);
  assert.strictEqual(compareVersions('2.10.0', '2.9.0'), 1);
  assert.strictEqual(compareVersions('2.5.1', '2.6.0'), -1);
  assert.strictEqual(compareVersions('3.0.0', '2.99.99'), 1);
});

test('compareVersions menerima awalan v dan mengabaikan metadata build', () => {
  assert.strictEqual(compareVersions('v2.6.0', '2.6.0'), 0);
  assert.strictEqual(compareVersions('2.6.0+abc', '2.6.0'), 0);
});

test('compareVersions menempatkan pra-rilis di bawah rilis', () => {
  assert.strictEqual(compareVersions('2.6.0-beta.1', '2.6.0'), -1);
  assert.strictEqual(compareVersions('2.6.0-beta.2', '2.6.0-beta.10'), -1);
  assert.strictEqual(compareVersions('2.6.0-alpha', '2.6.0-beta'), -1);
  assert.strictEqual(compareVersions('2.6.0-beta', '2.6.0-beta.1'), -1);
});

test('compareVersions menolak teks yang bukan versi', () => {
  assert.throws(() => compareVersions('nightly', '2.6.0'));
});

const reply = (status, body, headers = {}) => async () => ({
  status, ok: status >= 200 && status < 300, headers: new Headers(headers), json: async () => body,
});

test('checkForUpdate melaporkan versi baru', async () => {
  const r = await checkForUpdate({ current: '2.5.1', fetchFn: reply(200, { tag_name: 'v2.6.0' }) });
  assert.deepStrictEqual(r, { status: 'update', latest: '2.6.0' });
});

test('checkForUpdate melaporkan sudah terbaru bila sama atau lebih baru dari rilis', async () => {
  for (const current of ['2.6.0', '2.7.0']) {
    const r = await checkForUpdate({ current, fetchFn: reply(200, { tag_name: 'v2.6.0' }) });
    assert.strictEqual(r.status, 'latest');
  }
});

test('checkForUpdate membuat tepat satu permintaan ke API GitHub', async () => {
  const calls = [];
  const ok = reply(200, { tag_name: 'v2.6.0' });
  await checkForUpdate({ current: '2.6.0', fetchFn: (url, opts) => { calls.push(url); return ok(url, opts); } });
  assert.deepStrictEqual(calls, [API_URL]);
  assert.strictEqual(API_URL, 'https://api.github.com/repos/absarzarfan/Bingkai/releases/latest');
});

test('checkForUpdate: offline', async () => {
  const r = await checkForUpdate({ current: '2.6.0', fetchFn: async () => { throw new TypeError('fetch failed'); } });
  assert.strictEqual(r.status, 'offline');
});

test('checkForUpdate: rate limit (403 kuota habis atau 429)', async () => {
  const a = await checkForUpdate({ current: '2.6.0', fetchFn: reply(403, {}, { 'x-ratelimit-remaining': '0' }) });
  const b = await checkForUpdate({ current: '2.6.0', fetchFn: reply(429, {}) });
  assert.strictEqual(a.status, 'ratelimit');
  assert.strictEqual(b.status, 'ratelimit');
});

test('checkForUpdate: galat server dan balasan aneh', async () => {
  for (const fetchFn of [reply(500, {}), reply(403, {}), reply(404, {}), reply(200, {}), reply(200, { tag_name: 'nightly' })]) {
    assert.strictEqual((await checkForUpdate({ current: '2.6.0', fetchFn })).status, 'error');
  }
});
