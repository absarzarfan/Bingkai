'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PdfThumb, runRegsvr32, regsvr32Path, versionedName, describeRegsvrCode, parseRegDefault } = require('../src/core/pdfthumb');

function fakeChild(code, delay = 5) {
  const c = new EventEmitter();
  c.kill = () => { c.killed = true; };
  if (code !== undefined) setTimeout(() => c.emit('close', code), delay);
  return c;
}

function setup({ regsvrCode = 0, registered = null } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfthumb-'));
  const src = path.join(tmp, 'pdfthumb.dll');
  fs.writeFileSync(src, 'MZ');
  const dir = path.join(tmp, 'shell');
  const calls = [];
  const state = { registered };
  const run = async (args) => {
    calls.push(args);
    const dll = args[args.length - 1];
    if (regsvrCode === 0) state.registered = args.includes('/u') ? null : dll;
    return { code: regsvrCode, timedOut: false };
  };
  const query = async () => state.registered;
  const p = new PdfThumb({ sourceDll: src, version: '2.5.0', dir, run, query, platform: 'win32' });
  return { p, tmp, src, dir, calls, state };
}

test('parseRegDefault membaca nilai dengan spasi di path', () => {
  const out = '\r\nHKEY_CURRENT_USER\\x\\InprocServer32\r\n    (Default)    REG_SZ    C:\\Users\\A B\\pdfthumb-2.5.0.dll\r\n';
  assert.strictEqual(parseRegDefault(out), 'C:\\Users\\A B\\pdfthumb-2.5.0.dll');
  assert.strictEqual(parseRegDefault('    (Default)    REG_SZ\r\n'), null);
});

test('regsvr32Path memakai Sysnative untuk proses 32-bit di OS 64-bit', () => {
  assert.match(regsvr32Path({ SystemRoot: 'C:\\Windows' }, 'x64'), /System32/);
  assert.match(regsvr32Path({ SystemRoot: 'C:\\Windows', PROCESSOR_ARCHITEW6432: 'AMD64' }, 'ia32'), /Sysnative/);
});

test('versionedName membersihkan karakter berbahaya', () => {
  assert.strictEqual(versionedName('2.5.0'), 'pdfthumb-2.5.0.dll');
  assert.strictEqual(versionedName('1/..\\x'), 'pdfthumb-1_.._x.dll');
});

test('runRegsvr32 menunggu close dan melaporkan exit code', async () => {
  const r = await runRegsvr32(['/s'], { spawnFn: () => fakeChild(5, 20) });
  assert.deepStrictEqual(r, { code: 5, timedOut: false });
});

test('runRegsvr32 menghentikan proses yang menggantung', async () => {
  let child;
  const r = await runRegsvr32(['/s'], { spawnFn: () => (child = fakeChild(undefined)), timeoutMs: 20 });
  assert.strictEqual(r.timedOut, true);
  assert.ok(child.killed);
});

test('runRegsvr32 menolak bila proses tidak bisa dijalankan', async () => {
  await assert.rejects(runRegsvr32(['/s'], { spawnFn: () => { const c = fakeChild(undefined); setTimeout(() => c.emit('error', new Error('ENOENT')), 5); return c; } }), /ENOENT/);
});

test('describeRegsvrCode', () => {
  assert.match(describeRegsvrCode(3), /dimuat/);
  assert.match(describeRegsvrCode(99), /99/);
});

test('enable menyalin DLL bernama versi lalu mendaftarkannya dengan /s /n /i:user', async () => {
  const { p, dir, calls, state } = setup();
  const r = await p.enable();
  assert.strictEqual(r.path, path.join(dir, 'pdfthumb-2.5.0.dll'));
  assert.ok(fs.existsSync(r.path));
  assert.deepStrictEqual(calls[0], ['/s', '/n', '/i:user', r.path]);
  assert.strictEqual(state.registered, r.path);
  assert.deepStrictEqual((await p.status()).enabled, true);
});

test('enable gagal bila regsvr32 mengembalikan kode bukan 0', async () => {
  const { p } = setup({ regsvrCode: 5 });
  await assert.rejects(p.enable(), /regsvr32 gagal.*DllInstall/);
  assert.strictEqual((await p.status()).enabled, false);
});

test('enable menghapus DLL versi lama setelah pindah versi', async () => {
  const { p, dir } = setup();
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, 'pdfthumb-2.4.9.dll');
  fs.writeFileSync(old, 'MZ');
  const { state } = { state: null };
  p.query = async () => old; // terdaftar ke versi lama
  await p.enable();
  assert.ok(!fs.existsSync(old));
  assert.ok(fs.existsSync(p.target));
});

test('enable tanpa DLL bawaan memberi pesan jelas', async () => {
  const { p } = setup();
  p.sourceDll = path.join(os.tmpdir(), 'tidak-ada.dll');
  await assert.rejects(p.enable(), /tidak ada di paket/);
});

test('disable memanggil regsvr32 /u pada DLL terdaftar lalu menghapus salinan', async () => {
  const { p, calls } = setup();
  const { path: dll } = await p.enable();
  calls.length = 0;
  const r = await p.disable();
  assert.strictEqual(r.removed, true);
  assert.deepStrictEqual(calls[0], ['/u', '/s', '/n', '/i:user', dll]);
  assert.ok(!fs.existsSync(dll));
  assert.strictEqual((await p.status()).enabled, false);
});

test('disable saat belum terdaftar tidak memanggil regsvr32', async () => {
  const { p, calls } = setup();
  assert.deepStrictEqual(await p.disable(), { removed: false });
  assert.strictEqual(calls.length, 0);
});

test('disable memakai salinan bawaan bila DLL terdaftar sudah hilang', async () => {
  const { p, calls, src } = setup({ registered: path.join(os.tmpdir(), 'hilang.dll') });
  await p.disable();
  assert.strictEqual(calls[0][calls[0].length - 1], src);
});

test('platform non-Windows tidak didukung', async () => {
  const { p } = setup();
  p.platform = 'linux';
  assert.strictEqual((await p.status()).supported, false);
  await assert.rejects(p.enable(), /Windows/);
});

test('enable yang gagal tidak meninggalkan salinan DLL', async () => {
  const { p, dir } = setup({ regsvrCode: 3 });
  await assert.rejects(p.enable(), /regsvr32 gagal/);
  assert.ok(!fs.existsSync(path.join(dir, 'pdfthumb-2.5.0.dll')));
});
