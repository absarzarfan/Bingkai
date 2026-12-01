# Thumbnail PDF di File Explorer (v2.5.0)

Windows tidak membawa thumbnail PDF sendiri, dan Edge/Acrobat tidak selalu mendaftarkannya (lihat `PDF-THUMBNAIL-DIAGNOSIS.md`). Bingkai menyertakan thumbnail provider kecil yang menampilkan halaman pertama PDF sebagai ikon di Explorer.

## Cara kerja

- `native/pdfthumb/pdfthumb.cpp` adalah DLL COM x64 yang mengimplementasikan `IThumbnailProvider` dan `IInitializeWithStream`. Render memakai API bawaan Windows `Windows.Data.Pdf`, tanpa pustaka PDF tambahan.
- Pengamanan: PDF di atas 200 MB ditolak, sisi thumbnail dibatasi 4096 px, render dihentikan setelah 8 detik, PDF berpassword atau tanpa halaman gagal dengan tenang (Explorer menampilkan ikon biasa).
- Registrasi selalu per-pengguna (HKCU), tanpa hak admin. DLL mencadangkan handler `{e357fccd-a995-4576-b01f-234630154e96}` yang sudah ada dan mengembalikannya saat unregister.

## Mengaktifkan dan menonaktifkan

| Jalur | Perilaku |
|---|---|
| Installer NSIS | Halaman pilihan "Aktifkan thumbnail PDF di File Explorer" (bawaan: aktif). Mode senyap (`/S`) dan pembaruan memakai pilihan sebelumnya (`HKCU\Software\Bingkai\PdfThumb`). Uninstall melakukan unregister otomatis. |
| Pengaturan > "Thumbnail PDF di Explorer" | Saklar. Berlaku juga untuk versi portable. Status dibaca dari registry, bukan dari flag tersimpan. |

Keduanya menyalin DLL ke `%LOCALAPPDATA%\Bingkai\pdfthumb\pdfthumb-<versi>.dll` lalu menjalankan `regsvr32 /s /n /i:user <dll>` (unregister: `/u`). Salinan bernama versi dipakai supaya pembaruan aplikasi tidak menimpa file yang sedang dimuat Explorer. Versi lama dihapus setelah registrasi baru berhasil; bila terkunci, dibiarkan dan dibersihkan pada kesempatan berikutnya.

### regsvr32 harus ditunggu

`regsvr32` adalah program GUI, jadi pemanggilnya tidak otomatis menunggu. Kode aplikasi (`src/core/pdfthumb.js`) menunggu event `close` proses dan memeriksa exit code (batas waktu 30 detik, lalu proses dihentikan); installer memakai `ExecWait` yang mengembalikan exit code. Arti kode keluar regsvr32 dengan `/s`:

| Kode | Arti |
|---|---|
| 0 | Berhasil |
| 1 | Argumen salah |
| 2 | `OleInitialize` gagal |
| 3 | DLL tidak bisa dimuat (hilang, bukan x64, diblokir) |
| 4 | `DllInstall` tidak diekspor |
| 5 | `DllInstall` mengembalikan error |

Installer 32-bit memanggil `%WINDIR%\System32\regsvr32.exe` dengan redirect WOW64 dimatikan, karena DLL-nya x64. Bila registrasi gagal, aplikasi tetap terpasang, pilihan disimpan sebagai nonaktif, dan pengguna bisa mengaktifkan ulang dari Pengaturan.

## Build

DLL hanya dibangun dengan MSVC di CI (`.github/workflows/pdfthumb.yml` untuk branch fitur, job `release` di `build.yml` untuk tag). Job rilis menjalankan `pdfthumb_test.exe` (render, PDF rusak, registrasi HKCU), menyalin hasilnya ke `build/pdfthumb.dll`, dan electron-builder membungkusnya sebagai `resources/pdfthumb.dll` lewat `extraResources`. Build gagal bila DLL tidak ada di paket. `build/pdfthumb.dll` tidak di-commit.

Menjalankan aplikasi dari kode sumber tanpa DLL: saklar di Pengaturan nonaktif dengan penjelasan "tidak tersedia".

## Batasan

- Hanya Windows 64-bit (x64). Pada Windows ARM64 DLL x64 tidak bisa dimuat Explorer native.
- Thumbnail yang sudah ada di cache Explorer tidak langsung berganti. Segarkan folder atau mulai ulang Explorer; untuk memaksa, hapus `%LOCALAPPDATA%\Microsoft\Windows\Explorer\thumbcache_*.db` setelah menutup Explorer.
- Panel Preview (bukan thumbnail) dipegang preview handler lain (mis. Adobe) dan tidak diubah fitur ini.
- Installer dan alur pembaruan belum diuji pada mesin bersih; uji manual yang sudah dilakukan: thumbnail halaman pertama tampil di Explorer.
- Salinan DLL yang sedang dimuat Explorer saat uninstall bisa tertinggal di `%LOCALAPPDATA%\Bingkai\pdfthumb` (registry tetap bersih); aman dihapus manual.

## Uji manual (ringkas)

1. Aktifkan, segarkan cache thumbnail, buka folder berisi PDF: halaman pertama tampil.
2. PDF berpassword: ikon biasa, Explorer tidak macet.
3. Nonaktifkan: `reg query "HKCU\Software\Classes\CLSID\{B7769F3F-0A1A-4344-83CB-52CDD642D914}"` harus "unable to find", dan `HKCU\Software\Classes\.pdf\ShellEx` tidak berisi `{e357fccd-...}`.
