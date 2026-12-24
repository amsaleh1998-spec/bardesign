import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { cutAll } from '../src/geom/cut';
import { parseMesh, writeSTL } from '../src/geom/files';
import { toSolid } from '../src/geom/kernel';
import { build, makePlan, preview, proposeForm } from '../src/geom/separator';
import type { Form, Refine } from '../src/geom/types';
import { bar, solid, work } from './fixture';

/** Cut the demo case and check both halves are whole, closed, and add up. */
export function cutCase(name: string, refine: Partial<Refine>, form: Partial<Form> = {}) {
  it(`cuts into one bar and one superstructure: ${name}`, () => {
    const plan = makePlan(work, bar);
    const b = { ...bar, form: { ...proposeForm(work, bar, plan), ...form }, refine: { ...bar.refine, ...refine } };
    const pv = preview(build(work, b, plan, 'preview'));
    const t = performance.now();
    const { result: r } = cutAll(solid, work, [b], () => plan, () => {});
    console.log(name, `${Math.round(performance.now() - t)} ms`, pv.info, r.report.bars[0]);
    mkdirSync('e2e/out', { recursive: true });
    writeFileSync(`e2e/out/bar-${name}.stl`, new Uint8Array(writeSTL(r.bars[0].mesh.pos)));
    expect(pv.info.perforated).toBe(0);
    expect(pv.info.undercutArea).toBeLessThan(pv.info.area * 0.01);
    expect(r.report.warnings).toEqual([]);
    expect(r.report.bars[0].pieces).toBe(1);
    expect(r.report.superPieces).toBe(1);
    // What goes missing between the two halves is the cement gap plus the engraved pattern.
    const lost = solid.volume() - r.report.bars[0].volume - r.report.superVolume;
    const gap = b.refine.cementGap * pv.info.area;
    const deep = { none: 0, grooves: b.refine.grooveDepth, cells: b.refine.cellDepth }[b.refine.retention];
    expect(lost).toBeGreaterThan(gap * 0.6);
    expect(lost).toBeLessThan(gap * 1.1 + deep * pv.info.area * 0.6);
    for (const m of [r.bars[0].mesh.pos, r.superstructure.pos])
      expect(toSolid(parseMesh(writeSTL(m), 'a.stl')).info.repaired).toBe('none');
  });
}
