#!/usr/bin/env bash
# Makes the demo video from a hybrid scan: speaks the narration, films the built app
# frame by frame, then adds camera moves, cursor, voice and captions.
#
#   film/make.sh path/to/scan.stl [work folder]
#
# DESIGN=path/to/design.json films a particular bar instead of the one in film/design.json.
#
# Needs ffmpeg, Playwright with Chromium, and Python with:
#   pip install kokoro-onnx soundfile opencv-python-headless pillow numpy fonttools brotli
# The result is <work folder>/out/demo.mp4, with captions in demo.vtt and a still in poster.jpg.
# The scan itself is never copied into the repo.
set -euo pipefail
SCAN=$(realpath "$1"); WORK=$(realpath -m "${2:-.film}"); HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(dirname "$HERE")
export PORT=${PORT:-4996} NODE_PATH=${NODE_PATH:-$(npm root -g)}
mkdir -p "$WORK"/{in,tts,vo,out,site}; cp "$SCAN" "$WORK/in/hybrid-scan.stl"
if [ -n "${DESIGN:-}" ]; then cp "$DESIGN" "$WORK/in/design.json"; else rm -f "$WORK/in/design.json"; fi

# The app as built, served from the work folder next to the closing card.
(cd "$ROOT" && npm run build >/dev/null); rm -rf "$WORK/site/bardesign"; cp -r "$ROOT/dist" "$WORK/site/bardesign"
python3 -m http.server "$PORT" --bind 127.0.0.1 -d "$WORK/site" >/dev/null 2>&1 & SERVER=$!; trap 'kill $SERVER' EXIT

# Voice: Kokoro, an open text-to-speech model. af_heart is an American female voice.
REL=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
for f in kokoro-v1.0.onnx voices-v1.0.bin; do [ -s "$WORK/tts/$f" ] || curl -sSL -o "$WORK/tts/$f" "$REL/$f"; done
python3 "$HERE/tts.py" "$WORK" "${VOICE:-af_heart}"

# The app's own typeface, for the file chip drawn next to the cursor.
python3 -c "from fontTools.ttLib import TTFont; import sys; t = TTFont(sys.argv[1]); t.flavor = None; t.save(sys.argv[2])" \
  "$ROOT/node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2" "$WORK/inst.ttf"

node "$HERE/record.cjs" "$WORK"     # the case, start to finish
python3 "$HERE/crop.py" "$WORK"     # pictures of the two parts
node "$HERE/endcard.cjs" "$WORK"    # the closing card
python3 "$HERE/post.py" "$WORK" video "${CRF:-21}"
echo "Made $WORK/out/demo.mp4"
