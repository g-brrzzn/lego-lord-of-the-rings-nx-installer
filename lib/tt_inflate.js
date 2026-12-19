// lotr-nx-installer (2026-12-18): TT Games' DFLT files, as LEGO The Lord of the Rings' archives (GAME*.DAT) store them
// (the port's tools/lotr_files.py and its NRO's lotr_tt_inflate.h, from stb_image's zlib decoder, public domain / MIT):
// a run of chunks, each 'DFLT', the stored size, the size (32 KB but the last; little endian), then a raw DEFLATE
// stream whose block types 0 and 2 are swapped (0 = dynamic codes, 2 = stored). A file's chunks share one window: a
// chunk's copies may reach into the chunks before it. A chunk whose stored size equals its size is kept as it is.

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163,
  195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// A canonical Huffman table, decoded 9 bits at a time with a slow path: { fast: Int32Array(512) (symbol << 4 | length,
// or -1), codes by length for the rest }.
function huffman(lengths) {
  const counts = new Uint16Array(16);
  for (const n of lengths) counts[n]++;
  counts[0] = 0;
  const next = new Uint16Array(16);
  let code = 0;
  for (let b = 1; b < 16; b++) { code = (code + counts[b - 1]) << 1; next[b] = code; }
  const fast = new Int32Array(512).fill(-1);
  const slow = new Map();
  for (let sym = 0; sym < lengths.length; sym++) {
    const n = lengths[sym];
    if (!n) continue;
    const c = next[n]++;
    // the code read from the stream comes least significant bit first: reverse it
    let r = 0;
    for (let k = 0; k < n; k++) r |= ((c >> k) & 1) << (n - 1 - k);
    if (n <= 9) {
      for (let fill = r; fill < 512; fill += 1 << n) fast[fill] = (sym << 4) | n;
    } else {
      slow.set((n << 16) | r, sym);
    }
  }
  return { fast, slow };
}

let FIXED = null;
function fixedTables() {
  if (!FIXED) {
    const lit = new Uint8Array(288);
    lit.fill(8, 0, 144); lit.fill(9, 144, 256); lit.fill(7, 256, 280); lit.fill(8, 280, 288);
    FIXED = { lit: huffman(lit), dist: huffman(new Uint8Array(30).fill(5)) };
  }
  return FIXED;
}

// One chunk into out[pos..pos+size): out holds the file's bytes so far (the shared window). Returns the new position.
function inflateChunk(src, out, pos, size) {
  const end = pos + size;
  let at = 0;
  let buf = 0;
  let cnt = 0;
  const need = (n) => {
    while (cnt < n) { buf |= (at < src.length ? src[at] : 0) << cnt; at++; cnt += 8; }
  };
  const bits = (n) => {
    need(n);
    const v = buf & ((1 << n) - 1);
    buf >>>= n; cnt -= n;
    return v;
  };
  const decode = (t) => {
    need(16);
    const e = t.fast[buf & 511];
    if (e >= 0) { const n = e & 15; buf >>>= n; cnt -= n; return e >> 4; }
    for (let n = 10; n <= 15; n++) {
      const s = t.slow.get((n << 16) | (buf & ((1 << n) - 1)));
      if (s !== undefined) { buf >>>= n; cnt -= n; return s; }
    }
    throw new Error('DFLT: bad Huffman code');
  };
  for (;;) {
    const final = bits(1);
    const raw = bits(2);
    const type = raw === 0 ? 2 : raw === 2 ? 0 : raw;  // back to DEFLATE's numbering
    if (type === 0) {
      // stored: to the byte boundary, LEN, NLEN, the bytes
      const drop = cnt & 7; buf >>>= drop; cnt -= drop;
      while (cnt >= 8) { at--; cnt -= 8; }  // bytes held in buf go back to the stream
      buf = 0; cnt = 0;
      const n = src[at] | (src[at + 1] << 8);
      at += 4;
      out.set(src.subarray(at, at + n), pos);
      pos += n; at += n;
    } else {
      let lit;
      let dist;
      if (type === 1) {
        ({ lit, dist } = fixedTables());
      } else if (type === 2) {
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let k = 0; k < hclen; k++) cl[ORDER[k]] = bits(3);
        const clt = huffman(cl);
        const lens = new Uint8Array(hlit + hdist);
        let k = 0;
        while (k < hlit + hdist) {
          const s = decode(clt);
          if (s < 16) lens[k++] = s;
          else if (s === 16) { const r = 3 + bits(2); const v = lens[k - 1]; for (let j = 0; j < r; j++) lens[k++] = v; }
          else if (s === 17) k += 3 + bits(3);
          else k += 11 + bits(7);
        }
        lit = huffman(lens.subarray(0, hlit));
        dist = huffman(lens.subarray(hlit));
      } else {
        throw new Error('DFLT: block type 3');
      }
      for (;;) {
        const s = decode(lit);
        if (s < 256) {
          out[pos++] = s;
        } else if (s === 256) {
          break;
        } else {
          const li = s - 257;
          const n = LEN_BASE[li] + (LEN_EXTRA[li] ? bits(LEN_EXTRA[li]) : 0);
          const d = decode(dist);
          const back = DIST_BASE[d] + (DIST_EXTRA[d] ? bits(DIST_EXTRA[d]) : 0);
          if (back > pos) throw new Error('DFLT: copy before the start of the file');
          for (let j = 0; j < n; j++, pos++) out[pos] = out[pos - back];
        }
      }
    }
    if (final || pos >= end) break;
  }
  if (pos !== end) throw new Error(`DFLT: a chunk gave ${size - (end - pos)} of ${size} bytes`);
  return pos;
}

// A file's stored bytes (its DFLT chunks) -> its `size` decoded bytes.
export function ttInflateFile(stored, size) {
  const out = new Uint8Array(size);
  const view = new DataView(stored.buffer, stored.byteOffset, stored.byteLength);
  let o = 0;
  let pos = 0;
  while (o < stored.length && pos < size) {
    if (stored[o] !== 0x44 || stored[o + 1] !== 0x46 || stored[o + 2] !== 0x4c || stored[o + 3] !== 0x54) {
      throw new Error(`DFLT: no chunk at ${o}`);
    }
    const zs = view.getUint32(o + 4, true);
    const s = view.getUint32(o + 8, true);
    const chunk = stored.subarray(o + 12, o + 12 + zs);
    if (zs === s) { out.set(chunk, pos); pos += s; } else { pos = inflateChunk(chunk, out, pos, s); }
    o += 12 + zs;
  }
  if (pos !== size) throw new Error(`DFLT: ${pos} of ${size} bytes`);
  return out;
}
