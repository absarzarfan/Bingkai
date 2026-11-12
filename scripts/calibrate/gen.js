'use strict';
// Langkah 1 kalibrasi: encode tiap gambar korpus pada rentang kualitas dan catat komponen metrik Bingkai.
// Pakai: node scripts/calibrate/gen.js <folder-gambar-lossless> <folder-kerja>
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { makeRef, components } = require('../../src/core/optimizer');

(async () => {
  const [src, work] = process.argv.slice(2);
  fs.mkdirSync(path.join(work, 'jpg'), { recursive: true });
  const rows = [];
  for (const name of fs.readdirSync(src).sort()) {
    const file = path.join(src, name);
    const { data, info } = await sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const raw = { data, width: info.width, height: info.height, channels: info.channels };
    const ref = makeRef(raw);
    for (const sub of ['4:4:4', '4:2:0']) {
      for (let q = 32; q <= 96; q += 4) {
        const buf = await sharp(data, { raw: info }).jpeg({ quality: q, mozjpeg: true, chromaSubsampling: sub }).toBuffer();
        const dec = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
        const out = `${path.parse(name).name}_${sub.replace(/:/g, '')}_${q}.jpg`;
        fs.writeFileSync(path.join(work, 'jpg', out), buf);
        rows.push({ image: name, sub, q, bytes: buf.length, pixels: info.width * info.height, jpg: out, ...components(ref, dec.data, dec.info.channels) });
      }
    }
    process.stderr.write(`${name}\n`);
  }
  fs.writeFileSync(path.join(work, 'components.json'), JSON.stringify(rows));
})();
