'use strict';
// Periksa pembaruan: hanya dipanggil saat tombol diklik, satu permintaan ke API GitHub, tanpa mengunduh apa pun.
const REPO = 'absarzarfan/Bingkai';
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
const TIMEOUT_MS = 10000;

function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(text).trim());
  if (!m) throw new Error(`Versi tidak valid: ${text}`);
  return { nums: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split('.') : [] };
}

// Urutan pra-rilis semver: angka dibandingkan sebagai angka, angka di bawah teks, daftar lebih pendek di bawah.
function comparePre(a, b) {
  if (!a.length || !b.length) return Math.sign(b.length - a.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const an = /^\d+$/.test(a[i]), bn = /^\d+$/.test(b[i]);
    if (an && bn && +a[i] !== +b[i]) return Math.sign(+a[i] - +b[i]);
    if (an !== bn) return an ? -1 : 1;
    if (!an && a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}

// -1 bila a lebih lama dari b, 0 sama, 1 lebih baru.
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return Math.sign(x.nums[i] - y.nums[i]);
  return comparePre(x.pre, y.pre);
}

// Hasil: { status: 'latest' | 'update' | 'offline' | 'ratelimit' | 'error', latest? }.
async function checkForUpdate({ current, fetchFn }) {
  let res;
  try {
    res = await fetchFn(API_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Bingkai' },
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (_) {
    return { status: 'offline' };
  }
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) return { status: 'ratelimit' };
  if (!res.ok) return { status: 'error' };
  try {
    const latest = String((await res.json()).tag_name).replace(/^v/, '');
    return { status: compareVersions(latest, current) > 0 ? 'update' : 'latest', latest };
  } catch (_) {
    return { status: 'error' };
  }
}

module.exports = { compareVersions, checkForUpdate, API_URL, RELEASES_URL };
