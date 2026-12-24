import { describe, expect, it } from 'vitest';
import { parseMesh, writeSTL } from '../src/geom/files';
import { rebuild, toSolid } from '../src/geom/kernel';
import { marginOnSurface, pointInLoop, selfCrosses } from '../src/geom/margin';
import { alignToPoints, flip } from '../src/geom/orient';
import { SAMPLE_IMPLANTS } from '../src/geom/sample';
import { supportAt } from '../src/geom/supports';
import { shade } from '../src/geom/surface';
import { applyDir, applyM4, dot, invertRigid, mulM4, norm, sub, type V3 } from '../src/geom/vec';
import { bar, loaded, M, raw, supports, work } from './fixture';

const TRUE_UP = norm([0.16, -0.22, 1]);

describe('loading', () => {
  it('takes a closed STL as it is', () => {
    expect(loaded.info).toMatchObject({ watertight: true, repaired: 'none' });
  });
  it('closes a small hole', () => {
    const torn = { pos: raw.pos, idx: raw.idx.slice(30) };
    const { info, solid } = toSolid(torn);
    expect(info.repaired).toBe('patched');
    expect(Math.abs(solid.volume() - loaded.solid.volume())).toBeLessThan(5);
  });
  it('turns an inside-out mesh the right way', () => {
    const idx = raw.idx.slice();
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    expect(toSolid({ pos: raw.pos, idx }).solid.volume()).toBeGreaterThan(0);
  });
  it('repairs scattered missing and flipped faces', () => {
    const idx = Array.from(raw.idx).filter((_, i) => Math.floor(i / 3) % 97 !== 0);
    for (let i = 0; i < idx.length; i += 3 * 41) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    const { info, solid } = toSolid({ pos: raw.pos, idx: new Uint32Array(idx) });
    expect(info.repaired).toBe('patched');
    expect(Math.abs(solid.volume() - loaded.solid.volume())).toBeLessThan(20);
  });
  it('rebuilds the surface as a last resort', () => {
    const t = performance.now();
    const m = rebuild({ pos: raw.pos, idx: raw.idx.slice(3000) }, 0.4)!;
    console.log('rebuild', Math.round(performance.now() - t), 'ms', m.volume(), loaded.solid.volume());
    expect(Math.abs(m.volume() / loaded.solid.volume() - 1)).toBeLessThan(0.02);
  });
  it('refuses a file without triangles', () => {
    expect(() => parseMesh(writeSTL(new Float32Array(0)), 'x.stl')).toThrow();
    expect(() => parseMesh(new ArrayBuffer(4), 'x.step')).toThrow(/STL, OBJ or PLY/);
  });
  it('round-trips through STL', () => {
    expect(parseMesh(writeSTL(shade(raw).pos), 'x.stl').idx.length).toBe(raw.idx.length);
  });
});

describe('orientation', () => {
  it('levels with the teeth up and the arch open to the back', () => {
    expect(applyDir(M, TRUE_UP)[2]).toBeGreaterThan(Math.cos((6 * Math.PI) / 180));
    expect(work.max[2]).toBeCloseTo(0, 2);
    // Nothing of the arch is in the middle at the back.
    expect(work.cast([0, work.min[1] + 3, 5], [0, 0, -1])).toBeNull();
  });
  it('flips over and back', () => {
    const f = flip(raw, M);
    expect(applyDir(f, TRUE_UP)[2]).toBeLessThan(-0.95);
    expect(applyDir(flip(raw, f), TRUE_UP)[2]).toBeGreaterThan(0.95);
  });
  it('aligns to marked cusp tips', () => {
    const pts: V3[] = [[-20, -10, 1], [20, -10, -1], [0, 20, 0], [0, 19, 0.02]];
    const m = alignToPoints(raw, M, pts);
    const rel = mulM4(m, invertRigid(M));
    const z = pts.slice(0, 3).map((p) => applyM4(rel, p)[2]);
    expect(Math.max(...z) - Math.min(...z)).toBeLessThan(0.05);
  });
});

describe('supports', () => {
  it('finds every screw channel and nothing else', () => {
    expect(supports).toHaveLength(SAMPLE_IMPLANTS.length);
    for (const s of supports) {
      expect(s.channelRadius).toBeGreaterThan(1.15);
      expect(s.channelRadius).toBeLessThan(1.35);
      expect(s.baseRadius).toBeGreaterThan(2.8);
      expect(s.baseRadius).toBeLessThan(3.4);
      expect(s.seat).toBeGreaterThan(1.4);
      expect(s.seat).toBeLessThan(2.6);
    }
  });
  it('snaps a click near a channel to that channel', () => {
    const t = supports[1];
    const s = supportAt(work, [t.base[0] + 1, t.base[1], t.base[2]], 'implant');
    expect(s.found).toBe(true);
    expect(dot(norm(sub(s.top, s.base)), norm(sub(t.top, t.base)))).toBeGreaterThan(0.995);
  });
  it('stands an upright support where there is no channel', () => {
    const p = work.cast([0, 18, -30], [0, 0, 1])!.p;
    const s = supportAt(work, p, 'implant');
    expect(s.found).toBe(false);
    expect(s.base[0]).toBeCloseTo(s.top[0]);
  });
});

describe('margin line', () => {
  it('proposes one simple loop around every support', () => {
    const loop = marginOnSurface(work, bar.margin.points, true).map((q) => q.p);
    expect(selfCrosses(loop)).toBe(false);
    for (const s of supports) expect(pointInLoop(loop, s.base[0], s.base[1])).toBe(true);
  });
  it('notices a loop that crosses itself', () => {
    expect(selfCrosses([[0, 0, 0], [2, 2, 0], [2, 0, 0], [0, 2, 0]])).toBe(true);
  });
});
