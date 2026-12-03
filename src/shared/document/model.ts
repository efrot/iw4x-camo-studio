/**
 * Layered document model (pixel data kept separately from the JSON structure so the
 * structure can be snapshotted cheaply for undo and serialised to project files).
 *
 * A document has independent channel stacks:
 *   color     RGB of the texture (always composited opaque for export)
 *   mask      camo mask (exported into the colour map's alpha); weapon skins only
 *   specular  specular colour (RGB) of the spec map; optional
 *   gloss     gloss (spec map alpha); optional
 */

export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn'
  | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity'
  | 'add' | 'subtract' | 'linear-burn' | 'divide' | 'vivid-light' | 'linear-light' | 'pin-light' | 'hard-mix'
  | 'darker-color' | 'lighter-color' | 'pass-through';

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' }, { id: 'multiply', label: 'Multiply' }, { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' }, { id: 'soft-light', label: 'Soft Light' }, { id: 'hard-light', label: 'Hard Light' },
  { id: 'darken', label: 'Darken' }, { id: 'lighten', label: 'Lighten' }, { id: 'color-dodge', label: 'Color Dodge' },
  { id: 'color-burn', label: 'Color Burn' }, { id: 'linear-burn', label: 'Linear Burn' }, { id: 'add', label: 'Linear Dodge (Add)' },
  { id: 'vivid-light', label: 'Vivid Light' }, { id: 'linear-light', label: 'Linear Light' }, { id: 'pin-light', label: 'Pin Light' },
  { id: 'hard-mix', label: 'Hard Mix' }, { id: 'darker-color', label: 'Darker Color' }, { id: 'lighter-color', label: 'Lighter Color' },
  { id: 'subtract', label: 'Subtract' }, { id: 'divide', label: 'Divide' }, { id: 'difference', label: 'Difference' },
  { id: 'exclusion', label: 'Exclusion' }, { id: 'hue', label: 'Hue' }, { id: 'saturation', label: 'Saturation' },
  { id: 'color', label: 'Color' }, { id: 'luminosity', label: 'Luminosity' },
];

export type ChannelId = 'color' | 'mask' | 'specular' | 'gloss';

export interface Rect { x: number; y: number; w: number; h: number }

export interface LayerMask {
  /** id of the pixel buffer (gray in R channel) */
  pixels: string;
  bounds: Rect;
  /** value outside bounds, 0 (hide) or 255 (show) */
  defaultValue: number;
  enabled: boolean;
  linked: boolean;
}

export interface LayerEffects {
  stroke?: { enabled: boolean; size: number; color: string; opacity: number; position: 'outside' | 'center' | 'inside' };
  dropShadow?: { enabled: boolean; color: string; opacity: number; distance: number; angle: number; size: number };
  outerGlow?: { enabled: boolean; color: string; opacity: number; size: number };
  colorOverlay?: { enabled: boolean; color: string; opacity: number; blend: BlendMode };
}

export interface LayerTransform {
  /** translation in document pixels, scale, rotation in degrees (around the content centre) */
  tx: number; ty: number; sx: number; sy: number; rotation: number;
}

export interface LayerBase {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  locked: boolean;
  /** clip to the layer directly below (Photoshop clipping mask) */
  clip: boolean;
  mask?: LayerMask;
  effects?: LayerEffects;
  /** data the app could not interpret but keeps for round trips (e.g. unsupported PSD features) */
  preserved?: Record<string, unknown>;
  /** tag for UI badges, e.g. "Original texture", "Template guide" */
  role?: 'original' | 'guide' | 'generated' | 'decal' | 'paint';
}

export interface RasterLayer extends LayerBase {
  type: 'raster';
  pixels: string;
  bounds: Rect;
  /** optional non-destructive transform applied to the pixels at composite time */
  transform?: LayerTransform;
}

export interface GroupLayer extends LayerBase {
  type: 'group';
  children: Layer[];
  collapsed: boolean;
}

export type Adjustment =
  | { kind: 'hueSaturation'; hue: number; saturation: number; lightness: number; colorize: boolean }
  | { kind: 'brightnessContrast'; brightness: number; contrast: number }
  | { kind: 'levels'; inBlack: number; inWhite: number; gamma: number; outBlack: number; outWhite: number }
  | { kind: 'curves'; points: [number, number][] }
  | { kind: 'colorBalance'; shadows: [number, number, number]; midtones: [number, number, number]; highlights: [number, number, number] }
  | { kind: 'gradientMap'; stops: { pos: number; color: string }[] }
  | { kind: 'invert' }
  | { kind: 'blackWhite' }
  | { kind: 'threshold'; level: number }
  | { kind: 'posterize'; levels: number }
  | { kind: 'selectiveColor'; from: string; to: string; tolerance: number; softness: number }
  | { kind: 'vibrance'; amount: number };

export interface AdjustmentLayer extends LayerBase {
  type: 'adjustment';
  adjustment: Adjustment;
}

export type FillSpec =
  | { kind: 'solid'; color: string }
  | { kind: 'gradient'; stops: { pos: number; color: string }[]; angle: number; radial: boolean };

