# Pemberitahuan Pihak Ketiga

Bingkai dirilis dengan lisensi MIT. Komponen berikut digunakan atau dijadikan referensi.
Periksa ulang lisensi versi terbaru sebelum merilis binari.

| Komponen | Lisensi | Catatan |
|---|---|---|
| Electron | MIT | Runtime aplikasi |
| sharp / libvips / mozjpeg | Apache-2.0 / LGPL-3.0 / BSD | Pengolahan gambar; libvips dimuat sebagai pustaka dinamis |
| heic-decode / libheif (wasm) | MIT / LGPL-3.0 | Dekode HEIC |
| ffmpeg-static (FFmpeg) | GPL-3.0 (build statis) | Konversi/kompres video. Binari FFmpeg tidak dimodifikasi; kode sumber tersedia di https://ffmpeg.org. Periksa kewajiban GPL/LGPL sebelum mendistribusikan |
| lz4js | ISC | Algoritma blok LZ4; frame format ditulis sendiri |
| lz4 (referensi) | BSD-2-Clause (pustaka) | Hanya dipelajari: spesifikasi frame format. CLI `lz4` berlisensi GPL-2.0 dan TIDAK dipakai |
| openpdf (referensi) | MIT | Hanya dipelajari: daftar alat PDF. Backend Ghostscript (AGPL), LibreOffice, poppler (GPL) TIDAK dibundel |
| pdf-lib | MIT | Edit PDF |
| pdfjs-dist (pdf.js) | Apache-2.0 | Render PDF di renderer |
| chokidar | MIT | Watch folder |
| tar | ISC | Arsip .tar.lz4 |

JPEGmini adalah produk dan merek dagang pihak lain (proprietary). Bingkai tidak berafiliasi dengannya;
fitur optimasi di sini adalah implementasi independen berbasis pencarian kualitas JPEG dengan target SSIM.
