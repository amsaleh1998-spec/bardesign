import type { M4, V3 } from './vec';

/** Indexed triangle mesh, vertices welded. */
export interface Tri {
  pos: Float32Array;
  idx: Uint32Array;
}

export type SupportKind = 'implant' | 'tooth';

/** A thing the bar stands on. `base` is on the tissue side, `top` where the axis leaves the teeth. */
export interface Support {
  id: string;
  kind: SupportKind;
  base: V3;
  top: V3;
  /** Outer radius of the platform or stump at the base. */
  baseRadius: number;
  /** Radius of the screw channel (implants only). */
  channelRadius: number;
  /** Distance from the base to the screw seat, along the axis. */
  seat: number;
  found?: boolean;
}

export interface Margin {
  points: V3[];
  closed: boolean;
}

export type RoughForm = 'classic' | 'rail';

export interface Form {
  rough: RoughForm;
  height: number;
  topTaper: number;
  narrow: number;
  finishStep: number;
  tiltX: number;
  tiltY: number;
  moveX: number;
  moveY: number;
  railWidth: number;
}

export type Retention = 'none' | 'grooves' | 'cells';

export interface Refine {
  edgeRadius: number;
  shoulder: number;
  cementGap: number;
  cementStart: number;
  retention: Retention;
  retentionArea: 'whole' | 'painted';
  grooveCount: number;
  grooveWidth: number;
  grooveDepth: number;
  cellSize: number;
  cellLine: number;
  cellDepth: number;
  /** null = automatic. Direction the superstructure is lifted off, in the working frame. */
  direction: V3 | null;
  fillUndercuts: boolean;
  recutChannels: boolean;
}

/** One brush touch on the separator. */
export interface Dab {
  p: V3;
  r: number;
  kind: 'plain' | 'pattern' | 'add' | 'remove';
  amount?: number;
}

export interface BarDesign {
  id: string;
  name: string;
  supports: Support[];
  margin: Margin;
  form: Form;
  refine: Refine;
  dabs: Dab[];
}

export interface SeparatorInfo {
  /** Largest finish step the shoulder carries. */
  maxStep: number;
  stepUsed: number;
  /** 5th percentile thickness of the superstructure over the bar, mm. */
  minThickness: number;
  /** Share of the bar surface (0..1) that would come through the teeth. */
  perforated: number;
  /** Share of the bar surface (0..1) with less than 0.8 mm above it. */
  thin: number;
  /** Bar surface above the shoulder, mm². */
  area: number;
  undercutArea: number;
  direction: V3;
  directionTilt: number;
  topZ: number;
  warnings: string[];
}

export interface ShadedMesh {
  pos: Float32Array;
  nor: Float32Array;
  /** Per-vertex tag: 0 wall/top, 1 shoulder, 2 undercut, 3 thin, 4 perforation, 5 below the margin. */
  tag?: Uint8Array;
}

export interface SeparatorResult {
  mesh: ShadedMesh;
  info: SeparatorInfo;
}

export interface BarReport {
  barId: string;
  name: string;
  volume: number;
  length: number;
  minSection: number;
  minSectionAt: V3 | null;
  cantilevers: [number, number];
  pieces: number;
}

export interface CutResult {
  bars: { barId: string; name: string; mesh: ShadedMesh }[];
  superstructure: ShadedMesh;
  report: { bars: BarReport[]; superVolume: number; superPieces: number; warnings: string[] };
}

export interface LoadInfo {
  triangles: number;
  size: V3;
  watertight: boolean;
  repaired: 'none' | 'patched' | 'rebuilt' | 'failed';
  note: string;
}

export type { M4, V3 };

export const defaultForm = (): Form => ({
  rough: 'classic',
  height: 3,
  topTaper: 0,
  narrow: 0,
  finishStep: 0.2,
  tiltX: 0,
  tiltY: 0,
  moveX: 0,
  moveY: 0,
  railWidth: 4,
});

export const defaultRefine = (): Refine => ({
  edgeRadius: 0.4,
  shoulder: 0.6,
  cementGap: 0.05,
  cementStart: 0.8,
  retention: 'none',
  retentionArea: 'whole',
  grooveCount: 3,
  grooveWidth: 0.4,
  grooveDepth: 0.2,
  cellSize: 1.8,
  cellLine: 0.35,
  cellDepth: 0.15,
  direction: null,
  fillUndercuts: false,
  recutChannels: false,
});

export const uid = () => Math.random().toString(36).slice(2, 10);

export const newBar = (n: number): BarDesign => ({
  id: uid(),
  name: `Bar ${n}`,
  supports: [],
  margin: { points: [], closed: false },
  form: defaultForm(),
  refine: defaultRefine(),
  dabs: [],
});
