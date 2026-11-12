'use strict';
// Menyalin aset pdf.js ke src/renderer/vendor supaya halaman PDF bekerja offline.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const from = path.join(root, 'node_modules', 'pdfjs-dist');
const to = path.join(root, 'src', 'renderer', 'vendor');

if (!fs.existsSync(from)) { console.warn('[vendor] pdfjs-dist belum terpasang, dilewati.'); process.exit(0); }
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) fs.copyFileSync(path.join(from, 'build', f), path.join(to, f));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (fs.existsSync(path.join(from, d))) fs.cpSync(path.join(from, d), path.join(to, d), { recursive: true });
}
console.log('[vendor] pdf.js disalin ke', path.relative(root, to));
