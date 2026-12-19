// ssasr-nx-installer (2026-11-28, the user: "make sure the installer gives the shaders compressed to save space ... like
// banjo"): the shaders' GLSL compressed against the release's dictionary (release/deko3d_glsl.dict, the native
// package's, trained on the shaders' GLSL), one zstd frame per shader, with wasm/zstd (wasm/src/zstd). The NRO reads
// such a package whole into memory (banjo_renut_deko3d.cpp OpenInstalled: version 2 with a dictionary), so it never
// reads a shader from the card while the game runs, and the package is about a tenth of the raw one (589 MB of GLSL to
// about 52 MB at level 9). banjo-nx's NRO does the same at its first start (renut-nx 2026-11-01); here the page does it.
export const GLSL_LEVEL = 9;

// mod: wasm/zstd.mjs's module; dict: the dictionary's bytes. Returns { dict, compress(bytes) -> Uint8Array frame }.
export function zstdPacker(mod, dict, level = GLSL_LEVEL) {
  const dp = mod._zs_malloc(dict.length);
  mod.HEAPU8.set(dict, dp);  // the dictionary is copied into zstd's own (ZSTD_createCDict); this copy stays for its life
  if (mod._zs_dict(dp, dict.length, level) !== 0) throw new Error('zstd: the shaders\' dictionary was refused');
  const compress = (bytes) => {
    const src = mod._zs_malloc(bytes.length);
    mod.HEAPU8.set(bytes, src);  // HEAPU8 read after each malloc: memory growth replaces it
    const cap = mod._zs_bound(bytes.length);
    const dst = mod._zs_malloc(cap);
    const n = mod._zs_compress(dst, cap, src, bytes.length);
    const out = n ? mod.HEAPU8.slice(dst, dst + n) : null;
    mod._zs_free(src);
    mod._zs_free(dst);
    if (!out) throw new Error('zstd: a shader could not be compressed');
    return out;
  };
  return { dict, compress };
}

// lotr-nx-installer (2026-12-19): a dictionary trained on the page from the shaders it made of the player's own disc
// (wasm/zstd zs_train: zstd's ZDICT_trainFromBuffer), so that the page publishes no dictionary made from a game's
// shaders. samples: Uint8Array[] in a stable order; every step-th is taken until `budget` bytes (zstd's advice: about
// 100 times the dictionary), so the same disc gives the same dictionary. Returns the dictionary's bytes.
export function trainDict(mod, samples, size = 131072, budget = 16 << 20) {
  let total = 0;
  for (const s of samples) total += s.length;
  const step = Math.max(1, Math.ceil(total / budget));
  const picked = [];
  let bytes = 0;
  for (let i = 0; i < samples.length && bytes < budget; i += step) {
    if (samples[i].length) { picked.push(samples[i]); bytes += samples[i].length; }
  }
  if (picked.length < 8) throw new Error('zstd: too few shaders to train a dictionary on');
  const data = mod._zs_malloc(bytes);
  const sizes = mod._zs_malloc(4 * picked.length);
  const dst = mod._zs_malloc(size);
  let at = 0;
  picked.forEach((s, i) => {
    mod.HEAPU8.set(s, data + at);  // HEAPU8 read after the mallocs: memory growth replaces it
    new Uint32Array(mod.HEAPU8.buffer, sizes, picked.length)[i] = s.length;
    at += s.length;
  });
  const n = mod._zs_train(dst, size, data, sizes, picked.length);
  const dict = n ? mod.HEAPU8.slice(dst, dst + n) : null;
  mod._zs_free(data);
  mod._zs_free(sizes);
  mod._zs_free(dst);
  if (!dict) throw new Error('zstd: no dictionary could be trained on the shaders');
  return dict;
}
