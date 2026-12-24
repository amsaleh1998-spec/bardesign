"""Turns the recorded frames into the finished video: camera moves, cursor, click rings, voice and captions.

Usage: python3 post.py <work folder> [video [crf] | stills <frame,frame,...>]
"""
import json, sys, subprocess, math, os
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter
S = sys.argv[1]; mode = sys.argv[2] if len(sys.argv) > 2 else 'video'; HERE = os.path.dirname(os.path.abspath(__file__))
T = json.load(open(S + '/rec/track.json')); FPS, W, H, DPR, N = T['FPS'], T['W'], T['H'], T['DPR'], T['n']
track, marks = T['track'], T['marks']; OW, OH = 1920, 1080; SW, SH = W * DPR, H * DPR
ease = lambda t: t * t * t * (t * (6 * t - 15) + 10)
exec(open(HERE + '/camera.py').read())  # KEYS: (mark, offset s, zoom, centre x, centre y, seconds to get there); centre None follows the cursor
keys = sorted(((marks[m] / FPS + o, z, cx, cy, d) for m, o, z, cx, cy, d in KEYS if m in marks), key=lambda k: k[0])
def plan():
    """Zoom and centre of the camera for every frame. A following camera keeps the panel in view and drops below the header when the cursor goes low."""
    Z, CX, CY, low = np.ones(N), np.zeros(N), np.zeros(N), False
    for i in range(N):
        t, z, ex, ey, follow = i / FPS, 1.0, W / 2, H / 2, False
        for kt, kz, kx, ky, kd in keys:
            if t <= kt: break
            p = ease(min(1.0, (t - kt) / kd)); z += (kz - z) * p; follow = kx is None
            if not follow: ex, ey = ex + (kx - ex) * p, ey + (ky - ey) * p
        Z[i] = z; vw, vh = W / z, H / z
        if follow:
            x, y = track[i][0], track[i][1]; x0 = W - vw
            if x < x0 + 0.1 * vw: x0 = max(0.0, x - 0.1 * vw)
            if y > vh - 45: low = True
            elif y < 340: low = False
            ex, ey = x0 + vw / 2, (min(H - vh, 58) if low else 0) + vh / 2
        CX[i], CY[i] = ex, ey
    k = np.exp(-0.5 * (np.arange(-30, 31) / 10.0) ** 2); k /= k.sum()
    smooth = lambda a: np.convolve(np.pad(a, 30, mode='edge'), k, mode='valid')
    return Z, smooth(CX), smooth(CY)
ZOOM, CENX, CENY = plan()
def cam(i):
    z = ZOOM[i]; w, h = SW / z, SH / z
    return z, min(max(CENX[i] * DPR - w / 2, 0), SW - w), min(max(CENY[i] * DPR - h / 2, 0), SH - h), w, h

def font(size, wght=500):
    f = ImageFont.truetype(S + '/inst.ttf', size); f.set_variation_by_axes([wght]); return f
def cursor_sprite(scale):
    k = 4; s = scale * k; im = Image.new('RGBA', (int(30 * s), int(34 * s)), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    pts = [(5, 3), (5, 21.5), (9.6, 17.2), (12.9, 24.6), (16.1, 23.2), (12.9, 16), (19.2, 16)]
    P = [(x * s, y * s) for x, y in pts]
    d.polygon(P, fill=(18, 24, 32, 255)); d.line(P + [P[0]], fill=(255, 255, 255, 255), width=max(2, int(1.5 * s)), joint='curve')
    im = im.resize((int(30 * scale), int(34 * scale)), Image.LANCZOS)
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0)); a = im.split()[3].filter(ImageFilter.GaussianBlur(2.2 * scale))
    sh.putalpha(a.point(lambda v: int(v * 0.55))); out = Image.new('RGBA', (im.width + 8, im.height + 8), (0, 0, 0, 0))
    out.alpha_composite(sh, (2, 4)); out.alpha_composite(im, (0, 0)); return np.array(out)
