/**
 * Drives the built app through a whole case in Chromium: demo arch in, two STL files out.
 * Run `npm run build` first. Needs Playwright, either installed here or globally.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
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
const phone = process.argv.includes('--phone');
// --calm runs as someone who has asked their system for less motion.
const calm = process.argv.includes('--calm');
const OUT = 'e2e/out';
mkdirSync(OUT, { recursive: true });
// E2E_URL=https://… runs against a copy that is already being served.
const server = process.env.E2E_URL ? null : await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
const url = process.env.E2E_URL ?? `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 850 }, acceptDownloads: true, reducedMotion: calm ? 'reduce' : 'no-preference' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const t0 = Date.now();
const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const shot = (n) => page.screenshot({ path: `${OUT}/${phone ? 'phone-' : ''}${calm ? 'calm-' : ''}${n}.png` });
const button = (name, exact = true) => page.getByRole('button', { name, exact });
const idle = async () => {
  await page.waitForFunction(() => !document.querySelector('.busy, [aria-busy=true]') && !window.__viewer?.moving, null, { timeout: 60000 });
};
const settled = async () => {
  await page.waitForTimeout(260);
  await page.waitForSelector('[aria-busy=false]', { timeout: 60000 });
};

try {
  await page.goto(url);
  await page.getByText('No cases yet').waitFor();
  await shot('0-home');
  // The walkthrough video opens over the page, is really there, and closes again.
  await page.getByRole('button', { name: /^Watch the demo/ }).click();
  const film = page.locator('dialog.film video');
  await film.waitFor();
  for (const src of [await film.getAttribute('src'), await film.getAttribute('poster'), await film.locator('track').getAttribute('src')]) {
    const r = await page.request.get(new URL(src, page.url()).href, { headers: { range: 'bytes=0-99' } });
    assert(r.ok(), `${src} is served`);
  }
  await shot('0-film');
  await page.keyboard.press('Escape');
  await page.locator('dialog.film').waitFor({ state: 'detached' });
  await button('Open the demo case').click();
  await button('Use this orientation').waitFor({ timeout: 60000 });
  await button('Level automatically').click();
  await idle();
  log('levelled');
  await shot('1-orientation');
  await button('Use this orientation').click();

  await button('Search all supports').click();
  await page.getByText('4 on implants').waitFor({ timeout: 60000 });
  await page.locator('.supports button').nth(1).click();
  log('supports');
  await shot('2-supports');
  await page.keyboard.press('Escape');
  await button('Margin line').first().click();

  await button('Propose line').click();
  await page.getByText(/Closed loop/).waitFor({ timeout: 60000 });
  log('margin');
  await shot('3-margin');
  // Drag one margin point, then take it back.
  if (!phone) {
    await idle();
    const spot = await page.evaluate(() => {
      const v = window.__viewer;
      const m = v.s.doc.bars[0].margin.points;
      const p = m[Math.floor(m.length / 3)];
      return { ...v.screen(p), z: p.join() };
    });
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x + 6, spot.y + 6, { steps: 4 });
    await page.mouse.up();
    const read = () => page.evaluate(() => window.__viewer.s.doc.bars[0].margin.points.map((p) => p.join()));
    assert(!(await read()).includes(spot.z), 'dragging moves a margin point');
    await page.keyboard.press('Control+z');
    assert((await read()).includes(spot.z), 'undo puts it back');
  }
  await button('Form').first().click();
  await page.getByText('Thinnest over the bar').waitFor({ timeout: 60000 });
  await button('Propose form').click();
  await idle();
  await settled();
  log('form');
  await shot('4-form');
  await button('Refine').first().click();
  await page.getByRole('tab', { name: 'Retention' }).click();
  await page.getByRole('radio', { name: 'Grooves' }).click();
  await page.waitForTimeout(300);
  await button('Cut').waitFor({ timeout: 60000 });
  await shot('5-grooves');
  await page.getByRole('radio', { name: 'Cells' }).click();
  await page.waitForTimeout(300);
  await button('Cut').waitFor({ timeout: 60000 });
  await shot('5-cells');
  await page.getByRole('tab', { name: 'Undercuts' }).click();
  await page.getByText('No undercuts').waitFor();
  log('refine');
  await button('Cut').click();
  await page.waitForTimeout(500);
  await shot('5-cutting');
  await page.getByText('ready to save').waitFor({ timeout: 90000 });
  log('cut');
  await page.waitForTimeout(300);
  await shot('6-result');

  for (const [name, file] of [['Bar 1 STL', 'bar'], ['Teeth STL', 'teeth']]) {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), button(name).click()]);
    await d.saveAs(`${OUT}/saved-${phone ? 'phone-' : ''}${calm ? 'calm-' : ''}${file}.stl`);
    const n = readFileSync(`${OUT}/saved-${phone ? 'phone-' : ''}${calm ? 'calm-' : ''}${file}.stl`).readUInt32LE(80);
    assert.equal(statSync(`${OUT}/saved-${phone ? 'phone-' : ''}${calm ? 'calm-' : ''}${file}.stl`).size, 84 + n * 50);
    log(`${d.suggestedFilename()}: ${n} triangles`);
  }
  await page.locator('#v-l').fill('12');
  await page.locator('#v-o').fill('100');
  await page.waitForTimeout(300);
  await shot('6-lifted');

  // The case survives leaving and reloading.
  await button('Back to all cases').click();
  await page.locator('.cases li').waitFor();
  await shot('7-cases');
  await page.reload();
  await page.locator('.cases .open').click();
  await page.getByRole('heading', { name: 'Refine' }).waitFor({ timeout: 60000 });
  await button('Cut').waitFor({ timeout: 60000 });
  log('reopened');
  assert.deepEqual(errors, []);
  console.log('ok');
} catch (e) {
  await shot('failed');
  console.log(errors);
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
  process.exit();
}
