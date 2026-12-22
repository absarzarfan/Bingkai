'use strict';
const test = require('node:test');
const assert = require('node:assert');
const pkg = require('../package.json');

// Portable dengan UNPACK_DIR_NAME tetap mengekstrak semua peluncuran ke satu folder %TEMP%: peluncuran kedua
// menghapus file milik instance yang masih berjalan (vendor/pdf.min.mjs hilang). Hanya `true` yang memberi
// folder unik ($PLUGINSDIR); `false` tetap menghasilkan nama tetap di app-builder-lib (NsisTarget.js).
test('portable mengekstrak ke folder unik per peluncuran', () => {
  assert.strictEqual(pkg.build.portable.unpackDirName, true);
});

// Setup versi baru memperbarui di tempat hanya bila identitas installer tidak berubah: GUID entri uninstall
// diturunkan dari appId, dan perMachine menentukan hive registry. Mengubahnya membuat pemasangan ganda.
test('identitas installer tetap agar Setup memperbarui di tempat', () => {
  assert.strictEqual(pkg.build.appId, 'com.ieg.bingkai');
  assert.strictEqual(pkg.build.nsis.perMachine, false);
  assert.strictEqual(pkg.build.nsis.guid, undefined);
});
