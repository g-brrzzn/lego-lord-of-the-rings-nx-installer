// ssasr-nx-installer (2026-11-28, the user: "make sure the installer gives the shaders compressed to save space ... like
// banjo"): zstd's compressor with a dictionary, for lib/package.js. Each shader's GLSL is compressed against the
// release's dictionary (release/deko3d_glsl.dict) into its own frame, which the NRO unpacks with the same dictionary
// (banjo_renut_deko3d.cpp OpenInstalled: version 2 with a dictionary, held in memory). One dictionary and one context
// at a time; single-threaded. The frames: content size, no checksum, the dictionary's id.
#include <stdlib.h>

#include "zstd.h"
#include "zdict.h"

static ZSTD_CCtx *g_cctx;
static ZSTD_CDict *g_cdict;

void *zs_malloc(size_t n) { return malloc(n); }
void zs_free(void *p) { free(p); }
unsigned zs_version(void) { return ZSTD_versionNumber(); }
size_t zs_bound(size_t n) { return ZSTD_compressBound(n); }

// The dictionary and the level the frames are made with; 0, or -1 when zstd refuses them.
int zs_dict(const void *dict, size_t size, int level) {
  if (g_cdict) ZSTD_freeCDict(g_cdict);
  g_cdict = ZSTD_createCDict(dict, size, level);
  if (!g_cctx) g_cctx = ZSTD_createCCtx();
  return g_cdict && g_cctx ? 0 : -1;
}

// One frame of src into dst (capacity cap): its size, or 0 on an error.
size_t zs_compress(void *dst, size_t cap, const void *src, size_t n) {
  if (!g_cdict || !g_cctx) return 0;
  const size_t r = ZSTD_compress_usingCDict(g_cctx, dst, cap, src, n, g_cdict);
  return ZSTD_isError(r) ? 0 : r;
}

// lotr-nx-installer (2026-12-19): a dictionary trained here, from the shaders the page made of the player's own disc,
// so that no dictionary made from a game's shaders is published with the page. n samples, back to back in samples,
// their sizes in sizes; the dictionary (at most cap bytes) into dst. Its size, or 0 when zstd could not make one.
// ZDICT_trainFromBuffer: fastCover with its default parameters, as the port's tools (Python's compression.zstd
// train_dict); single-threaded and the same bytes for the same samples.
size_t zs_train(void *dst, size_t cap, const void *samples, const unsigned *sizes, unsigned n) {
  size_t *wide = malloc(sizeof(size_t) * (n ? n : 1));
  if (!wide) return 0;
  for (unsigned i = 0; i < n; i++) wide[i] = sizes[i];
  const size_t r = ZDICT_trainFromBuffer(dst, cap, samples, wide, n);
  free(wide);
  return ZDICT_isError(r) ? 0 : r;
}
