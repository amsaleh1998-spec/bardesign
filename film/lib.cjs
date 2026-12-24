// Frame-by-frame recorder: the page's clock only moves when we say so, so every frame is exact.
const { chromium } = require('playwright'); const fs = require('fs');
const PATCH = () => {
  if (window.top !== window) return;
  let now = 5000, id = 0; const q = new Map(), seen = new WeakMap();
  performance.now = () => now;
  window.requestAnimationFrame = (cb) => (q.set(++id, cb), id);
  window.cancelAnimationFrame = (i) => void q.delete(i);
  window.__tick = (k) => {
    for (let i = 0; i < k; i++) { now += 1000 / 60; const c = [...q.values()]; q.clear(); for (const f of c) { try { f(now); } catch (e) { console.error(e); } } }
    let live = 0;
    for (const a of document.getAnimations()) {
      let s = seen.get(a); if (s === undefined) seen.set(a, (s = now));
      const end = a.effect ? a.effect.getComputedTiming().endTime : 0;
      try { if (end !== Infinity && now - s >= end) a.finish(); else { a.currentTime = now - s; if (end !== Infinity) live++; } } catch (e) {}
    }
    return { live, busy: !!document.querySelector('.busy, [aria-busy=true]'), moving: !!(window.__viewer && window.__viewer.moving) };
  };
};
/** dir takes the frames. first > 0 carries on an earlier recording in the same folder from that frame number. */
exports.start = async ({ dir, first = 0, W = 1280, H = 720, DPR = 2, FPS = 30, quality = 93 }) => {
  if (!first) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR, acceptDownloads: true });
  await ctx.addInitScript(PATCH);
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
  await cdp.send('Animation.enable'); await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const R = { page, ctx, browser, cdp, errors, n: first, FPS, W, H, track: [], marks: {}, audio: [], cur: { x: W * 0.62, y: H * 0.8, down: 0, chip: 0, hide: 0 }, state: {} };
  const t0 = Date.now();
  R.log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s f${R.n} (${(R.n / FPS).toFixed(1)}s) ${s}`);
  R.frame = async () => {
    R.state = await page.evaluate(() => window.__tick(2));
    if (!R.dry) { // R.dry walks through without filming
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, optimizeForSpeed: true, clip: { x: 0, y: 0, width: W, height: H, scale: DPR } });
      fs.writeFileSync(`${dir}/${String(R.n).padStart(5, '0')}.jpg`, Buffer.from(data, 'base64')); }
    R.track.push([+R.cur.x.toFixed(1), +R.cur.y.toFixed(1), R.cur.down, R.cur.chip, R.cur.hide]); R.n++;
  };
  R.hold = async (sec) => { for (let i = 0, k = Math.round(sec * FPS); i < k; i++) await R.frame(); };
  R.mark = (name) => { R.marks[name] = R.n; };
  // Frames until nothing is animating, computing or gliding.
  R.settle = async (min = 0.15, max = 40) => {
    await R.hold(min);
    for (let i = 0; i < max * FPS; i++) { await R.frame(); const s = R.state; if (!s.live && !s.busy && !s.moving) break; if (s.busy && !s.live && !s.moving) await page.waitForTimeout(60); }
  };
  R.until = async (fn, max = 60) => { for (let i = 0; i < max * FPS; i++) { if (await fn()) return; await R.frame(); await page.waitForTimeout(40); } throw new Error('until: gave up'); };
  const ease = (t) => t * t * t * (t * (6 * t - 15) + 10);
  R.move = async (x, y, dur) => {
    const c = R.cur, x0 = c.x, y0 = c.y, d = Math.hypot(x - x0, y - y0); if (d < 1) return;
    const k = Math.max(4, Math.round((dur ?? Math.min(1.05, 0.32 + d / 1500)) * FPS));
    const bend = Math.min(40, d * 0.08), nx = -(y - y0) / d, ny = (x - x0) / d;
    for (let i = 1; i <= k; i++) { const t = ease(i / k), b = Math.sin(Math.PI * t) * bend; c.x = x0 + (x - x0) * t + nx * b; c.y = y0 + (y - y0) * t + ny * b; await page.mouse.move(c.x, c.y); await R.frame(); }
  };
  R.spot = async (target, fx = 0.5, fy = 0.5) => {
    if (Array.isArray(target)) return { x: target[0], y: target[1] };
    const b = await (typeof target === 'string' ? page.locator(target).first() : target).boundingBox(); if (!b) throw new Error('no box for ' + target);
    return { x: b.x + b.width * fx, y: b.y + b.height * fy };
  };
  R.press = async (frames = 3) => { R.cur.down = 1; await page.mouse.down(); for (let i = 0; i < frames; i++) await R.frame(); await page.mouse.up(); R.cur.down = 0; await R.frame(); };
  R.click = async (target, o = {}) => { const p = await R.spot(target, o.fx, o.fy); await R.move(p.x, p.y, o.dur); await R.hold(o.pause ?? 0.12); await R.press(); };
  R.drag = async (from, to, o = {}) => {
    const a = await R.spot(from, o.fx, o.fy); await R.move(a.x, a.y); await R.hold(0.1); R.cur.down = 1; await page.mouse.down(); await R.frame();
    for (const b of Array.isArray(to[0]) ? to : [to]) await R.move(b[0], b[1], o.dur ?? 0.9);
    await R.hold(o.rest ?? 0.1); await page.mouse.up(); R.cur.down = 0; await R.frame();
  };
  R.type = async (text) => { for (const ch of text) { await page.keyboard.type(ch); await R.frame(); if (ch !== ' ') await R.frame(); } };
  R.btn = (name) => page.getByRole('button', { name, exact: true });
  R.save = (before = { marks: {}, audio: [], track: [] }) => fs.writeFileSync(`${dir}/track.json`, JSON.stringify({ FPS, W, H, DPR, n: R.n, marks: { ...before.marks, ...R.marks }, audio: [...before.audio, ...R.audio], track: [...before.track, ...R.track] }));
  return R;
};
