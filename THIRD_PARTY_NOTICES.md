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
| lz4 (`lib/lz4.c`, `lib/lz4hc.c`) | BSD-2-Clause | Dikompilasi ke `src/core/wasm/lz4.wasm` untuk level HC. Copyright (c) Yann Collet. CLI `lz4` (GPL-2.0) TIDAK dipakai |
| openpdf (referensi) | MIT | Hanya dipelajari: daftar alat PDF. Backend Ghostscript (AGPL), LibreOffice, poppler (GPL) TIDAK dibundel. Ghostscript hanya dipanggil sebagai program terpisah bila pengguna memasangnya sendiri |
| pdf-lib | MIT | Edit PDF |
| pdfjs-dist (pdf.js) | Apache-2.0 | Render PDF di renderer |
| chokidar | MIT | Watch folder |
| tar | ISC | Arsip .tar.lz4 |
| Windows.Data.Pdf (API Windows) | Komponen sistem Windows | Dipanggil oleh `native/pdfthumb` (thumbnail PDF di Explorer) lewat C++/WinRT dari Windows SDK. Tidak ada kode PDF pihak ketiga yang dibundel; DLL ditautkan statis ke runtime MSVC (`/MT`) |

JPEGmini adalah produk dan merek dagang pihak lain (proprietary). Bingkai tidak berafiliasi dengannya;
fitur optimasi di sini adalah implementasi independen berbasis pencarian kualitas JPEG dengan target SSIM.

## Lisensi lz4 (BSD-2-Clause)

Copyright (c) 2011-2023, Yann Collet. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
  disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
