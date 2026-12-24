import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Tri } from './types';
import { transformPositions, type M4, type V3 } from './vec';

export interface Hit {
  t: number;
  p: V3;
  n: V3;
}

const ray = new THREE.Ray();
const tmp = new THREE.Vector3();
const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

/** A triangle mesh with a BVH for ray and closest-point queries. */
export class Surface {
  readonly geom: THREE.BufferGeometry;
  readonly bvh: MeshBVH;
  readonly min: V3;
  readonly max: V3;
  private pos: Float32Array;

  constructor(tri: Tri) {
    this.pos = tri.pos;
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(tri.pos, 3));
    this.geom.setIndex(new THREE.BufferAttribute(tri.idx.slice(), 1));
    this.bvh = new MeshBVH(this.geom);
    this.geom.computeBoundingBox();
    const b = this.geom.boundingBox!;
    this.min = [b.min.x, b.min.y, b.min.z];
    this.max = [b.max.x, b.max.y, b.max.z];
  }

  get triCount() {
    return this.geom.index!.count / 3;
  }

  corners(face: number): [V3, V3, V3] {
    const ix = this.geom.index!.array;
    const g = (k: number): V3 => {
      const i = ix[face * 3 + k] * 3;
      return [this.pos[i], this.pos[i + 1], this.pos[i + 2]];
    };
    return [g(0), g(1), g(2)];
  }

  /** Unit normal and area of a face. */
  faceNormal(face: number): { n: V3; area: number } {
    const [a, b, c] = this.corners(face);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1e-30;
    return { n: [nx / l, ny / l, nz / l], area: l / 2 };
  }

  /** First surface along a ray, whichever side it faces. */
  cast(o: V3, d: V3, near = 0, far = Infinity): Hit | null {
    ray.origin.set(o[0], o[1], o[2]);
    ray.direction.set(d[0], d[1], d[2]);
    const h = this.bvh.raycastFirst(ray, THREE.DoubleSide, near, far);
    if (!h) return null;
    const { n } = this.faceNormal(h.faceIndex!);
    return { t: h.distance, p: [h.point.x, h.point.y, h.point.z], n };
  }

  closest(p: V3): { p: V3; d: number; face: number } {
    tmp.set(p[0], p[1], p[2]);
    const r = this.bvh.closestPointToPoint(tmp, target as never)!;
    return { p: [r.point.x, r.point.y, r.point.z], d: r.distance, face: r.faceIndex };
  }

  /** Is the point inside the solid? Votes over three directions so a small hole does not decide. */
  inside(p: V3): boolean {
    let votes = 0;
    for (const d of DIRS) {
      ray.origin.set(p[0], p[1], p[2]);
      ray.direction.set(d[0], d[1], d[2]);
      const h = this.bvh.raycastFirst(ray, THREE.DoubleSide);
      if (!h) continue;
      const { n } = this.faceNormal(h.faceIndex!);
      if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0) votes++;
    }
    return votes >= 2;
  }
}
const DIRS: V3[] = [
  [0.267, 0.534, 0.802],
  [-0.802, 0.267, 0.534],
  [0.424, -0.566, -0.707],
];

export const transformTri = (m: M4, t: Tri): Tri => ({ pos: transformPositions(m, t.pos), idx: t.idx });

/** Merge vertices closer than `tol` and drop triangles that collapse. */
export function weld(pos: ArrayLike<number>, idx: ArrayLike<number> | null, tol = 1e-4): Tri {
  const nIn = pos.length / 3;
  const map = new Uint32Array(nIn);
  const out = new Float32Array(pos.length);
  let size = 1;
  while (size < nIn * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const keys = new Int32Array(nIn * 3);
  let n = 0;
  for (let i = 0; i < nIn; i++) {
    const x = Math.round(pos[i * 3] / tol) | 0;
    const y = Math.round(pos[i * 3 + 1] / tol) | 0;
    const z = Math.round(pos[i * 3 + 2] / tol) | 0;
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
    for (;;) {
      const v = table[h];
      if (v < 0) {
        table[h] = n;
        keys[n * 3] = x;
        keys[n * 3 + 1] = y;
        keys[n * 3 + 2] = z;
        out[n * 3] = pos[i * 3];
        out[n * 3 + 1] = pos[i * 3 + 1];
        out[n * 3 + 2] = pos[i * 3 + 2];
        map[i] = n++;
        break;
      }
      if (keys[v * 3] === x && keys[v * 3 + 1] === y && keys[v * 3 + 2] === z) {
        map[i] = v;
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  const m = idx ? idx.length : nIn;
  const tris = new Uint32Array(m);
  let k = 0;
  for (let i = 0; i + 2 < m; i += 3) {
    const a = map[idx ? idx[i] : i];
    const b = map[idx ? idx[i + 1] : i + 1];
    const c = map[idx ? idx[i + 2] : i + 2];
    if (a === b || b === c || a === c) continue;
    tris[k++] = a;
    tris[k++] = b;
    tris[k++] = c;
  }
  return { pos: out.slice(0, n * 3), idx: tris.slice(0, k) };
}

/** Corner normals that stay sharp across edges steeper than `crease` degrees. */
export function shade(tri: Tri, crease = 38): { pos: Float32Array; nor: Float32Array } {
  const { pos, idx } = tri;
  const nt = idx.length / 3;
  const fn = new Float32Array(nt * 3);
  const fa = new Float32Array(nt);
  const count = new Uint32Array(pos.length / 3 + 1);
  for (let f = 0; f < nt; f++) {
    const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z) || 1e-30;
    fn[f * 3] = x / l;
    fn[f * 3 + 1] = y / l;
    fn[f * 3 + 2] = z / l;
    fa[f] = l;
    for (let k = 0; k < 3; k++) count[idx[f * 3 + k] + 1]++;
  }
  for (let i = 1; i < count.length; i++) count[i] += count[i - 1];
  const fill = count.slice();
  const adj = new Uint32Array(nt * 3);
  for (let f = 0; f < nt; f++) for (let k = 0; k < 3; k++) adj[fill[idx[f * 3 + k]]++] = f;
  const cos = Math.cos((crease * Math.PI) / 180);
  const op = new Float32Array(nt * 9);
  const on = new Float32Array(nt * 9);
  for (let f = 0; f < nt; f++) {
    const x = fn[f * 3], y = fn[f * 3 + 1], z = fn[f * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const v = idx[f * 3 + k];
      let sx = 0, sy = 0, sz = 0;
      for (let j = count[v]; j < count[v + 1]; j++) {
        const g = adj[j];
        const gx = fn[g * 3], gy = fn[g * 3 + 1], gz = fn[g * 3 + 2];
        if (gx * x + gy * y + gz * z >= cos) {
          sx += gx * fa[g];
          sy += gy * fa[g];
          sz += gz * fa[g];
        }
      }
      const l = Math.hypot(sx, sy, sz);
      const o = f * 9 + k * 3;
      on[o] = l ? sx / l : x;
      on[o + 1] = l ? sy / l : y;
      on[o + 2] = l ? sz / l : z;
      op[o] = pos[v * 3];
      op[o + 1] = pos[v * 3 + 1];
      op[o + 2] = pos[v * 3 + 2];
    }
  }
  return { pos: op, nor: on };
}
