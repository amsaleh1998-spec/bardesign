import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type * as THREE from 'three';
import type { Tri } from './types';
import { weld } from './surface';

export const ACCEPT = '.stl,.obj,.ply';

export function parseMesh(bytes: ArrayBuffer, name: string): Tri {
  const ext = name.toLowerCase().split('.').pop();
  const parts: { pos: ArrayLike<number>; idx: ArrayLike<number> | null }[] = [];
  const push = (g: THREE.BufferGeometry) =>
    parts.push({ pos: g.getAttribute('position').array, idx: g.index ? g.index.array : null });
  if (ext === 'stl') push(new STLLoader().parse(bytes));
  else if (ext === 'ply') push(new PLYLoader().parse(bytes));
  else if (ext === 'obj')
    new OBJLoader().parse(new TextDecoder().decode(bytes)).traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) push(m.geometry);
    });
  else throw new Error('Use an STL, OBJ or PLY file.');
  let n = 0;
  for (const p of parts) n += p.idx ? p.idx.length : p.pos.length / 3;
  if (n < 12) throw new Error('This file has no triangles in it.');
  const soup = new Float32Array(n * 3);
  let k = 0;
  for (const p of parts) {
    const m = p.idx ? p.idx.length : p.pos.length / 3;
    for (let i = 0; i < m; i++) {
      const v = (p.idx ? p.idx[i] : i) * 3;
      soup[k++] = p.pos[v];
      soup[k++] = p.pos[v + 1];
      soup[k++] = p.pos[v + 2];
    }
  }
  for (let i = 0; i < soup.length; i++) if (!Number.isFinite(soup[i])) throw new Error('This file has broken coordinates.');
  return weld(soup, null);
}

/** Binary STL. `pos` is a triangle soup, 9 numbers per triangle. */
export function writeSTL(pos: ArrayLike<number>, title = 'BarDesign'): ArrayBuffer {
  const n = pos.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  for (let i = 0; i < Math.min(79, title.length); i++) dv.setUint8(i, title.charCodeAt(i) & 0x7f);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let f = 0; f < n; f++) {
    const i = f * 9;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true);
    dv.setFloat32(o + 4, ny / l, true);
    dv.setFloat32(o + 8, nz / l, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, pos[i + k], true);
    o += 50;
  }
  return buf;
}
