// lotr-nx-installer: lib/tt_inflate.js against the port's Python reader. node test/tt_inflate_node.mjs <cases.json>
// (cases: [{ file, offset, stored, size, sha }], made by the port's tools/lotr_files.py read_file).
import { readFileSync, openSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ttInflateFile } from '../lib/tt_inflate.js';
const cases = JSON.parse(readFileSync(process.argv[2], 'utf8'));
let bad = 0, bytes = 0;
const t0 = performance.now();
for (const c of cases) {
  const fd = openSync(c.file, 'r');
  const stored = new Uint8Array(c.stored);
  readSync(fd, stored, 0, c.stored, c.offset);
  const out = ttInflateFile(stored, c.size);
  bytes += out.length;
  const sha = createHash('sha256').update(out).digest('hex');
  if (sha !== c.sha) { bad++; console.log('DIFFERENT', c.name); }
}
const s = (performance.now() - t0) / 1000;
console.log(`${cases.length - bad} of ${cases.length} the same, ${(bytes / 1048576).toFixed(0)} MB in ${s.toFixed(1)} s (${(bytes / 1048576 / s).toFixed(0)} MB/s)`);
process.exit(bad ? 1 : 0);
