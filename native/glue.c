/* Perekat WASM untuk Bingkai: mengekspor kompresi/dekompresi blok LZ4 dari pustaka lz4 (BSD-2-Clause).
 * State dialokasikan statis sehingga tidak butuh libc. */
#include "lz4.h"
#include "lz4hc.h"
#include <string.h>
#include <stdlib.h>

void *memcpy(void *d, const void *s, size_t n) { return __builtin_memcpy(d, s, n); }
void *memmove(void *d, const void *s, size_t n) { return __builtin_memmove(d, s, n); }
void *memset(void *d, int c, size_t n) { return __builtin_memset(d, c, n); }
int memcmp(const void *a, const void *b, size_t n) {
  const unsigned char *x = a, *y = b;
  for (size_t i = 0; i < n; i++) if (x[i] != y[i]) return x[i] - y[i];
  return 0;
}
/* Tidak dipakai (semua jalur memakai extState), hanya agar tautan lengkap. */
void *malloc(size_t n) { (void)n; return 0; }
void *calloc(size_t a, size_t b) { (void)a; (void)b; return 0; }
void free(void *p) { (void)p; }

static LZ4_stream_t fastState;
static LZ4_streamHC_t hcState;

__attribute__((export_name("bk_bound"))) int bk_bound(int n) { return LZ4_compressBound(n); }

/* level 1..2 = cepat (akselerasi), 3..12 = HC */
__attribute__((export_name("bk_compress")))
int bk_compress(const char *src, int srcLen, char *dst, int dstCap, int level) {
  if (level < 3) return LZ4_compress_fast_extState(&fastState, src, dst, srcLen, dstCap, 1);
  return LZ4_compress_HC_extStateHC(&hcState, src, dst, srcLen, dstCap, level);
}

__attribute__((export_name("bk_decompress")))
int bk_decompress(const char *src, int srcLen, char *dst, int dstCap, const char *dict, int dictLen) {
  return LZ4_decompress_safe_usingDict(src, dst, srcLen, dstCap, dict, dictLen);
}
