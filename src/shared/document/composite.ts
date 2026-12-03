/**
 * Software layer compositor. Pure TypeScript so the exact same code renders the editor
 * canvas, the 3D preview texture, exports and the unit tests.
 *
 * Layer order: index 0 is the BOTTOM layer (same as PSD / ag-psd).
 * Internally the backdrop is premultiplied Float32 RGBA in 0..1 over the requested region.
 * Implements W3C/Photoshop separable + non-separable blend modes, opacity, raster layer masks,
 * clipping masks (clipped layers use the base layer's coverage), isolated and pass-through groups,
 * adjustment layers, fill layers, non-destructive transforms and layer effects.
 */
import type { FillSpec, GroupLayer, Layer, LayerMask, LayerTransform, PixelLayer, Rect, FillLayer, BlendMode, AdjustmentLayer } from './model';
import { isPixelLayer, parseColor, rectIntersect, rectUnion } from './model';
import { blendChannel, blendNonSeparable, isNonSeparable } from './blend';
import { compileAdjustment, gradientLut } from './adjustments';
import { applyEffects, effectsActive, effectsExtent } from './effects';

export interface PixelBuffer { width: number; height: number; data: Uint8ClampedArray }
export interface PixelSource { get(id: string): PixelBuffer | undefined }

export interface CompositeOptions {
  /** area of the document to render (default: whole document) */
  region?: Rect;
  /** straight RGBA 0..255 painted below everything (default transparent) */
  background?: [number, number, number, number] | null;
  /** when set, only these layer ids are drawn (include ancestors + descendants, see soloSet) */
  only?: ReadonlySet<string> | null;
}

interface Ctx {
  src: PixelSource;
  W: number;
  H: number;
  region: Rect;
  only: ReadonlySet<string> | null;
}

export interface FloatImage { rect: Rect; data: Float32Array }

// ---------------------------------------------------------------- geometry

export function layerMatrix(b: Rect, t: LayerTransform): [number, number, number, number, number, number] {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const r = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  const a = cos * t.sx, bb = sin * t.sx, c = -sin * t.sy, d = cos * t.sy;
  return [a, bb, c, d, cx + t.tx - (a * cx + c * cy), cy + t.ty - (bb * cx + d * cy)];
}

export function invertMatrix(m: number[]): [number, number, number, number, number, number] | null {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)];
}

function isIdentity(t?: LayerTransform): boolean {
  return !t || (t.tx === 0 && t.ty === 0 && t.sx === 1 && t.sy === 1 && t.rotation === 0);
}

function bufferRect(l: PixelLayer, src: PixelSource): Rect {
  const buf = src.get(l.pixels);
  return { x: l.bounds.x, y: l.bounds.y, w: buf?.width ?? l.bounds.w, h: buf?.height ?? l.bounds.h };
}

/** Document-space bounding box of a pixel layer's content (after its transform). */
export function pixelLayerRect(l: PixelLayer, src: PixelSource): Rect {
  const b = bufferRect(l, src);
  if (l.type !== 'raster' || isIdentity(l.transform)) return b;
  const m = layerMatrix(b, l.transform!);
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
    xs.push(m[0] * x + m[2] * y + m[4]);
    ys.push(m[1] * x + m[3] * y + m[5]);
  }
  const x0 = Math.floor(Math.min(...xs)), y0 = Math.floor(Math.min(...ys));
  return { x: x0, y: y0, w: Math.ceil(Math.max(...xs)) - x0, h: Math.ceil(Math.max(...ys)) - y0 };
}

function expand(r: Rect, e: number): Rect {
  return { x: r.x - e, y: r.y - e, w: r.w + 2 * e, h: r.h + 2 * e };
}