def chip_sprite():
    w, h, pad = 300, 66, 24; im = Image.new('RGBA', (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    sh = Image.new('L', im.size, 0); ImageDraw.Draw(sh).rounded_rectangle((pad, pad + 8, pad + w, pad + h + 8), 14, fill=150); sh = sh.filter(ImageFilter.GaussianBlur(10))
    im.paste((5, 12, 20, 255), (0, 0), sh); d = ImageDraw.Draw(im)
    d.rounded_rectangle((pad, pad, pad + w, pad + h), 14, fill=(255, 255, 255, 255), outline=(200, 209, 218, 255), width=2)
    x, y = pad + 16, pad + 13; d.rounded_rectangle((x, y, x + 32, y + 40), 6, fill=(42, 102, 160, 255)); d.polygon([(x + 20, y), (x + 32, y + 12), (x + 20, y + 12)], fill=(150, 190, 228, 255))
    d.text((x + 16, y + 28), 'STL', font=font(11, 700), fill=(255, 255, 255, 255), anchor='mm')
    d.text((pad + 62, pad + 11), 'hybrid-scan.stl', font=font(21, 600), fill=(22, 32, 43, 255)); d.text((pad + 62, pad + 37), '%.1f MB' % (os.path.getsize(S + '/in/hybrid-scan.stl') / 1e6), font=font(16, 450), fill=(82, 97, 113, 255))
    return np.array(im.rotate(-3, resample=Image.BICUBIC, expand=True))
def blend(img, spr, x, y, alpha=1.0):
    x, y = int(round(x)), int(round(y)); h, w = spr.shape[:2]
    x0, y0, x1, y1 = max(x, 0), max(y, 0), min(x + w, OW), min(y + h, OH)
    if x0 >= x1 or y0 >= y1: return
    s = spr[y0 - y:y1 - y, x0 - x:x1 - x]; a = (s[..., 3:4].astype(np.float32) / 255) * alpha
    img[y0:y1, x0:x1] = (img[y0:y1, x0:x1] * (1 - a) + s[..., 2::-1] * a).astype(np.uint8)
CUR = {}; CHIP = chip_sprite()
def sprite(scale):
    k = round(scale * 20) / 20
    if k not in CUR: CUR[k] = cursor_sprite(k)
    return CUR[k]
clicks = [i for i in range(1, N) if track[i][2] and not track[i - 1][2]]
def compose(i):
    src = cv2.imread(f'{S}/rec/{i:05d}.jpg'); z, x0, y0, w, h = cam(i)
    xi, yi = int(round(x0)), int(round(y0)); crop = src[yi:yi + int(round(h)), xi:xi + int(round(w))]
    img = cv2.resize(crop, (OW, OH), interpolation=cv2.INTER_AREA if w >= OW else cv2.INTER_CUBIC)
    x, y, down, chip, hide = track[i]; sx, sy = (x * DPR - x0) / w * OW, (y * DPR - y0) / h * OH; sc = 1.5 * (0.6 + 0.4 * z)
    for c in clicks:
        k = i - c
        if 0 <= k < 16:
            cx, cy = track[c][0], track[c][1]; px, py = (cx * DPR - x0) / w * OW, (cy * DPR - y0) / h * OH; p = k / 15; r = (9 + 26 * (1 - (1 - p) ** 3)) * sc / 1.5
            ov = img.copy(); cv2.circle(ov, (int(px), int(py)), int(r), (255, 236, 210), max(2, int(3 * (1 - p) + 1)), cv2.LINE_AA); cv2.circle(ov, (int(px), int(py)), int(r), (255, 236, 210), -1, cv2.LINE_AA) if k < 5 else None
            a = 0.55 * (1 - p); cv2.addWeighted(ov, a, img, 1 - a, 0, img)
    if chip or (i > 0 and track[i - 1][3]):
        on = 0; k = i
        while k >= 0 and track[k][3]: on += 1; k -= 1
        blend(img, CHIP, sx + 6, sy + 10, min(1.0, on / 4) if chip else 0.4)
    if not hide: blend(img, sprite(sc * (0.92 if down else 1.0)), sx - 5 * sc, sy - 3 * sc)
    f = min(1.0, i / 10, (N - 1 - i) / 16)
    if f < 1: img = (img * max(f, 0)).astype(np.uint8)
    return img

if mode == 'stills':
    os.makedirs(S + '/stills', exist_ok=True)
    for i in map(int, sys.argv[3].split(',')): cv2.imwrite(f'{S}/stills/{i:05d}.jpg', compose(min(i, N - 1)), [cv2.IMWRITE_JPEG_QUALITY, 90])
    sys.exit()
lines = {a: (b, c or b) for a, b, c in json.load(open(HERE + '/lines.json'))}; dur = json.load(open(S + '/vo/durations.json'))
stamp = lambda t: '%02d:%02d.%03d' % (t // 60, int(t % 60), round((t % 1) * 1000) % 1000)
vtt = ['WEBVTT', '']
for a in T['audio']:
    t0, d, text = a['frame'] / FPS, dur[a['id']], lines[a['id']][1]
    parts = [p.strip() + '.' for p in text.split('. ') if p.strip()]; parts = [p[:-1] if p.endswith('..') else p for p in parts]
    if len(text) < 75: parts = [text]
    total = sum(len(p) for p in parts); t = t0
    for p in parts:
        e = t + d * len(p) / total; vtt += [f'{stamp(t)} --> {stamp(e + (0.25 if p is parts[-1] else 0))}', p, '']; t = e
open(S + '/out/demo.vtt', 'w').write('\n'.join(vtt))
enc = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{OW}x{OH}', '-r', str(FPS), '-i', '-',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709', '-c:v', 'libx264', '-preset', 'slow', '-crf', sys.argv[3] if len(sys.argv) > 3 else '21', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-g', '60', S + '/out/video.mp4'], stdin=subprocess.PIPE)
for i in range(N):
    enc.stdin.write(compose(i).tobytes())
    if i % 300 == 0: print('frame', i, '/', N, flush=True)
enc.stdin.close(); enc.wait()
cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-i', S + '/out/video.mp4']; f = []
for k, a in enumerate(T['audio']):
    cmd += ['-i', f"{S}/vo/{a['id']}.wav"]; ms = int(a['frame'] / FPS * 1000); f.append(f'[{k + 1}:a]aresample=48000,adelay={ms}:all=1[a{k}]')
f.append(''.join(f'[a{k}]' for k in range(len(T['audio']))) + f"amix=inputs={len(T['audio'])}:normalize=0,apad=whole_dur={N / FPS:.3f},loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo[a]")
cmd += ['-filter_complex', ';'.join(f), '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-t', f'{N / FPS:.3f}', '-movflags', '+faststart', S + '/out/demo.mp4']
subprocess.run(cmd, check=True)
# The still shown before the video plays: the lifted teeth over the bar, without the cursor.
cv2.imwrite(S + '/out/poster.jpg', cv2.resize(cv2.imread(f"{S}/rec/{marks['poster']:05d}.jpg"), (OW, OH), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 86])
print('done', round(N / FPS, 1), 's', round(os.path.getsize(S + '/out/demo.mp4') / 1e6, 2), 'MB')
