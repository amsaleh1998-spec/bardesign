import { expect, it } from 'vitest';
import { build, cantilevers, makePlan, preview } from '../src/geom/separator';
import type { V3 } from '../src/geom/vec';
import { bar, work } from './fixture';

const plan = makePlan(work, bar);

it('flags undercuts when the top is pushed sideways, and fills them', () => {
  const lean = { ...bar, form: { ...bar.form, moveX: 1 }, refine: { ...bar.refine, direction: [0, 0, 1] as V3 } };
  const a = build(work, lean, plan, 'preview').info.undercutArea;
  const b = build(work, { ...lean, refine: { ...lean.refine, fillUndercuts: true } }, plan, 'preview').info.undercutArea;
  console.log('undercut', a, '->', b);
  expect(a).toBeGreaterThan(100);
  // What stays is slivers where the trimmed wall meets the margin line.
  expect(b).toBeLessThan(a * 0.1);
});

it('tilts the pull direction to escape a leaning wall', () => {
  const lean = { ...bar, form: { ...bar.form, moveX: 0.6, topTaper: 4 } };
  const i = build(work, lean, plan, 'preview').info;
  expect(i.directionTilt).toBeGreaterThan(2);
  expect(i.direction[0]).toBeGreaterThan(0);
});

it('stops the finish step at what the shoulder carries', () => {
  const i = build(work, { ...bar, form: { ...bar.form, finishStep: 0.9 } }, plan, 'preview').info;
  expect(i.stepUsed).toBe(i.maxStep);
  expect(i.maxStep).toBeLessThan(0.9);
});

it('marks a bar that comes through the teeth', () => {
  const i = build(work, { ...bar, form: { ...bar.form, height: 12 } }, plan, 'preview').info;
  expect(i.perforated).toBeGreaterThan(0.05);
  expect(i.warnings.join()).toMatch(/through the teeth/);
});

it('adds and removes material under the brush', () => {
  const p: V3 = [...plan.centre[Math.floor(plan.centre.length / 2)]] as V3;
  p[2] = plan.zRef + bar.form.height;
  const top = (kind: 'add' | 'remove') => {
    const m = preview(build(work, { ...bar, dabs: [{ p, r: 2, kind, amount: 0.4 }] }, plan, 'preview')).mesh.pos;
    let z = -Infinity;
    for (let i = 0; i < m.length; i += 3) if (Math.hypot(m[i] - p[0], m[i + 1] - p[1]) < 0.4) z = Math.max(z, m[i + 2]);
    return z - p[2];
  };
  expect(top('add')).toBeGreaterThan(0.2);
  expect(top('remove')).toBeLessThan(-0.2);
});

it('measures the cantilevers behind the last implants', () => {
  const c = cantilevers(plan, bar);
  console.log(c);
  expect(c.length).toBeGreaterThan(90);
  for (const e of c.ends) {
    expect(e).toBeGreaterThan(10);
    expect(e).toBeLessThan(30);
  }
});
