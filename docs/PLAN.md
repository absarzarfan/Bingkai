# Rencana

1. v2.0: optimizer, konversi, PDF, arsip LZ4, watch folder, tema Windows 10.
2. v2.1: LZ4 HC via WASM, optimizer terkalibrasi SSIMULACRA2 (luma+kroma), kompres PDF menyeluruh, polish UI dan animasi.
3. v2.3: splash screen, kartu Tentang/Credits, panduan install dan troubleshooting, rilis installer otomatis lewat GitHub Actions.
4. v2.4: Edit Foto: pangkas (bebas/rasio, grid sepertiga), putar/balik/luruskan, gambar (pena, stabilo, penghapus, panah, kotak, elips, teks), kecerahan/kontras/saturasi, undo/redo tak terbatas, bandingkan dengan asli. Non-destruktif dengan ekspor resolusi penuh; simpan sebagai salinan (default) atau timpa dengan konfirmasi; JPG/PNG/WebP, EXIF dihormati dan metadata dipertahankan.
5. v2.5: thumbnail PDF di Explorer (DLL native, saklar di Pengaturan, opsi installer; lihat docs/PDF-THUMBNAIL.md). Berikutnya: uji Windows (Open with, installer, Ghostscript), kalibrasi ulang dengan foto kamera 12-50 MP, lanjutan Edit Foto (zoom kanvas, pilih/pindah objek gambar, filter, metadata HEIC). v2.5.1: perbaikan build portable (peluncuran kedua menghapus file instance yang berjalan, sehingga PDF ke gambar gagal); CI memeriksa pdf.js di `win-unpacked`.
6. v2.6: versi di splash screen, tombol "Periksa pembaruan" (manual, GitHub Releases), verifikasi upgrade dan uninstall installer; perbaikan ekstrak `.tar.lz4` yang sesekali gagal (data stream hilang sebelum dekoder membaca).
7. v2.7: subset font PDF, blok LZ4 dependen dan multi-thread, OCR.
8. v3: code signing, auto-update, keluaran AVIF/WebP pada optimizer.
