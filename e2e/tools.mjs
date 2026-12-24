/** Hand tools in the built app: uploads, clicks on the model, freehand, brush, a second bar, cancel. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { preview } from 'vite';

const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require(`${execSync('npm root -g').toString().trim()}/playwright`);
}
const OUT = 'e2e/out';
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
const browser = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const button = (name) => page.getByRole('button', { name, exact: true });
const doc = () => page.evaluate(() => window.__viewer.s.doc);
const bar = async () => {
  const d = await doc();
  return d.bars.find((b) => b.id === d.active);
};
/** Screen spot of a point on the part, found by casting straight at it. */
const spot = async (x, y, side) => {
  await idle();
  return page.evaluate(([x, y, side]) => {
    const v = window.__viewer;
    const s = v.s.surface;
    const h = s.cast([x, y, side > 0 ? s.max[2] + 5 : s.min[2] - 5], [0, 0, -side]);
    return h && v.screen(h.p);
  }, [x, y, side]);
};
const idle = () => page.waitForFunction(() => !document.querySelector('.busy') && !window.__viewer?.moving, null, { timeout: 60000 });

try {
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await button('New case').click();
  await page.fill('#patient', 'Sample Patient');
  await page.fill('#label', 'Bench test');
  await page.setInputFiles('#part', 'samples/demo.stl');
  await page.setInputFiles('#jaw', 'samples/demo.stl');
  await button('Open in the studio').click();
  await button('Level automatically').click({ timeout: 60000 });
  await idle();

  // Cusp marks and aligning to them.
  for (const [x, y] of [[-27, -20], [27, -20], [0, 21]]) {
    const p = await spot(x, y, 1);
    await page.mouse.click(p.x, p.y);
  }
  assert.equal((await doc()).marks.length, 3);
  await button('Align to 3 points').click();
  await idle();
  await button('Use this orientation').click();

  // A support by clicking in a channel, then one by hand, then remove it.
  await page.waitForTimeout(200);
  await idle();
  const ch = await page.evaluate(async () => {
    const v = window.__viewer;
    return v.s.surface.min;
  });
  assert(ch);
  await button('Search all supports').click();
  await page.getByText('4 on implants').waitFor({ timeout: 60000 });
  const s0 = (await bar()).supports[0];
  await page.locator('.supports button').first().click();
  await button('Remove this support').click();
  assert.equal((await bar()).supports.length, 3);
  await button('Implant').click();
  await idle();
  const top = await page.evaluate((t) => window.__viewer.screen(t), s0.top);
  await page.mouse.click(top.x, top.y + 6);
  await page.waitForFunction(() => window.__viewer.s.doc.bars[0].supports.length === 4, null, { timeout: 20000 });
  const back = (await bar()).supports.at(-1);
  assert(back.found, 'the click snapped to the channel');
  assert(Math.hypot(back.base[0] - s0.base[0], back.base[1] - s0.base[1]) < 0.4);
  // Drag its gold end: the axis leans.
  await idle();
  const tip = await page.evaluate(() => {
    const v = window.__viewer;
    const q = v.s.doc.bars[0].supports.at(-1);
    const L = Math.hypot(...q.top.map((x, i) => x - q.base[i]));
    return v.screen(q.top.map((x, i) => x + ((x - q.base[i]) / L) * 2.5));
  });
  await page.mouse.move(tip.x, tip.y);
  await page.mouse.down();
  await page.mouse.move(tip.x + 25, tip.y, { steps: 4 });
  await page.mouse.up();
  assert.notDeepEqual((await bar()).supports.at(-1).top, back.top);
  await page.keyboard.press('Control+z');
  assert.deepEqual((await bar()).supports.at(-1).top, back.top);
  await page.keyboard.press('Escape');

  // Freehand: a closed loop drawn over the right-hand implants only.
  await button('Margin line').first().click();
  await page.getByRole('radio', { name: 'Freehand' }).click();
  const loop = [];
  for (const [x, y] of [[-27.5, -16], [-26.5, -5], [-22, 7], [-15.5, 16.2], [-10.5, 17], [-9.8, 11.5], [-15, 7.5], [-19.8, -3], [-21.6, -16], [-27, -17]])
    loop.push(await spot(x, y, -1));
  await page.mouse.move(loop[0].x, loop[0].y);
  await page.mouse.down();
  for (const p of loop.slice(1)) await page.mouse.move(p.x, p.y, { steps: 14 });
  await page.mouse.up();
  await page.getByText(/Closed loop/).waitFor();
  const drawn = (await bar()).margin.points.length;
  // Points: click the line to add one, right-click to remove it.
  await page.getByRole('radio', { name: 'Points' }).click();
  await idle();
  const mid = await page.evaluate(() => {
    const v = window.__viewer;
    const m = v.s.doc.bars[0].margin.points;
    let best = 0, at = 0;
    m.forEach((p, i) => {
      const q = m[(i + 1) % m.length];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d > best) (best = d), (at = i);
    });
    const a = m[at], b = m[(at + 1) % m.length];
    return v.screen(a.map((x, k) => (x + b[k]) / 2));
  });
  await page.mouse.click(mid.x, mid.y);
  assert.equal((await bar()).margin.points.length, drawn + 1);
  await page.mouse.click(mid.x, mid.y, { button: 'right' });
  assert.equal((await bar()).margin.points.length, drawn);

  // Second bar on the other side.
  await button('Add bar').click();
  await button('Margin line').first().click();
  await page.getByRole('radio', { name: 'Freehand' }).click();
  await page.mouse.move(0, 0);
  const other = [];
  for (const [x, y] of [[27.5, -16], [26.5, -5], [22, 7], [15.5, 16.2], [10.5, 17], [9.8, 11.5], [15, 7.5], [19.8, -3], [21.6, -16], [27, -17]])
    other.push(await spot(x, y, -1));
  await page.mouse.move(other[0].x, other[0].y);
  await page.mouse.down();
  for (const p of other.slice(1)) await page.mouse.move(p.x, p.y, { steps: 14 });
  await page.mouse.up();
  await page.getByText(/Closed loop/).waitFor();
  await page.screenshot({ path: `${OUT}/tools-1-two-bars.png` });
  await button('Form').first().click();
  await page.getByText('Thinnest over the bar').waitFor({ timeout: 60000 });
  await page.getByRole('radio', { name: 'Rail' }).click();
  await page.waitForTimeout(300);
  await page.waitForSelector('[aria-busy=false]', { timeout: 60000 });
  await page.screenshot({ path: `${OUT}/tools-2-rail.png` });

  // Brush some material on.
  await button('Refine').first().click();
  await button('Add').click();
  await page.waitForTimeout(100);
  await idle();
  const on = await page.evaluate(() => {
    const v = window.__viewer;
    const b = v.s.doc.bars[1];
    const p = v.sepSource.pos;
    // The highest vertex near the middle of the bar.
    let best = [0, 0, -1e9];
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - b.margin.points[2][1]) < 3 && p[i + 2] > best[2]) best = [p[i], p[i + 1], p[i + 2]];
    return v.screen(best);
  });
  await page.mouse.move(on.x, on.y + 4);
  await page.mouse.down();
  await page.mouse.move(on.x + 12, on.y + 8, { steps: 5 });
  await page.mouse.up();
  assert((await bar()).dabs.length > 0, 'the brush leaves marks');
  await page.waitForTimeout(400);
  await button('Cut all bars').waitFor({ timeout: 60000 });
  await page.keyboard.press('Escape');

  // Cancel a cut, then cut for real.
  await button('Cut all bars').click();
  await page.waitForTimeout(500);
  await button('Cancel').click();
  await button('Cut all bars').click({ timeout: 60000 });
  await page.getByText('2 bars and the superstructure').waitFor({ timeout: 90000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/tools-3-result.png` });

  // Changing the design throws the old result away.
  await page.keyboard.press('Control+z');
  await page.getByRole('heading', { name: 'Refine' }).waitFor();
  assert.equal(await page.evaluate(() => window.__viewer.s.result), null);

  // Trash and restore.
  await button('Back to all cases').click();
  await button('Move Bench test to trash').click();
  await page.getByRole('tab', { name: /Trash/ }).click();
  await button('Move Bench test back to active').click();
  assert.deepEqual(errors, []);
  console.log('ok');
} catch (e) {
  await page.screenshot({ path: `${OUT}/tools-failed.png` });
  console.log(errors);
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  process.exit();
}