/** Area a layer can affect (null = nothing). */
export function layerExtent(l: Layer, src: PixelSource, W: number, H: number): Rect | null {
  const doc = { x: 0, y: 0, w: W, h: H };
  if (isPixelLayer(l)) {
    const r = expand(pixelLayerRect(l, src), effectsActive(l.effects) ? effectsExtent(l.effects) : 0);
    return rectIntersect(r, doc);
  }
  if (l.type === 'group') {
    let u: Rect | null = null;
    for (const c of l.children) if (c.visible) u = rectUnion(u, layerExtent(c, src, W, H));
    return u;
  }
  return doc;
}

// ---------------------------------------------------------------- sampling

function maskValues(mask: LayerMask, src: PixelSource, rect: Rect): Float32Array {
  const out = new Float32Array(rect.w * rect.h);
  const def = mask.defaultValue / 255;
  const buf = src.get(mask.pixels);
  const bx = mask.bounds.x, by = mask.bounds.y;
  const bw = buf?.width ?? 0, bh = buf?.height ?? 0;
  for (let y = 0; y < rect.h; y++) {
    const sy = rect.y + y - by;
    for (let x = 0; x < rect.w; x++) {
      const sx = rect.x + x - bx;
      out[y * rect.w + x] = buf && sx >= 0 && sy >= 0 && sx < bw && sy < bh ? buf.data[(sy * bw + sx) * 4] / 255 : def;
    }
  }
  return out;
}

/** Straight RGBA float of a pixel layer over `rect` (doc coords), without mask/effects. */
function samplePixelLayer(l: PixelLayer, src: PixelSource, rect: Rect): Float32Array {
  const out = new Float32Array(rect.w * rect.h * 4);
  const buf = src.get(l.pixels);
  if (!buf) return out;
  const d = buf.data, bw = buf.width, bh = buf.height;
  const bx = l.bounds.x, by = l.bounds.y;
  if (l.type !== 'raster' || isIdentity(l.transform)) {
    for (let y = 0; y < rect.h; y++) {
      const sy = rect.y + y - by;
      if (sy < 0 || sy >= bh) continue;
      for (let x = 0; x < rect.w; x++) {
        const sx = rect.x + x - bx;
        if (sx < 0 || sx >= bw) continue;
        const s = (sy * bw + sx) * 4, o = (y * rect.w + x) * 4;
        out[o] = d[s] / 255; out[o + 1] = d[s + 1] / 255; out[o + 2] = d[s + 2] / 255; out[o + 3] = d[s + 3] / 255;
      }
    }
    return out;
  }
  const inv = invertMatrix(layerMatrix({ x: bx, y: by, w: bw, h: bh }, l.transform!));
  if (!inv) return out;
  const [ia, ib, ic, id, ie, iff] = inv;
  const px = (ix: number, iy: number, k: number): number => (ix < 0 || iy < 0 || ix >= bw || iy >= bh ? 0 : d[(iy * bw + ix) * 4 + k]);
  for (let y = 0; y < rect.h; y++) {
    const dy = rect.y + y + 0.5;
    for (let x = 0; x < rect.w; x++) {
      const dx = rect.x + x + 0.5;
      const fx = ia * dx + ic * dy + ie - bx - 0.5;
      const fy = ib * dx + id * dy + iff - by - 0.5;
      if (fx < -1 || fy < -1 || fx > bw || fy > bh) continue;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      const a00 = px(x0, y0, 3) * w00, a10 = px(x0 + 1, y0, 3) * w10, a01 = px(x0, y0 + 1, 3) * w01, a11 = px(x0 + 1, y0 + 1, 3) * w11;
      const a = a00 + a10 + a01 + a11;
      if (a <= 0) continue;
      const o = (y * rect.w + x) * 4;
      for (let k = 0; k < 3; k++) {
        out[o + k] = (px(x0, y0, k) * a00 + px(x0 + 1, y0, k) * a10 + px(x0, y0 + 1, k) * a01 + px(x0 + 1, y0 + 1, k) * a11) / a / 255;
      }
      out[o + 3] = a / 255;
    }
  }
  return out;
}

