// Films the closing card after the app recording and adds it to the same track. Usage: node endcard.cjs <work folder>
// Run crop.py first: the card shows the two part pictures it makes.
const lib = require('./lib.cjs'); const fs = require('fs'); const path = require('path'); const S = process.argv[2];
(async () => {
  const T = JSON.parse(fs.readFileSync(S + '/rec/track.json')); const dur = JSON.parse(fs.readFileSync(S + '/vo/durations.json'));
  const names = JSON.parse(fs.readFileSync(S + '/out/names.json'));
  const font = fs.readdirSync(S + '/site/bardesign/assets').find((f) => /latin-wght/.test(f));
  fs.mkdirSync(S + '/site/end', { recursive: true });
  fs.writeFileSync(S + '/site/end/index.html', fs.readFileSync(path.join(__dirname, 'end.html'), 'utf8').replace('FONT', font).replace('BARFILE', names[0]).replace('TEETHFILE', names[1]));
  const R = await lib.start({ dir: S + '/rec', first: T.marks.end ?? T.n }); const { FPS } = R;
  T.track.length = R.n; T.audio = T.audio.filter((a) => a.frame < R.n); // drop an earlier closing card, if this is a retake
  await R.page.goto(`http://127.0.0.1:${process.env.PORT || 4996}/end/`); R.cur.hide = 1; R.mark('end');
  await R.hold(0.5); R.audio.push({ id: 'n10', frame: R.n }); await R.hold(dur.n10 + 2.6);
  R.save(T); console.log('closing card: frames', T.marks.end ?? T.n, 'to', R.n, R.errors.length ? R.errors : ''); await R.browser.close();
})();
