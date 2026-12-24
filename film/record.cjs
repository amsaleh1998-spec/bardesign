// Films one whole case in the app, paced by the narration. Usage: node record.cjs <work folder>
// The work folder holds in/hybrid-scan.stl and vo/ (see make.sh), and site/ must be served on PORT.
// design.json is the bar the demo designs: its form, its margin line and its brushwork. One in the work folder's in/ wins.
const lib = require('./lib.cjs'); const fs = require('fs'); const path = require('path'); const S = process.argv[2];
const own = S + '/in/design.json';
const D = JSON.parse(fs.readFileSync(fs.existsSync(own) ? own : path.join(__dirname, 'design.json'), 'utf8'));
const dur = JSON.parse(fs.readFileSync(S + '/vo/durations.json')); const URL0 = `http://127.0.0.1:${process.env.PORT || 4996}/`;
(async () => {
  // DRY=1 walks the case without filming and keeps a picture of each stage in rec-dry, to check a change quickly.
  const DRY = !!process.env.DRY; const R = await lib.start({ dir: S + (DRY ? '/rec-dry' : '/rec') }); const { page, FPS } = R; R.dry = DRY;
  const look = async (name) => { if (DRY) await page.screenshot({ path: `${S}/rec-dry/${name}.png` }); };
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
  const num = async (sel, text) => { await R.click(sel); await page.keyboard.press('Control+a'); await R.hold(0.1); await R.type(text); await R.hold(0.15); await page.keyboard.press('Enter'); await R.settle(0.3); };
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const bar = () => page.evaluate(() => { const b = window.__viewer.s.doc.bars[0]; return { margin: b.margin.points, dabs: b.dabs.map((d) => d.p) }; });
  // The preview of the bar is rebuilt after every change; wait for the new one before touching it again.
  const rebuilt = async (act) => {
    await page.evaluate(() => { const v = window.__viewer; window.__sep = v.s.seps[v.s.doc.bars[0].id]; });
    await act();
    await R.until(() => page.evaluate(() => { const v = window.__viewer; return !v.s.sepBusy && v.s.seps[v.s.doc.bars[0].id] !== window.__sep; }));
    await R.settle(0.2);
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
    await at(1.5); await R.click(view('Front')); R.mark('level'); await R.settle(0.6); await R.click(view('Teeth')); await R.settle(0.3);
    // The demo's bar was designed on the scan as uploaded, so levelling is pointed at, not pressed.
    const lv = await R.spot(R.btn('Level automatically')); await at(4.2); await R.move(lv.x, lv.y + 2, 0.7);
    await heard(0.3); await R.click(R.btn('Use this orientation'));
    // ---- 2 supports
    R.mark('supports'); await R.settle(); await say('n04', 0.15);
    await at(1.3); await R.click(R.btn('Search all supports')); await R.until(() => page.getByText('4 on implants').isVisible()); R.mark('found'); await R.settle();
    await R.move(1080, 470, 0.8); await heard(0.3); await say('n04b', 0);
    await R.click('#xray'); R.mark('xray'); await R.settle(); await R.move(520, 330, 0.9); await heard(0.7);
    await R.click(side('Margin line')); await R.settle(0.3); await look('margin-arrive');
    // ---- 3 margin line
    R.mark('margin'); await R.settle(0.3); await say('n05', 0.1);
    await at(2.3); await R.click(R.btn('Propose line')); await R.until(() => page.getByText(/Closed loop/).isVisible()); R.mark('proposed'); await R.settle();
    await R.move(600, 520, 0.8); await heard(0.3); await say('n05b', 0);
    R.mark('drag');
    const place = async (m, filmed) => {
      const q = await page.evaluate(([f, t]) => { const v = window.__viewer, P = v.s.doc.bars[0].margin.points; let i = 0, b = 1e9; P.forEach((p, k) => { const d = Math.hypot(p[0] - f[0], p[1] - f[1], p[2] - f[2]); if (d < b) (b = d), (i = k); }); return { off: b, a: v.screen(P[i]), b: v.screen(t) }; }, [m.from, m.to]);
      if (!filmed) { await page.mouse.move(q.a.x, q.a.y); await page.mouse.down(); await page.mouse.move(q.b.x, q.b.y); await page.mouse.up(); return q.off; }
      await R.move(q.a.x, q.a.y, 0.2); R.cur.down = 1; await page.mouse.down(); await R.frame(); await R.move(q.b.x, q.b.y, 0.22); await R.frame(); await page.mouse.up(); R.cur.down = 0; await R.frame();
      return q.off;
    };
    let off = 0; for (const m of D.margin) off = Math.max(off, await place(m, true));
    await R.settle();
    const miss = async () => { const P = (await bar()).margin; return D.margin.map((m) => Math.min(...P.map((p) => far(p, m.to)))); };
    let left = await miss(); R.log(`margin: ${D.margin.length} points moved, found within ${off.toFixed(3)} mm of where the design expects them, landed within ${Math.max(0, ...left).toFixed(3)} mm`);
    // A drag lands to the nearest part of a pixel; nudge again, unfilmed, any point still off by more than a hair.
    for (let k = 0; k < 3 && Math.max(0, ...left) > 0.03; k++) {
      const P = (await bar()).margin;
      for (const [i, m] of D.margin.entries()) if (left[i] > 0.03) await place({ from: P.reduce((a, p) => (far(p, m.to) < far(a, m.to) ? p : a)), to: m.to }, false);
      await R.settle(); left = await miss(); R.log(`margin: after a nudge, within ${Math.max(0, ...left).toFixed(3)} mm`);
    }
    await look('margin');
    await R.settle(); await heard(0.5); await R.click(side('Form'));
    // ---- 4 form
    await R.until(() => page.getByText('Thinnest over the bar').isVisible()); R.mark('form'); await R.settle(0.3); await say('n06', 0.1);
    await at(0.9); await R.drag([330, 560], [[388, 556], [356, 558]], { dur: 1.2 }); await R.settle(); await heard(0.35); await say('n06b', 0);
    await R.click(page.getByRole('radio', { name: 'Rail' })); R.mark('rail'); await R.settle(0.5); await R.hold(0.5);
    await R.click(page.getByRole('radio', { name: 'Classic' })); await R.settle(0.4);
    R.mark('set-form'); await rebuilt(() => num('#f-t', String(D.form.topTaper))); await rebuilt(() => num('#f-h', String(D.form.height))); // taper first: a tall bar with upright walls would come through the teeth await look('form');
    const th = await R.spot(page.getByText('Thinnest over the bar')); await at(4.4); await R.move(th.x + 150, th.y + 6, 0.7); await heard(0.5);
    await R.click(side('Refine'));
    // ---- 5 refine
    await R.until(() => R.btn('Cut').isVisible()); R.mark('refine'); await R.settle(0.3); await say('n07', 0.1);
    // Brushwork: every dab of the design is laid where the design has it, one stroke at a time.
    if (D.strokes.length) {
      await at(1.0); await R.click(R.btn('Add')); await R.settle(0.2);
      if (D.strokes[0].size !== 2) await slide('#b-size', D.strokes[0].size, { dur: 0.6 });
      await slide('#b-amount', D.strokes[0].amount, { dur: 0.6 }); await R.click(view('Teeth')); await R.settle(0.4); R.mark('brush');
      for (const st of D.strokes) {
        const pts = await page.evaluate((dabs) => dabs.map((p) => window.__viewer.screen(p)), st.dabs);
        await rebuilt(async () => {
          await R.move(pts[0].x, pts[0].y, 0.45); await R.hold(0.08); R.cur.down = 1; await page.mouse.down(); await R.frame();
          for (const q of pts.slice(1)) { // the pointer lands once on each dab; the drawn cursor glides between them
            const c = R.cur, x0 = c.x, y0 = c.y; c.x = (x0 + q.x) / 2; c.y = (y0 + q.y) / 2; await R.frame();
            await page.mouse.move(q.x, q.y); c.x = q.x; c.y = q.y; await R.frame();
          }
          await R.hold(0.1); await look('stroke' + D.strokes.indexOf(st)); await page.mouse.up(); R.cur.down = 0; await R.frame();
        });
      }
      const laid = (await bar()).dabs, want = D.strokes.flatMap((st) => st.dabs);
      R.log(`brush: ${laid.length} dabs laid of ${want.length}, each within ${Math.max(0, ...want.map((w) => Math.min(...laid.map((p) => far(p, w))))).toFixed(3)} mm of the design`);
      await look('brushed'); await R.click(view('Front')); await R.settle(0.4);
    }
    await heard(0.3); await say('n07a', 0);
    await R.click(page.getByRole('tab', { name: 'Cement' })); R.mark('cement'); await R.settle(0.2); await slide('#r-g', D.cementGap, { dur: 0.6 }); await R.settle();
    await look('cement'); await R.click(page.getByRole('tab', { name: 'Retention' })); await R.settle(0.2); await rebuilt(() => R.click(page.getByRole('radio', { name: 'Grooves' }))); R.mark('grooves');
    if (D.grooves !== 3) await rebuilt(() => slide('#g-n', D.grooves, { dur: 0.7 }));
    await R.until(() => R.btn('Cut').isVisible()); await R.settle(0.3); await look('grooves'); await R.move(560, 500, 0.8); await heard(0.4);
    await say('n07b', 0); await R.click(page.getByRole('tab', { name: 'Undercuts' })); R.mark('undercuts'); await R.settle(0.3); await look('undercuts'); R.log('notes: ' + (await page.locator('aside .note, aside .ok').allInnerTexts()).join(' / ')); await heard(0.5);
    // ---- cut
    const cut = await R.spot(R.btn('Cut')); await R.move(cut.x, cut.y, 0.6); await say('n08', 0); await at(0.45); R.mark('cut'); await R.press();
    await R.until(() => page.getByText('ready to save').isVisible(), 120); R.mark('result'); await heard(0.1);
    await say('n08b', 0); await R.move(600, 600, 0.9); await R.settle(0.3); await heard(0.5);
    // ---- 6 result
    await say('n09', 0); await R.click(view('Front')); await R.settle(0.4);
    await at(1.5); R.mark('lift'); await slide('#v-l', 11, { dur: 1.5 }); await R.settle(); await heard(0.2);
    await slide('#v-o', 100, { dur: 0.9 }); await R.settle(0.2);
    R.mark('orbit'); await R.drag([330, 540], [[330, 557], [362, 560]], { dur: 1.3 }); await R.settle(0.3); await R.hold(0.9); R.mark('poster'); await look('result');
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