export function fillValue(fill: FillSpec, W: number, H: number): (x: number, y: number) => [number, number, number, number] {
  if (fill.kind === 'solid') {
    const c = parseColor(fill.color);
    const v: [number, number, number, number] = [c[0] / 255, c[1] / 255, c[2] / 255, c[3] / 255];
    return () => v;
  }
  const lut = gradientLut(fill.stops.map((s) => ({ pos: s.pos, color: s.color })));
  const cx = W / 2, cy = H / 2;
  const r = (fill.angle * Math.PI) / 180;
  const dx = Math.cos(r), dy = -Math.sin(r);
  const half = Math.abs(cx * dx) + Math.abs(cy * dy) || 1;
  const rad = Math.max(W, H) / 2 || 1;
  return (x, y) => {
    let t = fill.radial ? Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / rad : ((x + 0.5 - cx) * dx + (y + 0.5 - cy) * dy) / (2 * half) + 0.5;
    t = Math.max(0, Math.min(1, t));
    const i = Math.round(t * 255) * 4;
    return [lut[i] / 255, lut[i + 1] / 255, lut[i + 2] / 255, lut[i + 3] / 255];
  };
}

function sampleFill(l: FillLayer, rect: Rect, W: number, H: number): Float32Array {
  const out = new Float32Array(rect.w * rect.h * 4);
  const f = fillValue(l.fill, W, H);
  for (let y = 0; y < rect.h; y++)
    for (let x = 0; x < rect.w; x++) {
      const v = f(rect.x + x, rect.y + y);
      out.set(v, (y * rect.w + x) * 4);
    }
  return out;
}

/** Layer content incl. mask and effects, cropped to the context region. */
function layerSource(l: PixelLayer | FillLayer, ctx: Ctx): FloatImage | null {
  const doc = { x: 0, y: 0, w: ctx.W, h: ctx.H };
  const fx = effectsActive(l.effects) ? l.effects! : null;
  const ext = fx ? effectsExtent(fx) : 0;
  const full = l.type === 'fill' ? doc : rectIntersect(expand(pixelLayerRect(l, ctx.src), ext), doc);
  if (!full) return null;
  // compute over the region grown by the effects reach so blurs/strokes near the edge are correct
  const work = rectIntersect(full, expand(ctx.region, ext));
  const out = work && rectIntersect(work, ctx.region);
  if (!work || !out) return null;
  let data = l.type === 'fill' ? sampleFill(l, work, ctx.W, ctx.H) : samplePixelLayer(l, ctx.src, work);
  if (l.mask?.enabled) {
    const m = maskValues(l.mask, ctx.src, work);
    for (let i = 0; i < m.length; i++) data[i * 4 + 3] *= m[i];
  }
  if (fx) data = applyEffects(fx, data, work.w, work.h);
  if (work.x === out.x && work.y === out.y && work.w === out.w && work.h === out.h) return { rect: out, data };
  const crop = new Float32Array(out.w * out.h * 4);
  for (let y = 0; y < out.h; y++) {
    const s = ((out.y - work.y + y) * work.w + (out.x - work.x)) * 4;
    crop.set(data.subarray(s, s + out.w * 4), y * out.w * 4);
  }
  return { rect: out, data: crop };
}

// ---------------------------------------------------------------- blending

const tmpB: [number, number, number] = [0, 0, 0];
const tmpS: [number, number, number] = [0, 0, 0];

/**
 * Blend a straight (or premultiplied when premultSrc) source image covering `rect` into the
 * premultiplied backdrop. `cov` is an optional region-sized multiplier (group mask × clip).
 * When `cover` is given, the effective source alpha per pixel is written into it (for clipping).
 */
