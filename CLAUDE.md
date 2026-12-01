# Bingkai — panduan untuk Claude Code

Aplikasi desktop Windows (Electron) : viewer HEIC/HEVC, optimizer foto/video ala JPEGmini, konversi, toolkit PDF, arsip LZ4, watch folder.

## Perintah
- `scripts/setup.ps1` (Windows) / `scripts/setup.sh`: clone `reference/lz4`, `reference/openpdf`, `npm install`
- `npm start` jalankan; `npm test` unit test (node:test); `npm run dist` bangun installer

## Struktur
- `src/main.js` main process + IPC; `src/preload.js` allowlist channel (tambah channel baru di sini)
- `src/core/*` logika murni (optimizer, lz4frame, archive, pdftools, watcher, store, media)
- `src/core/wasm/lz4.wasm` hasil `native/build.sh` (di-commit); `src/core/pdfcompress.js` kompres PDF; `scripts/calibrate/` kalibrasi optimizer
- `src/renderer/splash.html|css|js` splash screen (dibuka `createSplash()` di main.js, ditutup `revealMainWindow()` setelah ready-to-show, min. ~900 ms)
- `src/renderer/*` UI; CSP ketat: tanpa inline style/script, gunakan class CSS
- `src/renderer/vendor/` dihasilkan `scripts/vendor.js`, jangan di-commit

## Aturan
- Folder `reference/` hanya bacaan. Jangan salin kode GPL/AGPL (CLI lz4, Ghostscript, poppler). Perbarui THIRD_PARTY_NOTICES.md bila menambah dependensi.
- Teks UI lewat `src/renderer/i18n.js` (id + en).
- Jalankan `npm test` sebelum commit.
- Belum diuji di Windows: Open with / file association, installer.

- Animasi wajib menghormati `prefers-reduced-motion`.

Lihat docs/ANALYSIS.md, docs/CALIBRATION.md, dan docs/PLAN.md.
