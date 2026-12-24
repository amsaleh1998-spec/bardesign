# BarDesign

Split a full-arch hybrid (All-on-X) into a milled bar and the superstructure that seats on it, in the browser.

Upload one closed mesh, go through six steps, save two STL files:

1. **Orientation**: level the arch automatically, or align it to cusp tips you click.
2. **Supports**: find the screw channels automatically, or place implant and tooth supports by hand. Drag a support's ends to move its platform or change its angle.
3. **Margin line**: propose a line, or draw it with points or freehand. Everything inside it becomes the bar.
4. **Form**: classic or rail. Height, taper, side inset, finish step, top tilt and shift. *Propose form* measures the room under the teeth.
5. **Refine**: edge rounding, shoulder, add/remove brush, cement gap, grooves or cells for retention, undercut check and fill.
6. **Result**: view both parts, read thinnest section and cantilever lengths, save STL files in the position of the upload.

One case can hold several bars. Cases are stored in the browser (IndexedDB); there is no server and nothing is uploaded.

"Automatic" here means geometry, not a trained model: hole detection by wall voting, resting-plane levelling, and clearance measurements. Check every design against your material and implant system before manufacturing. This is not a certified medical device.

## Run it

```sh
npm ci
npm run dev      # http://localhost:5173
npm run build    # static site in dist/, works from any folder or host
npm test         # geometry tests
npm run e2e      # after a build: drives the app in Chromium (needs Playwright)
npm run demo     # regenerate the demo arch (samples/demo.stl, public/demo.json)
```

No environment variables and no secrets are needed.

## The walkthrough video

The home page plays `public/walkthrough.mp4`, a narrated run through one whole case, with captions in `walkthrough.vtt`. It is filmed from the built app, so it goes out of date when the interface changes. To make it again:

```sh
film/make.sh path/to/hybrid-scan.stl   # about 15 minutes; needs ffmpeg, Playwright and the Python packages named in the script
```

The script speaks the lines in `film/lines.json` with an open text-to-speech voice, drives the app frame by frame (`film/record.cjs` is the script of what happens on screen, paced by the narration), then adds camera moves, the cursor, the voice and captions (`film/post.py`, `film/camera.py`). Look at the result in `.film/out/`, then copy `demo.mp4`, `demo.vtt` and `poster.jpg` to `public/walkthrough.mp4`, `.vtt` and `.jpg`. The scan stays outside the repository.

## How it is put together

| Path | What it does |
| --- | --- |
| `src/geom` | All geometry, free of UI. `separator.ts` holds the cutting surface as an implicit field, `cut.ts` makes the two solids with [Manifold](https://github.com/elalish/manifold). |
| `src/worker.ts`, `src/engine.ts` | Runs geometry off the main thread. Cancel restarts the worker. |
| `src/store.ts` | App state, undo, and everything a button does. |
| `src/viewer` | three.js scene and pointer tools. |
| `src/ui` | React panels. |
| `film` | Makes the walkthrough video from the built app. |

Lengths are millimetres. After step 1 the working frame has +Z towards the opposing teeth and +Y to the front.