export interface FillLayer extends LayerBase {
  type: 'fill';
  fill: FillSpec;
}

export interface TextSpec {
  text: string;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  letterSpacing: number;
  x: number;
  y: number;
  rotation: number;
  outlineColor?: string;
  outlineWidth?: number;
}

export interface TextLayer extends LayerBase {
  type: 'text';
  text: TextSpec;
  /** rasterised cache */
  pixels: string;
  bounds: Rect;
}

export interface ProceduralSpec {
  style: string;
  seed: number;
  params: Record<string, number | string | boolean>;
  palette: string[];
  /** tile: seamless 2D tile (camo detail maps); object: evaluated in 3D model space and baked into UVs */
  space: 'tile' | 'uv' | 'object';
}

export interface ProceduralLayer extends LayerBase {
  type: 'procedural';
  procedural: ProceduralSpec;
  pixels: string;
  bounds: Rect;
}

export interface DecalSpec {
  /** id of the source image buffer */
  source: string;
  sourceSize: [number, number];
  x: number; y: number; scale: number; rotation: number;
  mirrorX: boolean; mirrorY: boolean;
  repeat: { enabled: boolean; spacingX: number; spacingY: number };
  tint?: string;
  tintAmount: number;
  outline?: { color: string; width: number };
}

export interface DecalLayer extends LayerBase {
  type: 'decal';
  decal: DecalSpec;
  pixels: string;
  bounds: Rect;
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'polygon' | 'star';
export interface ShapeSpec {
  kind: ShapeKind;
  x: number; y: number; w: number; h: number; rotation: number;
  fill: string | null; stroke: string | null; strokeWidth: number; sides: number; radius: number;
}
export interface ShapeLayer extends LayerBase {
  type: 'shape';
  shape: ShapeSpec;
  pixels: string;
  bounds: Rect;
}

export type Layer = RasterLayer | GroupLayer | AdjustmentLayer | FillLayer | TextLayer | ProceduralLayer | DecalLayer | ShapeLayer;
export type PixelLayer = RasterLayer | TextLayer | ProceduralLayer | DecalLayer | ShapeLayer;

export type DocumentKind = 'camo' | 'skin';

export interface DocumentTarget {
  weaponId: string | null;
  weaponName: string | null;
  /** camo docs: slot id (e.g. red_tiger) whose weapon_camo_* image gets replaced */
  camoSlot: string | null;
  /** exact game image this document replaces, e.g. weapon_camo_red_tiger or weapon_cheytac_new_col */
  image: string | null;
  /** extra maps replaced by the specular/gloss channels */
  specularImage: string | null;
}

export interface DocumentData {
  id: string;
  name: string;
  kind: DocumentKind;
  width: number;
  height: number;
  stacks: Partial<Record<ChannelId, Layer[]>>;
  target: DocumentTarget;
  guides: { axis: 'x' | 'y'; pos: number }[];
  meta: { author: string; description: string; createdAt: string; modifiedAt: string; tags: string[] };
}

export function isPixelLayer(l: Layer): l is PixelLayer {
  return l.type === 'raster' || l.type === 'text' || l.type === 'procedural' || l.type === 'decal' || l.type === 'shape';
}

let idCounter = 0;
export function newId(prefix = 'l'): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function baseLayer(name: string, extra: Partial<LayerBase> = {}): LayerBase {
  return { id: newId(), name, visible: true, opacity: 1, blend: 'normal', locked: false, clip: false, ...extra };
}

/** Depth-first visitor over a stack (children before moving on). */
export function walkLayers(layers: Layer[], fn: (l: Layer, parent: GroupLayer | null, index: number) => void, parent: GroupLayer | null = null): void {
  layers.forEach((l, i) => {
    fn(l, parent, i);
    if (l.type === 'group') walkLayers(l.children, fn, l);
  });
}

export function findLayer(layers: Layer[], id: string): { layer: Layer; parent: GroupLayer | null; siblings: Layer[]; index: number } | null {
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    if (l.id === id) return { layer: l, parent: null, siblings: layers, index: i };
    if (l.type === 'group') {
      const r = findLayer(l.children, id);
      if (r) return r.parent ? r : { ...r, parent: l };
    }
  }
  return null;
}

export function pixelIdsOf(layers: Layer[]): Set<string> {
  const ids = new Set<string>();
  walkLayers(layers, (l) => {
    if ('pixels' in l && typeof l.pixels === 'string') ids.add(l.pixels);
    if (l.mask) ids.add(l.mask.pixels);
    if (l.type === 'decal') ids.add(l.decal.source);
  });
  return ids;
}

export function cloneStructure<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function parseColor(c: string): [number, number, number, number] {
  const s = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16), 255];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), m[2] ? parseInt(m[2], 16) : 255];
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return [p[0] | 0, p[1] | 0, p[2] | 0, p.length > 3 ? Math.round(p[3] * 255) : 255];
  }
  return [0, 0, 0, 255];
}

export function toHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export function rectIntersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const btm = Math.min(a.y + a.h, b.y + b.h);
  if (r <= x || btm <= y) return null;
  return { x, y, w: r - x, h: btm - y };
}

export function rectUnion(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
