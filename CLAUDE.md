# Bingkai — panduan untuk Claude Code

Aplikasi desktop Windows (Electron) : viewer HEIC/HEVC, optimizer foto/video ala JPEGmini, konversi, toolkit PDF, arsip LZ4, watch folder.

## Perintah
- `scripts/setup.ps1` (Windows) / `scripts/setup.sh`: clone `reference/lz4`, `reference/openpdf`, `npm install`
- `npm start` jalankan; `npm test` unit test (node:test); `npm run dist` bangun installer

## Struktur
- `src/main.js` main process + IPC; `src/preload.js` allowlist channel (tambah channel baru di sini)
- `src/core/*` logika murni (optimizer, lz4frame, archive, pdftools, watcher, store, media)
- Edit Foto: `src/core/editgeom.js` (geometri murni: crop/rasio, putar+luruskan, matriks, rencana ekspor, validasi state), `editsvg.js` (objek gambar sebagai path SVG, dipakai canvas dan ekspor), `edithistory.js` (undo/redo). Ketiganya UMD: jalan di Node (test, ekspor) dan di renderer lewat `<script src="../core/...">`, jadi jangan pakai `require`/API Node di dalamnya. `editexport.js` = ekspor resolusi penuh dengan sharp (main process). UI: `src/renderer/edit.js|edit.css`. IPC: `edit:open`, `edit:export` (satu-satunya jalur menulis hasil edit; mode timpa meminta konfirmasi dari main).
- `src/core/wasm/lz4.wasm` hasil `native/build.sh` (di-commit); `src/core/pdfcompress.js` kompres PDF; `scripts/calibrate/` kalibrasi optimizer
- Thumbnail PDF di Explorer: `native/pdfthumb/` (DLL COM x64, hanya dibangun di CI karena butuh MSVC), `src/core/pdfthumb.js` (salin DLL ke `%LOCALAPPDATA%\Bingkai\pdfthumb\pdfthumb-<versi>.dll` + regsvr32, status dari registry), `build/installer.nsh` (opsi NSIS). IPC: `pdfthumb:status`, `pdfthumb:set`. regsvr32 wajib ditunggu dan exit code-nya diperiksa. Detail: docs/PDF-THUMBNAIL.md.
- `src/renderer/splash.html|css|js` splash screen (dibuka `createSplash()` di main.js, ditutup `revealMainWindow()` setelah ready-to-show, min. ~900 ms)
- Periksa pembaruan: `src/core/update.js` (semver + satu permintaan ke API GitHub, `fetch` disuntikkan). IPC `update:check`, `update:openReleases` (URL tetap di main). Hanya manual, jangan dipanggil saat startup.
- Versi di splash dikirim lewat query `?v=` dari `app.getVersion()`; jangan menulis nomor versi di HTML.
- Jangan ubah `build.appId` atau `nsis.perMachine`: Setup baru tidak lagi memperbarui di tempat.
- `src/renderer/*` UI; CSP ketat: tanpa inline style/script, gunakan class CSS
- `src/renderer/vendor/` dihasilkan `scripts/vendor.js`, jangan di-commit

## Aturan
- Folder `reference/` hanya bacaan. Jangan salin kode GPL/AGPL (CLI lz4, Ghostscript, poppler). Perbarui THIRD_PARTY_NOTICES.md bila menambah dependensi.
- Teks UI lewat `src/renderer/i18n.js` (id + en).
- Jalankan `npm test` sebelum commit.
- Belum diuji di Windows: Open with / file association, halaman wizard installer (termasuk opsi thumbnail PDF).

- Animasi wajib menghormati `prefers-reduced-motion`.
- Edit Foto: urutan operasi sharp bukan urutan panggilan. flop berjalan sebelum rotate, rotate sebelum extract, dan composite SEBELUM linear/recomb. `test/editexport.test.js` (penanda piksel untuk 8 orientasi x sudut luruskan) menjaga ini; jalankan setelah menyentuh `exportPlan` atau `editexport.js`.
- Setelah mengubah file di `src/core/` yang dipakai main process, restart aplikasi (modul di-cache `require`); memuat ulang jendela saja tidak cukup.

Lihat docs/ANALYSIS.md, docs/CALIBRATION.md, dan docs/PLAN.md.
