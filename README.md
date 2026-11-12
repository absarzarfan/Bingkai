# Bingkai

Aplikasi desktop Windows untuk membuka, mengoptimalkan, dan mengonversi foto, video, PDF, serta arsip. Membuka HEIC/HEVC tanpa "HEVC Video Extensions" berbayar. Semua diproses lokal, tidak ada unggahan ke internet.

## Fitur

- **Lihat**: HEIC/HEIF, JPG, PNG, WebP, AVIF, GIF, BMP, TIFF, SVG, serta video MP4/MKV/MOV/WebM dan lainnya (mode kompatibilitas otomatis untuk HEVC).
- **Optimasi** (ala JPEGmini): kecilkan JPEG tanpa mengubah tampilan dengan mencari kualitas terendah yang memenuhi target SSIM. Level Best/High/Medium, resize, metadata, JPEG progresif, lewati foto yang sudah terkompres, preset, laporan CSV, perbandingan Sebelum/Sesudah. Video dikompres dengan H.264/H.265.
- **Konversi** foto dan video ke banyak format.
- **PDF**: gabung, pisah, ekstrak/hapus/putar halaman, gambar ke PDF, PDF ke JPG/PNG, kompres PDF.
- **Arsip**: kompres/ekstrak `.lz4` dan `.tar.lz4` (kompatibel dengan CLI `lz4`).
- **Otomasi**: watch folder yang mengoptimalkan foto/video baru secara otomatis.
- Tema gelap/terang bergaya Windows 10, bahasa Indonesia dan English.

## Menjalankan dari sumber

Butuh Node.js 22 atau lebih baru dan Git.

```powershell
git clone https://github.com/absarzarfan/bingkai.git
cd bingkai
scripts\setup.ps1      # clone referensi lz4 & openpdf + npm install
npm start
```

Di Linux/macOS: `scripts/setup.sh`. Folder `reference/` hanya untuk dibaca dan tidak ikut di-commit.

## Perintah

| Perintah | Fungsi |
| --- | --- |
| `npm start` | Jalankan aplikasi |
| `npm test` | Unit test |
| `npm run dist` | Bangun installer NSIS dan versi portable di `dist/` |

Tag `v*` di GitHub memicu build Windows dan rilis otomatis (`.github/workflows/build.yml`).

## Catatan teknis

- **Optimizer** dikalibrasi terhadap SSIMULACRA2 pada 43 gambar (Kodak + lainnya), metrik luma + kroma. Lihat `docs/CALIBRATION.md`; skrip kalibrasi ada di `scripts/calibrate/` untuk diulang dengan foto sendiri.
- **LZ4 HC** (level 1–12) berjalan lewat `src/core/wasm/lz4.wasm`, dikompilasi dari pustaka lz4 resmi (`native/build.sh`, butuh clang + wasm-ld hanya bila ingin membangun ulang).
- **Kompres PDF** bekerja tanpa Ghostscript: foto JPEG dan Flate dioptimasi, gambar besar diperkecil, gambar kembar digabung, stream dipadatkan, objek tak terpakai dibuang. Bila Ghostscript terpasang di PC, opsi tambahan muncul otomatis.

## Batasan

- Belum diuji di Windows (Open with, installer). Jalur Ghostscript belum diuji karena tidak tersedia di lingkungan pengembangan.
- Kompres PDF tidak men-subset font dan tidak mengubah gambar CMYK, 1-bit, atau berpalet.
- Korpus kalibrasi beresolusi rendah (≤ 1 MP); foto kamera besar belum terwakili.
- Tidak bisa menyimpan ke HEIC.

## Dokumentasi

`docs/CALIBRATION.md`, `docs/ANALYSIS.md` (pemetaan fitur dari lz4/openpdf/JPEGmini), `docs/PLAN.md`, `THIRD_PARTY_NOTICES.md`, `CLAUDE.md`.

## Lisensi

MIT. JPEGmini adalah merek pihak lain; Bingkai tidak berafiliasi dengannya.
