/**
 * Writes the made-up All-on-4 arch twice: samples/demo.stl for tests and for uploading by hand,
 * and public/demo.json (the same bytes, gzipped, as base64) behind "Open the demo case".
 * JSON because some hosts, claude.ai artifacts among them, will not serve a page an .stl file.
 */
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { writeSTL } from '../src/geom/files';
import { initKernel } from '../src/geom/kernel';
import { sampleHybrid } from '../src/geom/sample';

await initKernel();
const t = sampleHybrid(0.32);
const soup = new Float32Array(t.idx.length * 3);
t.idx.forEach((v, i) => soup.set(t.pos.subarray(v * 3, v * 3 + 3), i * 3));
const stl = new Uint8Array(writeSTL(soup, 'BarDesign demo arch'));
writeFileSync('samples/demo.stl', stl);
writeFileSync('public/demo.json', JSON.stringify({ gzip: gzipSync(stl, { level: 9 }).toString('base64') }));
console.log(`demo arch: ${t.idx.length / 3} triangles`);
