# Clone repo referensi ke .\reference lalu install dependensi.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force reference | Out-Null
if (-not (Test-Path reference/lz4/.git))     { git clone --depth 1 https://github.com/lz4/lz4.git reference/lz4 }
if (-not (Test-Path reference/openpdf/.git)) { git clone --depth 1 https://github.com/fatihalp/openpdf.git reference/openpdf }
npm install
Write-Host 'Selesai. Jalankan: npm start'