function blendInto(
  dst: Float32Array, ctx: Ctx, img: FloatImage, premultSrc: boolean, mode: BlendMode, opacity: number,
  cov: Float32Array | null, cover: Float32Array | null,
): void {
  const R = ctx.region, rect = img.rect, s = img.data;
  const sep = !isNonSeparable(mode);
  const normal = mode === 'normal' || mode === 'pass-through';
  for (let y = 0; y < rect.h; y++) {
    const ry = rect.y - R.y + y;
    for (let x = 0; x < rect.w; x++) {
      const ri = ry * R.w + (rect.x - R.x + x);
      const si = (y * rect.w + x) * 4;
      let as = s[si + 3] * opacity;
      if (cov) as *= cov[ri];
      if (cover) cover[ri] = as;
      if (as <= 0) continue;
      let sr = s[si], sg = s[si + 1], sb = s[si + 2];
      if (premultSrc) {
        const a0 = s[si + 3];
        sr /= a0; sg /= a0; sb /= a0;
      }
      const di = ri * 4;
      const ab = dst[di + 3];
      if (!normal && ab > 0) {
        const cbr = dst[di] / ab, cbg = dst[di + 1] / ab, cbb = dst[di + 2] / ab;
        let br: number, bg: number, bb: number;
        if (sep) {
          br = blendChannel(mode, cbr, sr); bg = blendChannel(mode, cbg, sg); bb = blendChannel(mode, cbb, sb);
        } else {
          tmpB[0] = cbr; tmpB[1] = cbg; tmpB[2] = cbb; tmpS[0] = sr; tmpS[1] = sg; tmpS[2] = sb;
          [br, bg, bb] = blendNonSeparable(mode, tmpB, tmpS);
        }
        sr = (1 - ab) * sr + ab * br;
        sg = (1 - ab) * sg + ab * bg;
        sb = (1 - ab) * sb + ab * bb;
      }
      const k = 1 - as;
      dst[di] = sr * as + dst[di] * k;
      dst[di + 1] = sg * as + dst[di + 1] * k;
      dst[di + 2] = sb * as + dst[di + 2] * k;
      dst[di + 3] = as + ab * k;
    }
  }
}

function applyAdjustmentLayer(dst: Float32Array, ctx: Ctx, l: AdjustmentLayer, clip: Float32Array | null, cover: Float32Array | null): void {
  const R = ctx.region;
  const fn = compileAdjustment(l.adjustment);
  const mask = l.mask?.enabled ? maskValues(l.mask, ctx.src, R) : null;
  const mode = l.blend;
  const sep = !isNonSeparable(mode);
  const normal = mode === 'normal' || mode === 'pass-through';
  for (let i = 0; i < R.w * R.h; i++) {
    let k = l.opacity;
    if (mask) k *= mask[i];
    if (clip) k *= clip[i];
    if (cover) cover[i] = k;
    const di = i * 4;
    const ab = dst[di + 3];
    if (k <= 0 || ab <= 0) continue;
    const cr = dst[di] / ab, cg = dst[di + 1] / ab, cb = dst[di + 2] / ab;
    const v = fn(cr * 255, cg * 255, cb * 255);
    let ar = Math.max(0, Math.min(1, v[0] / 255)), ag = Math.max(0, Math.min(1, v[1] / 255)), abl = Math.max(0, Math.min(1, v[2] / 255));
    if (!normal) {
      if (sep) { ar = blendChannel(mode, cr, ar); ag = blendChannel(mode, cg, ag); abl = blendChannel(mode, cb, abl); }
      else [ar, ag, abl] = blendNonSeparable(mode, [cr, cg, cb], [ar, ag, abl]);
    }
    dst[di] = (cr + (ar - cr) * k) * ab;
    dst[di + 1] = (cg + (ag - cg) * k) * ab;
    dst[di + 2] = (cb + (abl - cb) * k) * ab;
  }
}

