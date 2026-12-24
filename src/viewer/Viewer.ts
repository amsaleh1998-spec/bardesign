import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { marginOnSurface } from '../geom/margin';
import { Surface } from '../geom/surface';
import type { Dab, ShadedMesh, Support } from '../geom/types';
import { add, basis, dist, dot, lerp3, mad, mul, norm, sub, type M4, type V3 } from '../geom/vec';
import { activeBar, addDabs, addMark, addSupport, drawStroke, removePoint, selectSupport, setMargin, updateSupport, useStore, type State } from '../store';

const C = {
  ground: 0x1e2a36, grid: 0x35475a, stone: 0xe9e4d6, wax: 0xe8567a, shoulder: 0xd94d70, under: 0x2f6bff, thin: 0xf2b134,
  open: 0xd01717, margin: 0xd94d70, metal: 0xa9b0b6, gold: 0xf2b134, line: 0xe0315c, jaw: 0xd98f86, white: 0xffffff,
};
const TAG = [C.wax, C.shoulder, C.under, C.thin, C.open, C.margin].map((c) => new THREE.Color(c));

export type ViewName = 'occlusal' | 'tissue' | 'front' | 'left' | 'right' | 'back';
const VIEWS: Record<ViewName, { d: V3; up: V3 }> = {
  occlusal: { d: [0, 0, 1], up: [0, 1, 0] },
  tissue: { d: [0, 0, -1], up: [0, 1, 0] },
  front: { d: [0, 1, 0.12], up: [0, 0, 1] },
  back: { d: [0, -1, 0.5], up: [0, 0, 1] },
  left: { d: [-1, 0.15, 0.12], up: [0, 0, 1] },
  right: { d: [1, 0.15, 0.12], up: [0, 0, 1] },
};

type Drag =
  | { kind: 'point'; i: number }
  | { kind: 'support'; id: string; end: 'base' | 'top' }
  | { kind: 'stroke'; pts: V3[] }
  | { kind: 'brush'; dabs: Dab[] };

const v3 = (p: V3) => new THREE.Vector3(p[0], p[1], p[2]);

