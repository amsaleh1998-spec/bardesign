/** Writes public/demo.stl, the made-up All-on-4 arch behind "Open the demo case". */
import { writeFileSync } from 'node:fs';
import { writeSTL } from '../src/geom/files';
import { initKernel } from '../src/geom/kernel';
import { sampleHybrid } from '../src/geom/sample';

await initKernel();
const t = sampleHybrid(0.32);
const soup = new Float32Array(t.idx.length * 3);
t.idx.forEach((v, i) => soup.set(t.pos.subarray(v * 3, v * 3 + 3), i * 3));
writeFileSync('public/demo.stl', new Uint8Array(writeSTL(soup, 'BarDesign demo arch')));
console.log(`public/demo.stl: ${t.idx.length / 3} triangles`);
