# Bingkai

Aplikasi desktop Windows untuk membuka, mengoptimalkan, dan mengonversi foto, video, PDF, serta arsip. Membuka HEIC/HEVC tanpa "HEVC Video Extensions" berbayar. Semua diproses lokal, tidak ada unggahan ke internet (lihat [Privasi](#privasi)).

## Fitur

- **Lihat**: HEIC/HEIF, JPG, PNG, WebP, AVIF, GIF, BMP, TIFF, SVG, serta video MP4/MKV/MOV/WebM dan lainnya (mode kompatibilitas otomatis untuk HEVC).
- **Edit foto**: pangkas (bebas atau rasio Asli, 1:1, 4:3, 3:2, 16:9, 9:16 dengan grid sepertiga), putar 90° / balik / luruskan (−45° sampai +45°), gambar (pena, stabilo, penghapus, panah, kotak, elips, teks), kecerahan, kontras, saturasi, undo/redo tak terbatas (`Ctrl+Z` / `Ctrl+Y`), Reset, dan bandingkan dengan aslinya (tahan tombol). Semua format foto yang bisa dilihat bisa diedit, termasuk HEIC. Non-destruktif: pratinjau di layar, hasil dirender ulang pada resolusi penuh saat disimpan, jadi foto 12-50 MP tetap lancar. Default menyimpan salinan `nama-edit.jpg` (tidak pernah menimpa file lain); menimpa file asli hanya dengan konfirmasi. Format JPG/PNG/WebP, kualitas JPG bisa diatur, orientasi EXIF dihormati, metadata dipertahankan kecuali Anda memilih menghapusnya.
- **Optimasi** (ala JPEGmini): kecilkan JPEG tanpa mengubah tampilan dengan mencari kualitas terendah yang memenuhi target SSIM. Level Best/High/Medium, resize, metadata, JPEG progresif, lewati foto yang sudah terkompres, preset, laporan CSV, perbandingan Sebelum/Sesudah. Video dikompres dengan H.264/H.265.
- **Konversi** foto dan video ke banyak format.
- **PDF**: gabung, pisah, ekstrak/hapus/putar halaman, gambar ke PDF, PDF ke JPG/PNG, kompres PDF.
- **Arsip**: kompres/ekstrak `.lz4` dan `.tar.lz4` (kompatibel dengan CLI `lz4`).
- **Thumbnail PDF di Explorer** (opsional): halaman pertama PDF tampil sebagai ikon di File Explorer. Dipilih saat install atau lewat saklar di Pengaturan, per-pengguna tanpa hak admin. Lihat `docs/PDF-THUMBNAIL.md`.
- **Otomasi**: watch folder yang mengoptimalkan foto/video baru secara otomatis.
- **Periksa pembaruan** (Pengaturan > Tentang): hanya saat diklik; memberi tahu bila ada versi baru dan membuka halaman Releases. Tidak mengunduh atau memasang apa pun sendiri.
- Tema gelap/terang bergaya Windows 10, bahasa Indonesia dan English.

## Cara install (mudah)

Untuk pengguna biasa, tanpa Node.js dan tanpa Git:

1. Buka halaman [Releases](https://github.com/absarzarfan/Bingkai/releases/latest).
2. Unduh **Bingkai-Setup-2.6.0.exe** (installer) atau **Bingkai-2.6.0-portable.exe** (tanpa instalasi).
3. Jalankan file tersebut. Bila Windows SmartScreen muncul ("Windows protected your PC"), klik **More info** lalu **Run anyway**. Peringatan ini muncul karena aplikasi belum ditandatangani (code signing).

**Memperbarui:** tutup Bingkai, lalu jalankan Setup versi baru. Versi lama diperbarui di tempat, tidak perlu uninstall, dan pengaturan tetap ada.

**Menghapus:** Settings > Apps & features > Bingkai > Uninstall. Registrasi thumbnail PDF ikut dibersihkan. Versi portable cukup dihapus filenya; matikan dulu saklar thumbnail PDF bila pernah diaktifkan.

## Privasi

Bingkai tidak mengirim file atau data pemakaian ke mana pun, dan tidak memeriksa pembaruan secara otomatis. Satu-satunya akses internet dari fitur aplikasi: saat tombol **Periksa pembaruan** diklik, dikirim satu permintaan ke `api.github.com` untuk membaca nomor rilis terbaru. GitHub menerima alamat IP Anda seperti pada kunjungan web biasa. Tombol **Buka halaman Releases** membuka browser Anda.

## Untuk developer

Butuh Node.js 22 atau lebih baru dan Git.

```powershell
git clone https://github.com/absarzarfan/Bingkai.git
cd Bingkai
scripts\setup.ps1      # clone referensi lz4 & openpdf + npm install
npm install            # bila belum dijalankan oleh setup
npm start              # jalankan aplikasi
npm run dist           # bangun installer di dist/
```

Di Linux/macOS: `scripts/setup.sh`. Folder `reference/` hanya untuk dibaca dan tidak ikut di-commit.

## Troubleshooting

| Masalah | Solusi |
| --- | --- |
| SmartScreen "Windows protected your PC" | Klik **More info** > **Run anyway**. |
| `Cannot create symbolic link` saat `npm run dist` | Aktifkan **Developer Mode** di Windows (Settings > For developers), atau jalankan PowerShell sebagai Administrator. |
| `ffmpeg-static` atau `electron-winstaller` tidak terpasang / install script diblokir | Setujui install script: `npm approve-scripts` (atau tambahkan ke `allowScripts` di `package.json`, sudah terisi untuk kedua paket ini), lalu `npm install` ulang. |
| `npm audit` menampilkan peringatan | Abaikan, jangan pakai `npm audit fix --force` karena dapat merusak versi Electron/sharp. |
| Portable 2.5.0: "PDF ke gambar" gagal (`Failed to fetch dynamically imported module`) | Terjadi setelah exe portable dijalankan lagi saat Bingkai masih terbuka. Pakai 2.5.1 atau lebih baru. |
| Aplikasi tidak mau terbuka kedua kali | Bingkai hanya mengizinkan satu jendela; jendela yang sudah ada akan dibawa ke depan. |

## Perintah

| Perintah | Fungsi |
| --- | --- |
| `npm start` | Jalankan aplikasi |
| `npm test` | Unit test |
| `npm run dist` | Bangun installer NSIS dan versi portable di `dist/` |

Tag `v*` di GitHub memicu build Windows dan rilis otomatis (`.github/workflows/build.yml`), termasuk membangun `pdfthumb.dll` dengan MSVC. `npm run dist` di PC sendiri tidak membangun DLL itu (butuh MSVC); tanpa `build/pdfthumb.dll`, installer jadi tanpa fitur thumbnail PDF.

## Catatan teknis

- **Optimizer** dikalibrasi terhadap SSIMULACRA2 pada 43 gambar (Kodak + lainnya), metrik luma + kroma. Lihat `docs/CALIBRATION.md`; skrip kalibrasi ada di `scripts/calibrate/` untuk diulang dengan foto sendiri.
- **Edit foto** menyimpan hanya daftar operasi kecil di atas foto asli (`src/core/editgeom.js`: putar/flip, luruskan, crop, penyesuaian; `editsvg.js`: objek gambar, semua dalam koordinat foto asli). Pratinjau digambar di canvas dari versi yang diperkecil; ekspor (`src/core/editexport.js`) memuat ulang foto asli dan menjalankan sharp pada resolusi penuh, lalu menempelkan lapisan gambar (SVG) di atasnya. Penulisan file hanya lewat main process (`edit:export`).
- **LZ4 HC** (level 1–12) berjalan lewat `src/core/wasm/lz4.wasm`, dikompilasi dari pustaka lz4 resmi (`native/build.sh`, butuh clang + wasm-ld hanya bila ingin membangun ulang).
- **Kompres PDF** bekerja tanpa Ghostscript: foto JPEG dan Flate dioptimasi, gambar besar diperkecil, gambar kembar digabung, stream dipadatkan, objek tak terpakai dibuang. Bila Ghostscript terpasang di PC, opsi tambahan muncul otomatis.

## Batasan

- Belum diuji di Windows: Open with / asosiasi file, dan halaman wizard installer (upgrade dan uninstall diuji dalam mode senyap). Jalur Ghostscript belum diuji karena tidak tersedia di lingkungan pengembangan.
- Kompres PDF tidak men-subset font dan tidak mengubah gambar CMYK, 1-bit, atau berpalet.
- Korpus kalibrasi beresolusi rendah (≤ 1 MP); foto kamera besar belum terwakili.
- Tidak bisa menyimpan ke HEIC.
- Edit foto: HEIC didekode tanpa EXIF-nya, jadi metadata tidak ikut ke hasil dan file HEIC hanya bisa disimpan sebagai salinan (JPG/PNG/WebP). Objek gambar tidak bisa dipilih atau dipindah setelah dibuat (hanya di-undo), dan kanvas edit belum punya zoom.

## Dokumentasi

`docs/PDF-THUMBNAIL.md`, `docs/PDF-THUMBNAIL-DIAGNOSIS.md`, `docs/CALIBRATION.md`, `docs/ANALYSIS.md` (pemetaan fitur dari lz4/openpdf/JPEGmini), `docs/PLAN.md`, `THIRD_PARTY_NOTICES.md`, `CLAUDE.md`.

## Lisensi

MIT. JPEGmini adalah merek pihak lain; Bingkai tidak berafiliasi dengannya.