export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(22, 1, 1, 2000);
  private controls: TrackballControls;
  private head = new THREE.DirectionalLight(0xffffff, 1.5);
  private part = new THREE.Mesh(undefined, new THREE.MeshStandardMaterial({ color: C.stone, roughness: 0.62 }));
  private jaw = new THREE.Mesh(undefined, new THREE.MeshStandardMaterial({ color: C.jaw, roughness: 0.8, side: THREE.DoubleSide }));
  private sep = new THREE.Mesh(
    undefined,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide }),
  );
  private cap = new THREE.Mesh(undefined, new THREE.MeshStandardMaterial({ color: C.stone, roughness: 0.5 }));
  private bars = new THREE.Group();
  private marks = new THREE.Group();
  private lines = new THREE.Group();
  private temp = new THREE.Group();
  private grid: THREE.Group;
  private cursor: THREE.Line;
  private metal = new THREE.MeshStandardMaterial({ color: C.metal, metalness: 0.55, roughness: 0.42 });
  private dirty = true;
  private frame = 0;
  private ro: ResizeObserver;
  private drag: Drag | null = null;
  private down: { x: number; y: number; t: number } | null = null;
  private s: State;
  private off: () => void;
  private sepSurface: Surface | null = null;
  private sepSource: ShadedMesh | null = null;
  private lineMats: LineMaterial[] = [];
  /** A camera move in progress: turn, re-centre and re-fit together. */
  private fly: { t0: number; ms: number; q0: THREE.Quaternion; q1: THREE.Quaternion; c0: THREE.Vector3; c1: THREE.Vector3; d0: number; d1: number } | null = null;
  private calm = matchMedia('(prefers-reduced-motion: reduce)');
  private lastMove = 0;

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.scene.background = new THREE.Color(C.ground);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    el.append(this.renderer.domElement);
    const cv = this.renderer.domElement;
    cv.tabIndex = 0;
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', '3D view of the case. Drag to turn it, scroll to zoom.');

    this.camera.position.set(0, 0, 220);
    this.camera.up.set(0, 1, 0);
    this.scene.add(this.camera);
    this.head.position.set(0.5, 0.8, 1);
    this.camera.add(this.head, this.head.target);
    this.head.target.position.set(0, 0, -1);

    this.grid = this.makeGrid();
    this.cursor = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(
        Array.from({ length: 48 }, (_, i) => new THREE.Vector3(Math.cos((i * Math.PI) / 24), Math.sin((i * Math.PI) / 24), 0)),
      ),
      new THREE.LineBasicMaterial({ color: C.white, depthTest: false }),
    );
    this.cursor.visible = false;
    this.part.visible = this.jaw.visible = this.sep.visible = this.cap.visible = false;
    this.cap.renderOrder = 3;
    this.part.renderOrder = 2;
    this.scene.add(this.grid, this.jaw, this.sep, this.bars, this.part, this.cap, this.marks, this.lines, this.temp, this.cursor);

    this.controls = new TrackballControls(this.camera, cv);
    // A short glide after turning or zooming, unless the person asked for less motion.
    this.controls.staticMoving = this.calm.matches;
    this.controls.dynamicDampingFactor = 0.24;
    this.controls.rotateSpeed = 3.2;
    this.controls.zoomSpeed = 1.4;
    this.controls.panSpeed = 0.5;
    this.controls.minDistance = 15;
    this.controls.maxDistance = 700;
    this.controls.addEventListener('change', () => {
      this.dirty = true;
      this.lastMove = performance.now();
    });
    cv.addEventListener('wheel', () => (this.fly = null), { passive: true });

    // Capture phase: decide what a press means before the camera controls see it.
    cv.addEventListener('pointerdown', this.onDown, true);
    cv.addEventListener('pointermove', this.onMove);
    addEventListener('pointerup', this.onUp);
    addEventListener('pointercancel', this.onUp);
    cv.addEventListener('contextmenu', this.onMenu);
    cv.addEventListener('pointerleave', () => this.showCursor(null));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();

    this.s = useStore.getState();
    this.sync(this.s, null);
    this.off = useStore.subscribe((s, p) => this.sync(s, p));
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.stepFly();
      this.controls.update();
      if (!this.dirty) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.off();
    this.ro.disconnect();
    removeEventListener('pointerup', this.onUp);
    removeEventListener('pointercancel', this.onUp);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private resize() {
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.applyOffset();
    this.controls.handleResize();
    for (const m of this.lineMats) m.resolution.set(w, h);
    this.dirty = true;
  }

  /** Middle and size of the area not covered by the header, panel and view buttons. */
  private free() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const open = useStore.getState().panel;
    const wide = w > 820;
    const right = wide && open ? w - 352 : w;
    const top = wide ? 56 : 150;
    const bottom = wide ? h - 48 : open ? h * 0.56 : h - 64;
    return { x: right / 2, y: (top + bottom) / 2, w: right, h: Math.max(80, bottom - top) };
  }

  /** Keep the case centred in the area the panel leaves free. */
  private applyOffset() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    const f = this.free();
    this.camera.setViewOffset(w, h, w / 2 - f.x, h / 2 - f.y, w, h);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private makeGrid(): THREE.Group {
    const g = new THREE.Group();
    const thin: THREE.Vector3[] = [], axis: THREE.Vector3[] = [];
    for (let i = -5; i <= 5; i++) {
      const to = i === 0 ? axis : thin;
      to.push(new THREE.Vector3(i * 10, -50, 0), new THREE.Vector3(i * 10, 50, 0));
      to.push(new THREE.Vector3(-50, i * 10, 0), new THREE.Vector3(50, i * 10, 0));
    }
    const seg = (p: THREE.Vector3[], c: number) =>
      new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(p), new THREE.LineBasicMaterial({ color: c }));
    g.add(seg(thin, C.grid), seg(axis, 0x8499ae));
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 12, C.gold, 3.4, 2);
    g.add(arrow);
    const tag = this.label('Teeth face this way', C.gold, '#1a2430', 1.5);
    tag.position.set(0, 0, 15);
    g.add(tag);
    return g;
  }

  /** A flat text tag that always faces the camera. */
  private label(text: string, bg: number, fg: string, scale = 1): THREE.Sprite {
    const c = document.createElement('canvas');
    const x = c.getContext('2d')!;
    const font = '600 44px "Instrument Sans Variable", system-ui, sans-serif';
    x.font = font;
    const round = text.length <= 2;
    c.width = round ? 84 : Math.ceil(x.measureText(text).width) + 48;
    c.height = 84;
    x.fillStyle = '#' + bg.toString(16).padStart(6, '0');
    x.beginPath();
    x.roundRect(2, 2, c.width - 4, 80, round ? 40 : 16);
    x.fill();
    x.font = font;
    x.fillStyle = fg;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(text, c.width / 2, 45);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, sizeAttenuation: false, toneMapped: false }));
    const k = (this.el.clientWidth > 820 ? 0.0135 : 0.0105) * (round ? 1 : scale * 0.85);
    s.scale.set((k * c.width) / 84, k, 1);
    s.renderOrder = 20;
    return s;
  }

  look(name: ViewName) {
    this.lookAlong(VIEWS[name].d, VIEWS[name].up);
  }

  private lookAlong(d: V3, up: V3, how: 'glide' | 'arrive' | 'jump' = 'glide') {
    const s = this.s.surface;
    const c = v3(s ? mul(add(s.min, s.max), 0.5) : ([0, 0, 0] as V3));
    const r = s ? dist(s.min, s.max) / 2 : 45;
    const h = this.el.clientHeight || 1;
    const f = this.free();
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(f.w / h, f.h / h);
    const far = (r / half) * 0.86;
    const eye = c.clone().add(v3(norm(d)).multiplyScalar(far));
    const q1 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eye, c, v3(up)));
    this.stopGlide();
    if (how === 'jump' || this.calm.matches) {
      this.place(q1, c, far);
      this.fly = null;
      return;
    }
    // A case that has just opened starts a little further off and settles in.
    if (how === 'arrive') this.place(q1, c, far * 1.22);
    this.fly = {
      t0: performance.now(), ms: how === 'arrive' ? 900 : 620,
      q0: this.camera.quaternion.clone(), q1,
      c0: this.controls.target.clone(), c1: c,
      d0: this.camera.position.distanceTo(this.controls.target), d1: far,
    };
    this.dirty = true;
  }

  private place(q: THREE.Quaternion, c: THREE.Vector3, far: number) {
    this.controls.target.copy(c);
    this.camera.quaternion.copy(q);
    this.camera.up.set(0, 1, 0).applyQuaternion(q);
    this.camera.position.set(0, 0, far).applyQuaternion(q).add(c);
    this.dirty = true;
    this.lastMove = performance.now();
  }

  private stepFly() {
    const f = this.fly;
    if (!f) return;
    const t = Math.min(1, (performance.now() - f.t0) / f.ms);
    const k = 1 - (1 - t) ** 4;
    this.place(f.q0.clone().slerp(f.q1, k), f.c0.clone().lerp(f.c1, k), f.d0 + (f.d1 - f.d0) * k);
    if (t >= 1) this.fly = null;
  }

  /** Drop what is left of a glide, so it cannot fight a camera move. */
  private stopGlide() {
    const c = this.controls as unknown as { _lastAngle?: number; _lastRollAngle?: number };
    c._lastAngle = 0;
    c._lastRollAngle = 0;
  }

  /** True while the camera is still travelling or gliding to rest. */
  get moving(): boolean {
    return !!this.fly || performance.now() - this.lastMove < 140;
  }

  /** Direction from the case towards the eye. */
  viewDirection(): V3 {
    const d = this.camera.position.clone().sub(this.controls.target).normalize();
    return [d.x, d.y, d.z];
  }

  picture(): string {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 200;
    const f = this.free();
    const dpr = src.width / (this.el.clientWidth || 1);
    // Fit the free area, where the case is.
    const k = Math.min(c.width / (f.w * dpr), c.height / (f.h * dpr));
    const x = c.getContext('2d')!;
    x.fillStyle = '#1e2a36';
    x.fillRect(0, 0, 320, 200);
    x.drawImage(src, c.width / 2 - f.x * dpr * k, c.height / 2 - f.y * dpr * k, src.width * k, src.height * k);
    return c.toDataURL('image/jpeg', 0.75);
  }

  // -------------------------------------------------------------- scene from state

  private geometry(m: ShadedMesh): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3));
    if (m.tag) {
      const c = new Float32Array(m.pos.length);
      for (let i = 0; i < m.tag.length; i++) {
        const t = TAG[m.tag[i]];
        c[i * 3] = t.r;
        c[i * 3 + 1] = t.g;
        c[i * 3 + 2] = t.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    return g;
  }

  private swap(mesh: THREE.Mesh, m: ShadedMesh | null | undefined) {
    mesh.geometry.dispose();
    mesh.geometry = m ? this.geometry(m) : new THREE.BufferGeometry();
  }

  private pose(o: THREE.Object3D, m: M4 | null) {
    o.matrixAutoUpdate = false;
    if (m) o.matrix.fromArray(m);
    else o.matrix.identity();
    o.matrixWorldNeedsUpdate = true;
  }

  private sync(s: State, p: State | null) {
    this.s = s;
    const step = s.doc?.step ?? 1;
    const was = p?.doc?.step ?? 0;
    const bar = activeBar(s);
    const old = p ? activeBar(p) : null;
    if (!p || s.part !== p.part) this.swap(this.part, s.part?.shaded);
    if (!p || s.jaw !== p.jaw) this.swap(this.jaw, s.jaw);
    if (!p || s.doc?.matrix !== p.doc?.matrix) {
      this.pose(this.part, s.doc?.matrix ?? null);
      this.pose(this.jaw, s.doc?.matrix ?? null);
    }
    if (!p || s.panel !== p.panel) this.applyOffset();
    if (s.surface !== p?.surface && s.surface) this.lookAlong(VIEWS.occlusal.d, VIEWS.occlusal.up, p?.surface ? 'glide' : 'arrive');
    const sep = bar ? s.seps[bar.id] : undefined;
    const oldSep = old && p ? p.seps[old.id] : undefined;
    if (sep !== oldSep || !p) {
      this.swap(this.sep, sep?.mesh);
      this.sepSource = sep?.mesh ?? null;
      this.sepSurface = null;
      this.temp.clear();
    }
    if (!p || s.result !== p.result) {
      this.bars.children.forEach((c) => (c as THREE.Mesh).geometry.dispose());
      this.bars.clear();
      for (const b of s.result?.bars ?? []) this.bars.add(new THREE.Mesh(this.geometry(b.mesh), this.metal));
      this.swap(this.cap, s.result?.superstructure);
    }

    if (step !== was && s.surface && p?.doc) {
      if (step === 3) this.look('tissue');
      else if (step === 1 || step === 2) this.look('occlusal');
      else if (step === 4 && was < 4) this.lookAlong([0.35, 1, 0.8], [0, 0, 1]);
      else if (step === 6) this.lookAlong([0.5, 1, 0.95], [0, 0, 1]);
    }

    const has = !!s.part;
    const done = step === 6 && !!s.result;
    const ghost = (m: THREE.MeshStandardMaterial, a: number) => {
      const t = a < 0.99;
      if (m.transparent !== t) {
        m.transparent = t;
        m.needsUpdate = true;
      }
      m.opacity = a;
    };
    this.grid.visible = step === 1 && has;
    this.jaw.visible = s.view.jaw && !!s.jaw;
    this.sep.visible = (step === 4 || step === 5) && !!sep && s.view.separator;
    this.part.visible = has && !done && (step < 4 || s.view.part);
    // Seeing through the teeth belongs to the supports step: the margin line is drawn on the solid part.
    ghost(this.part.material, step >= 4 ? 0.22 : step === 2 && (s.view.xray || s.selected) ? 0.42 : 1);
    this.bars.visible = done && s.view.bar;
    this.cap.visible = done && s.view.cap;
    ghost(this.cap.material, s.view.capOpacity);
    const dir = sep?.info.direction ?? [0, 0, 1];
    this.cap.position.set(dir[0] * s.view.lift, dir[1] * s.view.lift, dir[2] * s.view.lift);

    if (!p || s.doc?.marks !== p.doc?.marks || bar !== old || step !== was || s.selected !== p.selected || s.result !== p.result)
      this.drawMarks(s, step);
    if (!p || bar?.margin !== old?.margin || bar?.id !== old?.id || step !== was || s.point !== p.point || s.surface !== p.surface || s.doc?.bars !== p.doc?.bars)
      this.drawMargin(s, step);
    if (!s.brush) this.showCursor(null);
    const cv = this.renderer.domElement;
    cv.style.cursor = s.brush ? 'none' : (step === 2 && s.supportMode) || step === 3 || step === 1 ? 'crosshair' : 'grab';
    this.dirty = true;
  }

  private fat(points: V3[], color: number, width: number, opts: { depthTest?: boolean; opacity?: number; dashed?: boolean } = {}) {
    const g = new LineGeometry();
    g.setPositions(points.flat());
    const m = new LineMaterial({
      color, linewidth: width, depthTest: opts.depthTest ?? true, transparent: (opts.opacity ?? 1) < 1, opacity: opts.opacity ?? 1,
      dashed: opts.dashed ?? false, dashSize: 0.7, gapSize: 0.35, toneMapped: false,
    });
    m.resolution.set(this.el.clientWidth, this.el.clientHeight);
    this.lineMats.push(m);
    const l = new Line2(g, m);
    if (opts.dashed) l.computeLineDistances();
    l.renderOrder = 10;
    return l;
  }

  private wipe(g: THREE.Group) {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as (THREE.Material & { map?: THREE.Texture }) | undefined;
      if (mat && mat instanceof LineMaterial) this.lineMats = this.lineMats.filter((q) => q !== mat);
      mat?.map?.dispose();
      if (mat && mat !== this.metal) mat.dispose?.();
    });
    g.clear();
  }

  private ring(c: V3, axis: V3, r: number): V3[] {
    const [u, v] = basis(axis);
    return Array.from({ length: 49 }, (_, i) => {
      const a = (i * Math.PI) / 24;
      return add(c, add(mul(u, Math.cos(a) * r), mul(v, Math.sin(a) * r)));
    });
  }

  private ball(p: V3, r: number, color: number, front = true) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 20, 14),
      new THREE.MeshBasicMaterial({ color, depthTest: !front, transparent: front, toneMapped: false }),
    );
    m.position.copy(v3(p));
    m.renderOrder = 12;
    return m;
  }

  private drawMarks(s: State, step: number) {
    this.wipe(this.marks);
    if (step === 1)
      s.doc?.marks.forEach((p, i) => {
        this.marks.add(this.ball(p, 0.55, C.line));
        const l = this.label(String(i + 1), C.white, '#1a2430');
        l.position.copy(v3([p[0], p[1], p[2] + 3]));
        this.marks.add(l);
      });
    if (step === 2)
      activeBar(s)?.supports.forEach((q, i) => {
        const on = q.id === s.selected;
        const col = on ? C.gold : 0x1f9c74;
        const ax = norm(sub(q.top, q.base));
        const w = on ? 3 : 2;
        const o = { depthTest: false, opacity: 0.95 };
        const tip = mad(q.top, ax, 2.5);
        this.marks.add(this.fat([q.base, tip], col, w, { ...o, dashed: !on }));
        this.marks.add(this.fat(this.ring(q.base, ax, q.baseRadius), col, w, o));
        if (q.kind === 'implant') {
          this.marks.add(this.fat(this.ring(mad(q.base, ax, q.seat), ax, q.channelRadius + 0.25), col, w, o));
          this.marks.add(this.fat(this.ring(q.top, ax, q.channelRadius), col, w, o));
        }
        if (on) this.marks.add(this.ball(q.base, 0.7, C.gold), this.ball(tip, 0.7, C.gold));
        const l = this.label(String(i + 1).padStart(2, '0'), on ? C.gold : 0x16202b, on ? '#16202b' : '#ffffff');
        l.position.copy(v3(mad(tip, ax, 1.8)));
        l.userData.support = q.id;
        this.marks.add(l);
      });
    if (step === 6)
      for (const r of s.result?.report.bars ?? []) {
        if (!r.minSectionAt) continue;
        const l = this.label(`Thinnest: ${r.minSection.toFixed(1)} mm²`, 0xffffff, '#16202b', 1.2);
        const c = r.minSectionAt;
        const out = norm([c[0], c[1], 0]);
        const at = mad(c, out, 12);
        l.position.copy(v3(at));
        this.marks.add(l, this.fat([c, at], C.white, 1.5, { depthTest: false, opacity: 0.8 }));
      }
  }

  private drawMargin(s: State, step: number) {
    this.wipe(this.lines);
    if (!s.surface || !s.doc || step < 3 || step === 6) return;
    for (const b of s.doc.bars) {
      const on = b.id === s.doc.active;
      if (!b.margin.points.length) continue;
      const pts = marginOnSurface(s.surface, b.margin.points, b.margin.closed, 0.4).map((q) => this.lift(s.surface!, q.p));
      if (b.margin.closed && pts.length) pts.push(pts[0]);
      const col = on ? C.line : 0x8499ae;
      if (pts.length > 1) {
        this.lines.add(this.fat(pts, col, on ? 4 : 2.5));
        this.lines.add(this.fat(pts, col, 1.5, { depthTest: false, opacity: 0.16 }));
      }
      if (on && step === 3)
        b.margin.points.forEach((p, i) => {
          const first = i === 0 && !b.margin.closed;
          this.lines.add(this.ball(this.lift(s.surface!, p, 0.12), first ? 0.75 : 0.5, i === s.point ? C.gold : C.white, false));
        });
    }
  }

  /** Nudge a point off the surface so it does not flicker against it. */
  private lift(s: Surface, p: V3, h = 0.07): V3 {
    const c = s.closest(p);
    return mad(p, s.faceNormal(c.face).n, h);
  }

  // -------------------------------------------------------------- pointer

  private ray(e: { clientX: number; clientY: number }): { o: V3; d: V3 } {
    const r = this.renderer.domElement.getBoundingClientRect();
    const n = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(n, this.camera);
    const { origin: o, direction: d } = rc.ray;
    return { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z] };
  }

  private screen(p: V3): { x: number; y: number } {
    const v = v3(p).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  private hit(e: { clientX: number; clientY: number }) {
    const { o, d } = this.ray(e);
    return this.s.surface?.cast(o, d) ?? null;
  }

  private hitSep(e: { clientX: number; clientY: number }) {
    if (!this.sepSource) return null;
    if (!this.sepSurface) {
      const n = this.sepSource.pos.length / 3;
      this.sepSurface = new Surface({ pos: this.sepSource.pos, idx: Uint32Array.from({ length: n }, (_, i) => i) });
    }
    const { o, d } = this.ray(e);
    return this.sepSurface.cast(o, d);
  }

  /** Margin point under the pointer that is not hidden behind the part. */
  private pointAt(e: PointerEvent | MouseEvent): number | null {
    const m = activeBar(this.s)?.margin;
    if (!m) return null;
    const reach = (e as PointerEvent).pointerType === 'touch' ? 22 : 11;
    let best = reach;
    let at: number | null = null;
    const h = this.hit(e);
    const eye: V3 = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
    m.points.forEach((p, i) => {
      const q = this.screen(p);
      const d = Math.hypot(q.x - e.clientX, q.y - e.clientY);
      if (d < best && (!h || dist(eye, p) < h.t + 2.5)) (best = d), (at = i);
    });
    return at;
  }

  private supportAt(e: PointerEvent): { id: string; end: 'base' | 'top' | null } | null {
    const list = activeBar(this.s)?.supports ?? [];
    const reach = e.pointerType === 'touch' ? 26 : 16;
    const near = (p: V3) => {
      const q = this.screen(p);
      return Math.hypot(q.x - e.clientX, q.y - e.clientY) < reach;
    };
    const sel = list.find((q) => q.id === this.s.selected);
    const ends = (q: Support) => {
      const ax = norm(sub(q.top, q.base));
      return { tip: mad(q.top, ax, 2.5), tag: mad(q.top, ax, 4.3) };
    };
    if (sel) {
      if (near(ends(sel).tip)) return { id: sel.id, end: 'top' };
      if (near(sel.base)) return { id: sel.id, end: 'base' };
    }
    for (const q of list) if (near(ends(q).tag)) return { id: q.id, end: null };
    return null;
  }

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
    this.fly = null;
    if (e.button !== 0 || !e.isPrimary) {
      // A second finger means the camera, not the tool.
      if (this.drag && this.drag.kind !== 'point') this.cancelDrag();
      return;
    }
    const step = this.s.doc?.step;
    let d: Drag | null = null;
    if (step === 3) {
      const i = this.pointAt(e);
      if (i !== null) {
        d = { kind: 'point', i };
        useStore.setState({ point: i });
      } else if (this.s.marginMode === 'draw') {
        const h = this.hit(e);
        if (h) d = { kind: 'stroke', pts: [h.p] };
      }
    } else if (step === 2) {
      const q = this.supportAt(e);
      if (q?.end) d = { kind: 'support', id: q.id, end: q.end };
    } else if (step === 5 && this.s.brush) {
      const h = this.hitSep(e);
      if (h) {
        d = { kind: 'brush', dabs: [] };
        this.dab(d, h.p);
      }
    }
    if (d) {
      this.drag = d;
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
  };

  private cancelDrag() {
    this.drag = null;
    this.wipe(this.temp);
    this.controls.enabled = true;
    this.dirty = true;
  }

  private dab(d: Extract<Drag, { kind: 'brush' }>, p: V3) {
    const b = this.s.brush!;
    const last = d.dabs[d.dabs.length - 1];
    if (last && dist(last.p, p) < b.size * 0.45) return;
    d.dabs.push({ p, r: b.size, kind: b.kind, amount: b.kind === 'add' || b.kind === 'remove' ? b.amount : undefined });
    const m = this.ball(p, b.size * 0.92, b.kind === 'remove' || b.kind === 'plain' ? 0xffffff : C.gold);
    (m.material as THREE.MeshBasicMaterial).opacity = 0.35;
    this.temp.add(m);
    this.dirty = true;
  }

  private showCursor(h: { p: V3; n: V3 } | null) {
    if (this.cursor.visible !== !!h) this.dirty = true;
    this.cursor.visible = !!h;
    if (!h || !this.s.brush) return;
    this.cursor.position.copy(v3(h.p));
    this.cursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v3(h.n));
    this.cursor.scale.setScalar(this.s.brush.size);
    this.dirty = true;
  }

  private onMove = (e: PointerEvent) => {
    const d = this.drag;
    if (this.s.brush && this.s.doc?.step === 5) {
      const h = this.hitSep(e);
      this.showCursor(h);
      if (h && d?.kind === 'brush') this.dab(d, h.p);
      return;
    }
    if (!d || !e.isPrimary) return;
    if (d.kind === 'stroke') {
      const h = this.hit(e);
      if (!h || dist(h.p, d.pts[d.pts.length - 1]) < 0.35) return;
      d.pts.push(h.p);
      this.wipe(this.temp);
      this.temp.add(this.fat(d.pts.map((p) => this.lift(this.s.surface!, p)), C.gold, 4));
      this.dirty = true;
    } else if (d.kind === 'point') {
      const h = this.hit(e);
      const m = activeBar(this.s)?.margin;
      if (h && m) setMargin(m.points.map((p, i) => (i === d.i ? h.p : p)), m.closed, `drag${d.i}@${this.down?.t}`);
    } else if (d.kind === 'support') {
      const q = activeBar(this.s)?.supports.find((s) => s.id === d.id);
      if (!q) return;
      // Slide in the plane that faces the camera through the held end.
      const { o, d: dir } = this.ray(e);
      const ax = norm(sub(q.top, q.base));
      const held = d.end === 'base' ? q.base : mad(q.top, ax, 2.5);
      const n = this.viewDirection();
      const t = dot(sub(held, o), n) / dot(dir, n);
      const p = mad(o, dir, t);
      if (d.end === 'base') updateSupport(q.id, { base: p }, 'drag');
      else {
        const a2 = norm(sub(p, q.base));
        const L = Math.max(3, dist(p, q.base) - 2.5);
        updateSupport(q.id, { top: mad(q.base, a2, L) }, 'drag');
      }
    }
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    const down = this.down;
    if (!e.isPrimary) return;
    this.down = null;
    const still = !!down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5;
    if (d) {
      this.cancelDrag();
      if (d.kind === 'stroke' && d.pts.length > 4) drawStroke(d.pts);
      else if (d.kind === 'brush') {
        addDabs(d.dabs);
        // Keep the touched spots visible until the new separator arrives.
        for (const q of d.dabs) {
          const m = this.ball(q.p, q.r * 0.92, C.gold);
          (m.material as THREE.MeshBasicMaterial).opacity = 0.2;
          this.temp.add(m);
        }
      } else if (d.kind === 'point' && still) this.clickPoint(d.i);
      return;
    }
    if (!still || e.button !== 0 || e.target !== this.renderer.domElement) return;
    const s = this.s;
    const step = s.doc?.step;
    if (s.busy) return;
    if (step === 1) {
      const h = this.hit(e);
      if (h) addMark(h.p);
    } else if (step === 2) {
      const q = this.supportAt(e);
      if (q) return selectSupport(q.id);
      const h = this.hit(e);
      if (s.supportMode && h) void addSupport(h.p);
      else selectSupport(null);
    } else if (step === 3) {
      const h = this.hit(e);
      const m = activeBar(s)?.margin;
      if (!h || !m) return;
      if (!m.closed) {
        const pts = [...m.points, h.p];
        setMargin(pts, false);
        useStore.setState({ point: pts.length - 1 });
      } else {
        const on = this.onLine(e);
        if (on) {
          const pts = [...m.points];
          pts.splice(on.seg + 1, 0, on.p);
          setMargin(pts, true);
          useStore.setState({ point: on.seg + 1 });
        } else useStore.setState({ point: null });
      }
    }
  };

  /** A click on a point selects it; on the first point of an open line it closes the loop. */
  private clickPoint(i: number) {
    const m = activeBar(this.s)?.margin;
    if (m && !m.closed && i === 0 && m.points.length >= 4) {
      setMargin(m.points, true);
      useStore.setState({ point: null });
    }
  }

  private onLine(e: PointerEvent): { seg: number; p: V3 } | null {
    const m = activeBar(this.s)?.margin;
    if (!m || !this.s.surface) return null;
    let best = 12;
    let out: { seg: number; p: V3 } | null = null;
    const pts = marginOnSurface(this.s.surface, m.points, true, 0.5);
    pts.forEach((q, i) => {
      const a = this.screen(q.p);
      const d = Math.hypot(a.x - e.clientX, a.y - e.clientY);
      if (d < best) (best = d), (out = { seg: q.seg, p: lerp3(q.p, pts[(i + 1) % pts.length].p, 0.001) });
    });
    return out;
  }

  private onMenu = (e: MouseEvent) => {
    e.preventDefault();
    if (this.s.doc?.step !== 3) return;
    const i = this.pointAt(e);
    if (i !== null) removePoint(i);
  };
}
