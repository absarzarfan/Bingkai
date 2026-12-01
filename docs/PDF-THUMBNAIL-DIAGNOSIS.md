# Diagnosis: thumbnail PDF dan panel preview di Explorer (v2.5.0)

Tanggal: 2026-12-01. Diperiksa di PC pengembang (Windows 10 Pro 19045), hanya baca, tanpa mengubah registry atau file.

## Keluhan
1. Ikon PDF di Explorer hanya ikon generik.
2. Panel preview menampilkan "The file you are attempting to preview could harm your computer...".

## Temuan

| Pemeriksaan | Hasil |
|---|---|
| Aplikasi PDF terpasang | Microsoft Edge 158, Adobe Acrobat XI Pro 11.0.23 |
| Handler PDF default user (UserChoice) | `MSEdgePDF` |
| ProgId lain di OpenWithProgids | `Acrobat.Document.11`, `ChromePDF` |
| Thumbnail provider (`{e357fccd-...}`) untuk `.pdf`, `MSEdgePDF`, `Acrobat.Document.11`, `ChromePDF` | **Tidak ada satu pun** (HKCU maupun HKLM) |
| Preview handler (`{8895b1c6-...}`) di `HKLM\...\.pdf\ShellEx` | `{DC6EFB56-...}` = Adobe PDF Preview Handler for Vista |
| CLSID Adobe preview handler | Terdaftar hanya di `WOW6432Node` (`pdfprevhndlr.dll`, 32-bit, file ada). Jalur 64-bit `InprocServer32` kosong |
| Preview handler terdaftar | Microsoft PDF Previewer dan Adobe PDF Preview Handler |
| Kebijakan Explorer (`DisableThumbnails`, `NoPreviewPane`) | Tidak diset. `IconsOnly = 0` (thumbnail aktif) |
| Policy `Attachments` | Hanya `ScanWithAntiVirus = 3` (HKLM), tidak menonaktifkan tanda zona |
| `Windows.Data.Pdf.dll` | Ada di System32 |
| PDF contoh (16 file di Downloads/Documents/Desktop) | 4 dari 16 bertanda `Zone.Identifier` `ZoneId=3` (Internet), 12 tanpa tanda |
| Compiler native (`cl`, `cmake`, `msbuild`, `clang`, `g++`, vswhere) | **Tidak ada** di PC ini |

## Kesimpulan

**Ikon generik.** Tidak ada thumbnail provider PDF yang terdaftar untuk handler mana pun yang dipakai. Windows tidak membawa thumbnail PDF sendiri. Edge dan Acrobat XI tidak mendaftarkannya di mesin ini. Penyebab ini terkonfirmasi lewat registry. Fitur thumbnail Bingkai memang mengisi celah ini.

**Pesan "could harm your computer".** Ini bukan masalah thumbnail. Dugaan kuat, belum terkonfirmasi di panel preview itu sendiri:
- Panel preview dipegang preview handler Adobe XI. Acrobat XI sudah tua dan mode terlindunginya menolak pratinjau file dari zona Internet.
- File yang bertanda `ZoneId=3` (4 dari 16 contoh) memicu penolakan itu. File tanpa tanda perlu dicoba satu per satu untuk membedakan.
- Preview handler ada di jalur 32-bit saja. Itu juga bisa membuat panel gagal pada Explorer 64-bit. Ini hipotesis kedua yang belum diuji.

Thumbnail provider tidak mengubah dua hal di atas. Fitur ini dibangun sebagai opsi tambahan, bukan perbaikan untuk pesan tersebut.

## Cara memastikan penyebab pesan (manual, oleh pengguna)
1. Pilih satu PDF yang bertanda Zone.Identifier, lihat panel preview: pesan muncul atau tidak.
2. Jalankan `Unblock-File -LiteralPath <file>` di PowerShell, lalu pilih ulang: jika pesan hilang, penyebabnya tanda zona.
3. Coba PDF tanpa tanda: jika tetap gagal, penyebabnya handler Adobe (jalur 32-bit atau mode terlindung).
4. Cek tanda: `Get-Content -LiteralPath <file> -Stream Zone.Identifier`.

## Batasan untuk pekerjaan berikutnya
- DLL native tidak bisa dibangun di PC ini (tanpa MSVC). Build hanya di GitHub Actions, jadi skrip build lokal tidak disediakan.
- Uji thumbnail dilakukan dengan DLL hasil CI (thumbnail halaman pertama tampil di Explorer). Integrasi ke aplikasi dan installer: lihat PDF-THUMBNAIL.md.
