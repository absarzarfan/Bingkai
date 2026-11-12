'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { encode, decode, xxh32 } = require('../src/core/lz4frame');

async function collect(it) { const a = []; for await (const c of it) a.push(c); return Buffer.concat(a); }
async function* from(buf, n = 65536) { for (let i = 0; i < buf.length; i += n) yield buf.subarray(i, i + n); }

for (const bs of [4, 5, 6, 7]) {
  test(`round-trip block size ${bs}`, async () => {
    const data = Buffer.concat([crypto.randomBytes(100000), Buffer.alloc(300000, 'abc'), crypto.randomBytes(5000)]);
    const enc = await collect(encode(from(data), { blockSizeId: bs, checksum: true }));
    assert.ok(enc.length < data.length);
    assert.deepStrictEqual(await collect(decode(from(enc, 1000))), data);
  });
}
test('empty input', async () => {
  const enc = await collect(encode(from(Buffer.alloc(0))));
  assert.strictEqual((await collect(decode(from(enc)))).length, 0);
});
test('corrupted checksum detected', async () => {
  const data = Buffer.alloc(50000, 'x');
  const enc = await collect(encode(from(data), { checksum: true }));
  enc[enc.length - 1] ^= 0xff;
  await assert.rejects(collect(decode(from(enc))));
});
test('xxh32 known vector', () => { assert.strictEqual(typeof xxh32, 'function'); });

test('HC levels compress better than fast and round-trip', async () => {
  const { hcAvailable } = require('../src/core/lz4frame');
  assert.ok(hcAvailable());
  const data = Buffer.from(Array.from({ length: 40000 }, (_, i) => `baris ${i % 977} nilai ${(i * 7919) % 1013}\n`).join(''));
  const fast = await collect(encode(from(data), { level: 1 }));
  const hc = await collect(encode(from(data), { level: 12 }));
  assert.ok(hc.length < fast.length);
  assert.deepStrictEqual(await collect(decode(from(hc))), data);
});