function drawGroup(g: GroupLayer, ctx: Ctx, dst: Float32Array, clip: Float32Array | null, cover: Float32Array | null): void {
  const R = ctx.region;
  const n = R.w * R.h;
  const mask = g.mask?.enabled ? maskValues(g.mask, ctx.src, R) : null;
  if (g.blend === 'pass-through') {
    const copy = dst.slice();
    compositeList(g.children, ctx, copy);
    for (let i = 0; i < n; i++) {
      let k = g.opacity;
      if (mask) k *= mask[i];
      if (clip) k *= clip[i];
      const di = i * 4;
      if (cover) cover[i] = k * copy[di + 3];
      if (k <= 0) continue;
      for (let c = 0; c < 4; c++) dst[di + c] += (copy[di + c] - dst[di + c]) * k;
    }
    return;
  }
  const iso = new Float32Array(n * 4);
  compositeList(g.children, ctx, iso);
  let cov: Float32Array | null = null;
  if (mask || clip) {
    cov = new Float32Array(n);
    for (let i = 0; i < n; i++) cov[i] = (mask ? mask[i] : 1) * (clip ? clip[i] : 1);
  }
  blendInto(dst, ctx, { rect: R, data: iso }, true, g.blend, g.opacity, cov, cover);
}

function drawLayer(l: Layer, ctx: Ctx, dst: Float32Array, clip: Float32Array | null, cover: Float32Array | null): void {
  if (l.type === 'group') return drawGroup(l, ctx, dst, clip, cover);
  if (l.type === 'adjustment') return applyAdjustmentLayer(dst, ctx, l, clip, cover);
  const img = layerSource(l, ctx);
  if (!img) return;
  blendInto(dst, ctx, img, false, l.blend, l.opacity, clip, cover);
}

function visible(l: Layer, ctx: Ctx): boolean {
  return l.visible && l.opacity > 0 && (!ctx.only || ctx.only.has(l.id));
}

function compositeList(layers: Layer[], ctx: Ctx, dst: Float32Array): void {
  const n = ctx.region.w * ctx.region.h;
  let base: Float32Array | null = null;
  let baseHidden = false;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const clipped = l.clip && i > 0 && (base !== null || baseHidden);
    if (clipped) {
      if (baseHidden || !visible(l, ctx)) continue;
      drawLayer(l, ctx, dst, base, null);
      continue;
    }
    // l is a clipping base (or a plain layer)
    base = null;
    baseHidden = false;
    if (!visible(l, ctx)) {
      baseHidden = true;
      continue;
    }
    const needCover = !!layers[i + 1]?.clip;
    const cover: Float32Array | null = needCover ? new Float32Array(n) : null;
    drawLayer(l, ctx, dst, null, cover);
    base = cover;
  }
}

function makeCtx(src: PixelSource, W: number, H: number, opts: CompositeOptions): Ctx {
  const doc = { x: 0, y: 0, w: W, h: H };
  const region = opts.region ? rectIntersect(opts.region, doc) ?? { x: 0, y: 0, w: 0, h: 0 } : doc;
  return { src, W, H, region, only: opts.only ?? null };
}

/** Composite into premultiplied float RGBA over the region. */
export function compositeFloat(layers: Layer[], src: PixelSource, W: number, H: number, opts: CompositeOptions = {}): FloatImage {
  const ctx = makeCtx(src, W, H, opts);
  const n = ctx.region.w * ctx.region.h;
  const dst = new Float32Array(n * 4);
  if (opts.background) {
    const [r, g, b, a] = opts.background.map((v) => v / 255);
    for (let i = 0; i < n; i++) {
      dst[i * 4] = r * a; dst[i * 4 + 1] = g * a; dst[i * 4 + 2] = b * a; dst[i * 4 + 3] = a;
    }
  }
  if (n > 0) compositeList(layers, ctx, dst);
  return { rect: ctx.region, data: dst };
}

