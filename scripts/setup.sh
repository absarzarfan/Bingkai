#!/usr/bin/env bash
# Clone repo referensi ke ../reference (dibaca saja, tidak dibundel).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p reference
[ -d reference/lz4/.git ]    || git clone --depth 1 https://github.com/lz4/lz4.git reference/lz4
[ -d reference/openpdf/.git ] || git clone --depth 1 https://github.com/fatihalp/openpdf.git reference/openpdf
npm install
echo "Selesai. Jalankan: npm start"
