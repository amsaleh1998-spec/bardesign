// Films one whole case in the app, paced by the narration. Usage: node record.cjs <work folder>
// The work folder holds in/hybrid-scan.stl and vo/ (see make.sh), and site/ must be served on PORT.
const lib = require('./lib.cjs'); const fs = require('fs'); const S = process.argv[2];
const dur = JSON.parse(fs.readFileSync(S + '/vo/durations.json')); const URL0 = `http://127.0.0.1:${process.env.PORT || 4996}/`;
(async () => {
  const R = await lib.start({ dir: S + '/rec' }); const { page, FPS } = R;
  const say = async (id, gap = 0.4) => { const a = R.audio[R.audio.length - 1]; if (a) { const end = a.frame + Math.ceil((dur[a.id] + gap) * FPS); while (R.n < end) await R.frame(); } R.audio.push({ id, frame: R.n }); R.log('say ' + id); };
  const at = async (sec) => { const a = R.audio[R.audio.length - 1]; while (R.n < a.frame + sec * FPS) await R.frame(); };
  const heard = async (gap = 0.4) => { const a = R.audio[R.audio.length - 1]; await at(dur[a.id] + gap); };
  const side = (name) => page.locator('aside').getByRole('button', { name, exact: true });
  const view = (name) => page.locator('.views').getByRole('button', { name, exact: true });
  const slide = async (sel, v, o = {}) => {
    const el = page.locator(sel), b = await el.boundingBox();
    const [min, max, now] = await el.evaluate((e) => [+e.min, +e.max, +e.value]);
    const x = (val) => b.x + 8 + ((val - min) / (max - min)) * (b.width - 16), y = b.y + b.height / 2;
    await R.drag([x(now), y], [x(v), y], { dur: o.dur ?? 1.0, rest: 0.15 });
  };
  const downloads = []; page.on('download', (d) => downloads.push(d));
  try {
    // ---- home
    await page.goto(URL0 + 'bardesign/'); R.mark('home');
    R.cur.x = 760; R.cur.y = 790;
    await R.hold(0.9); await say('n01');
    await at(4.6); const nb = await R.spot(R.btn('New case')); await R.move(nb.x + 6, nb.y + 4, 1.1);
    await heard(0.25); await R.press();
    // ---- new case
    R.mark('dialog'); await R.settle(); await say('n02', 0.1);
    await R.click('#label', { pause: 0.05 }); await R.hold(0.15); await R.type('All-on-4 hybrid'); await R.hold(0.25);
    await R.move(1330, 640, 0.55); R.cur.chip = 1; await R.hold(0.1);
    const dz = await R.spot('.drop');
    await R.move(dz.x + 150, dz.y + 30, 0.55);
    await page.evaluate(() => document.querySelector('.drop').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })));
    await R.move(dz.x + 20, dz.y + 4, 0.4); await R.hold(0.3);
    R.cur.chip = 0; R.mark('dropped');
    await page.setInputFiles('#part', S + '/in/hybrid-scan.stl');
    await page.evaluate(() => document.querySelector('.drop').dispatchEvent(new DragEvent('dragleave', { bubbles: true })));
    await R.hold(0.5); await heard(0.2);
    await R.click(R.btn('Open in the studio'));
    await R.until(() => R.btn('Use this orientation').isVisible());
    // ---- 1 orientation
    R.mark('studio'); await R.move(560, 560, 0.7); await R.settle(); await say('n03', 0.2);
    await at(1.5); await R.click(R.btn('Level automatically')); R.mark('level'); await R.settle(0.3);
    await R.click(view('Front')); await R.settle(0.6); await R.click(view('Teeth')); await R.settle(0.3);
    await heard(0.3); await R.click(R.btn('Use this orientation'));
    // ---- 2 supports
    R.mark('supports'); await R.settle(); await say('n04', 0.15);
    await at(1.3); await R.click(R.btn('Search all supports')); await R.until(() => page.getByText('4 on implants').isVisible()); R.mark('found'); await R.settle();
    await R.move(1080, 470, 0.8); await heard(0.3); await say('n04b', 0);
    await R.click('#xray'); R.mark('xray'); await R.settle(); await R.move(520, 330, 0.9); await heard(0.7);
    await R.click(side('Margin line'));
    // ---- 3 margin line
    R.mark('margin'); await R.settle(0.3); await say('n05', 0.1);
    await at(2.3); await R.click(R.btn('Propose line')); await R.until(() => page.getByText(/Closed loop/).isVisible()); R.mark('proposed'); await R.settle();
    await R.move(600, 520, 0.8); await heard(0.3); await say('n05b', 0);
    const pt = await page.evaluate(() => { const v = window.__viewer, m = v.s.doc.bars[0].margin.points.map((p) => v.screen(p)); let c = { x: 0, y: 0 }; m.forEach((q) => { c.x += q.x / m.length; c.y += q.y / m.length; }); let best = m[0], bd = 1e9; m.forEach((q) => { const d = Math.hypot(q.x - 330, q.y - 330); if (d < bd) (bd = d), (best = q); }); const l = Math.hypot(best.x - c.x, best.y - c.y); return { x: best.x, y: best.y, ux: (c.x - best.x) / l, uy: (c.y - best.y) / l }; });
    R.mark('drag'); await R.drag([pt.x, pt.y], [[pt.x + pt.ux * 14, pt.y + pt.uy * 14], [pt.x + pt.ux * 1, pt.y + pt.uy * 1]], { dur: 0.7, rest: 0.2 });
    await page.keyboard.press('Control+z'); // the line goes back exactly as proposed
    await R.settle(); await heard(0.5); await R.click(side('Form'));
    // ---- 4 form
    await R.until(() => page.getByText('Thinnest over the bar').isVisible()); R.mark('form'); await R.settle(0.3); await say('n06', 0.1);
    await at(0.9); await R.drag([330, 560], [[388, 556], [356, 558]], { dur: 1.2 }); await R.settle(); await heard(0.35); await say('n06b', 0);
    await R.click(page.getByRole('radio', { name: 'Rail' })); R.mark('rail'); await R.settle(0.5); await R.hold(0.5);
    await R.click(page.getByRole('radio', { name: 'Classic' })); await R.settle(0.4);
    await R.click(R.btn('Propose form')); R.mark('propose-form'); await R.settle(0.4);
    const th = await R.spot(page.getByText('Thinnest over the bar')); await at(4.4); await R.move(th.x + 150, th.y + 6, 0.7); await heard(0.5);
    await R.click(side('Refine'));
    // ---- 5 refine
    await R.until(() => R.btn('Cut').isVisible()); R.mark('refine'); await R.settle(0.3); await say('n07', 0.1);
    await at(1.2); await slide('#r-e', 0.5, { dur: 0.8 }); await R.settle();
    await R.click(page.getByRole('tab', { name: 'Cement' })); R.mark('cement'); await R.settle(0.2); await slide('#r-g', 0.08, { dur: 0.6 }); await R.settle();
    await R.click(page.getByRole('tab', { name: 'Retention' })); await R.settle(0.2); await R.click(page.getByRole('radio', { name: 'Grooves' })); R.mark('grooves');
    await R.until(() => R.btn('Cut').isVisible()); await R.settle(0.3); await R.move(560, 500, 0.8); await heard(0.4);
    await say('n07b', 0); await R.click(page.getByRole('tab', { name: 'Undercuts' })); R.mark('undercuts'); await R.settle(0.3); R.log('notes: ' + (await page.locator('aside .note, aside .ok').allInnerTexts()).join(' / ')); await heard(0.5);
    // ---- cut
    const cut = await R.spot(R.btn('Cut')); await R.move(cut.x, cut.y, 0.6); await say('n08', 0); await at(0.45); R.mark('cut'); await R.press();
    await R.until(() => page.getByText('ready to save').isVisible(), 120); R.mark('result'); await heard(0.1);
    await say('n08b', 0); await R.move(600, 600, 0.9); await R.settle(0.3); await heard(0.5);
    // ---- 6 result
    await say('n09', 0); await R.click(view('Front')); await R.settle(0.4);
    await at(1.5); R.mark('lift'); await slide('#v-l', 11, { dur: 1.5 }); await R.settle(); await heard(0.2);
    await slide('#v-o', 100, { dur: 0.9 }); await R.settle(0.2);
    R.mark('orbit'); await R.drag([330, 540], [[330, 557], [362, 560]], { dur: 1.3 }); await R.settle(0.3); await R.hold(0.9); R.mark('poster');
    R.mark('seat'); await slide('#v-l', 0, { dur: 1.3 }); await R.settle(0.2); await R.hold(0.3);
    await say('n09b', 0.1); R.mark('save');
    for (const name of ['Bar 1 STL', 'Teeth STL']) { const k = downloads.length; await R.click(R.btn(name)); await R.until(() => downloads.length > k); await R.settle(0.25); await R.hold(0.3); }
    await R.move(620, 610, 0.8); await heard(0.6);
    R.mark('app-end');
    const names = [];
    for (const [i, d] of downloads.entries()) { names.push(d.suggestedFilename()); await d.saveAs(`${S}/out/${d.suggestedFilename()}`); }
    R.log('saved ' + names.join(', '));
    // Pictures of each part on its own, for the closing card. Not filmed.
    fs.mkdirSync(S + '/site/shots', { recursive: true });
    const snap = async (file) => { for (let i = 0; i < 6; i++) { await page.evaluate(() => window.__tick(2)); await page.waitForTimeout(60); } const { data } = await R.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, clip: { x: 0, y: 60, width: 920, height: 660, scale: 2 } }); fs.writeFileSync(`${S}/site/shots/${file}`, Buffer.from(data, 'base64')); };
    await page.evaluate(() => { window.__viewer.marks.visible = false; }); await page.locator('#v-c').uncheck({ force: true }); await snap('bar-raw.jpg');
    await page.locator('#v-c').check({ force: true }); await page.locator('#v-b').uncheck({ force: true }); await snap('teeth-raw.jpg');
    fs.writeFileSync(S + '/out/names.json', JSON.stringify(names)); // endcard.cjs films the closing card from here
  } catch (e) { console.log('FAIL', String(e.stack).slice(0, 900)); await page.screenshot({ path: S + '/out/rec-fail.png' }).catch(() => {}); process.exitCode = 1; }
  R.save(); R.log('done'); console.log(R.errors.length ? R.errors.slice(0, 5) : 'no errors'); await R.browser.close();
})();
