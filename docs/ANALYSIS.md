# Analisis fitur: apa yang diambil dari mana

## JPEGmini (acuan perilaku, bukan kode)
| Fitur | Status di Bingkai |
|---|---|
| Kompres foto tanpa kehilangan tampilan | Ada: cari kualitas JPEG terendah yang memenuhi ambang metrik luma+kroma, dikalibrasi ke SSIMULACRA2 |
| Resize (sisi terpanjang / persen) | Ada |
| Hapus/pertahankan metadata | Ada |
| JPEG progresif | Ada |
| Lewati foto yang sudah terkompres | Ada (bpp < 0.9 atau hasil >= 97% ukuran asli) |
| Watch folder | Ada (chokidar, output `Bingkai-optimized`) |
| Preset batch | Ada (backup/web/social + custom) |
| Laporan CSV | Ada |
| Before/After | Ada |
| Kompres video | Ada (FFmpeg H.264/H.265) |

## lz4 (BSD-2 pustaka)
| Konsep | Status |
|---|---|
| Frame format (magic, FLG/BD, header checksum) | Ada, ditulis sendiri |
| Block size 64KB–4MB (-B4..-B7) | Ada |
| Block independent (-BI) | Ada (encoder); decoder juga mendukung dependent |
| Content checksum xxh32 | Ada |
| Skippable frame, concatenated frame | Decoder mendukung |
| Level HC (-3 .. -12) | Ada: lz4.c + lz4hc.c dikompilasi ke WASM (`native/`) |
| Multi-thread, dictionary | Belum |

## openpdf (MIT)
| Alat | Status |
|---|---|
| Merge, Split, Extract/Hapus/Putar halaman | Ada (pdf-lib) |
| Gambar -> PDF, PDF -> JPG/PNG | Ada |
| Kompres PDF | Ada: gambar JPEG/Flate, downsample, dedupe, deflate ulang, buang objek tak terpakai; Ghostscript opsional bila terpasang |
| Konversi Office, OCR, tanda tangan | Belum |
