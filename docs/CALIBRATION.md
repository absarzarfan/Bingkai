# Kalibrasi optimizer

Optimizer mencari kualitas JPEG terendah yang skornya masih di atas ambang level. Skor dan ambang dikalibrasi
terhadap [SSIMULACRA2](https://github.com/cloudinary/ssimulacra2), metrik perseptual acuan.

## Metrik
`skor = 0.25·op + 0.5·hm + 0.125·hp + 0.125·cp`

- `op`: persentil ke-5 SSIM luma, jendela 8×8 digeser 4 px (melintasi batas blok JPEG, peka blocking)
- `hm`, `hp`: rata-rata dan persentil ke-5 SSIM luma pada setengah resolusi
- `cp`: persentil ke-5 SSIM kroma (Cb/Cr, setengah resolusi)

## Korpus dan hasil
43 gambar lossless: 24 Kodak + 19 foto dari scikit-image, scikit-learn, matplotlib. Tiap gambar di-encode pada
Q 32–96 (langkah 4), 4:4:4 dan 4:2:0 → 1.462 pasangan yang dinilai SSIMULACRA2.

| Level | Target SSIMULACRA2 | Ambang (fit) | Ambang dipakai | Q median | Skor rata-rata / minimum | Ukuran vs ideal |
|---|---|---|---|---|---|---|
| Best | 85 | 0.982 | 0.985 | 92 | 88.6 / 83.5 | ×1.33 |
| High | 78 | 0.970 | 0.973 | 88 | 81.8 / 75.4 | ×1.18 |
| Medium | 70 | 0.954 | 0.957 | 80 | 76.1 / 67.2 | ×1.26 |

Ambang dipilih agar ≥95% gambar memenuhi target. "Ukuran vs ideal" membandingkan dengan pemilihan kualitas
langsung memakai SSIMULACRA2. Metrik lama (luma saja) menghasilkan ×1.46 / ×1.65 / ×1.71 pada target yang sama.

## Keterbatasan yang diketahui
- Validasi silang (latih Kodak → uji 19 foto lain) hanya lolos 79–84% pada ambang hasil fit, sehingga margin 0.003 ditambahkan.
  Korpus 43 gambar masih kecil dan beresolusi rendah (≤ 1 MP); foto kamera 12–50 MP belum terwakili.
- SSIMULACRA2 adalah metrik, bukan uji mata manusia.

## Mengulang kalibrasi dengan foto sendiri
```
node scripts/calibrate/gen.js <folder-png-lossless> <folder-kerja>
pip install ssimulacra2 numpy
python3 scripts/calibrate/score.py <folder-png-lossless> <folder-kerja>
python3 scripts/calibrate/fit.py <folder-kerja>
```
Salin bobot dan ambang dari keluaran ke `W` dan `LEVELS` di `src/core/optimizer.js`.