/** Composite to straight 8-bit RGBA (width/height = region size). */
export function compositeStack(layers: Layer[], src: PixelSource, W: number, H: number, opts: CompositeOptions = {}): PixelBuffer & { rect: Rect } {
  const f = compositeFloat(layers, src, W, H, opts);
  const out = new Uint8ClampedArray(f.rect.w * f.rect.h * 4);
  const d = f.data;
  for (let i = 0; i < out.length; i += 4) {
    const a = d[i + 3];
    if (a <= 0) continue;
    out[i] = (d[i] / a) * 255;
    out[i + 1] = (d[i + 1] / a) * 255;
    out[i + 2] = (d[i + 2] / a) * 255;
    out[i + 3] = a * 255;
  }
  return { width: f.rect.w, height: f.rect.h, data: out, rect: f.rect };
}

/** Ids of a layer, its ancestors and its descendants (for solo / isolate previews). */
export function soloSet(layers: Layer[], id: string): Set<string> {
  const out = new Set<string>();
  const visit = (list: Layer[], chain: string[]): boolean => {
    for (const l of list) {
      if (l.id === id) {
        chain.forEach((c) => out.add(c));
        const addAll = (x: Layer) => {
          out.add(x.id);
          if (x.type === 'group') x.children.forEach(addAll);
        };
        addAll(l);
        return true;
      }
      if (l.type === 'group' && visit(l.children, [...chain, l.id])) return true;
    }
    return false;
  };
  visit(layers, []);
  return out;
}

/** Topmost visible pixel layer with alpha ≥ threshold at a document pixel. */
export function pickLayerAt(layers: Layer[], src: PixelSource, x: number, y: number, threshold = 0.1): PixelLayer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.visible) continue;
    if (l.type === 'group') {
      const hit = pickLayerAt(l.children, src, x, y, threshold);
      if (hit) return hit;
      continue;
    }
    if (!isPixelLayer(l) || l.locked) continue;
    const r = pixelLayerRect(l, src);
    if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) continue;
    const s = samplePixelLayer(l, src, { x, y, w: 1, h: 1 });
    if (s[3] >= threshold) return l;
  }
  return null;
}

/** Convenience: an in-memory pixel source backed by a Map. */
export class PixelStore implements PixelSource {
  readonly map = new Map<string, PixelBuffer>();
  get(id: string): PixelBuffer | undefined {
    return this.map.get(id);
  }
  set(id: string, buf: PixelBuffer): void {
    this.map.set(id, buf);
  }
  has(id: string): boolean {
    return this.map.has(id);
  }
  delete(id: string): void {
    this.map.delete(id);
  }
  /** drop buffers not in `keep` */
  collect(keep: Set<string>): number {
    let n = 0;
    for (const id of [...this.map.keys()]) if (!keep.has(id)) { this.map.delete(id); n++; }
    return n;
  }
}


/** Straight float RGBA (0..1) → 8-bit buffer. */
export function floatToBuffer(f: Float32Array, w: number, h: number, premultiplied = false): PixelBuffer {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < out.length; i += 4) {
    const a = f[i + 3];
    if (a <= 0) continue;
    const k = premultiplied ? 1 / a : 1;
    out[i] = f[i] * k * 255;
    out[i + 1] = f[i + 1] * k * 255;
    out[i + 2] = f[i + 2] * k * 255;
    out[i + 3] = a * 255;
  }
  return { width: w, height: h, data: out };
}

/** A pixel layer's own content in document space with its transform baked in (no mask, effects or opacity). */
export function rasterizePixelLayer(l: PixelLayer, src: PixelSource): { rect: Rect; buffer: PixelBuffer } {
  const rect = pixelLayerRect(l, src);
  if (rect.w <= 0 || rect.h <= 0) return { rect: { x: 0, y: 0, w: 1, h: 1 }, buffer: { width: 1, height: 1, data: new Uint8ClampedArray(4) } };
  return { rect, buffer: floatToBuffer(samplePixelLayer(l, src, rect), rect.w, rect.h) };
}
