/**
 * Layer effects (stroke, drop shadow, outer glow, colour overlay) and the raster
 * helpers they need: exact Euclidean distance transform and a separable box blur.
 * All buffers are Float32 with straight (non-premultiplied) RGBA in 0..1.
 */
import type { LayerEffects } from './model';
import { parseColor } from './model';
import { blendChannel, blendNonSeparable, isNonSeparable } from './blend';

const INF = 1e20;

/** 1D squared distance transform (Felzenszwalb & Huttenlocher). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Euclidean distance from every pixel to the nearest pixel where `inside(i)` is true. */
export function distanceTransform(w: number, h: number, inside: (i: number) => boolean): Float32Array {
  const grid = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) grid[i] = inside(i) ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(grid[i]);
  return out;
}

function boxBlurPass(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean): void {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 1 : w;
  const inv = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * w : l;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[base + Math.min(len - 1, Math.max(0, k)) * step];
    for (let i = 0; i < len; i++) {
      dst[base + i * step] = acc * inv;
      const add = Math.min(len - 1, i + r + 1);
      const sub = Math.max(0, i - r);
      acc += src[base + add * step] - src[base + sub * step];
    }
  }
}

/** Approximate gaussian blur of a single channel (3 box passes); `size` is the visible spread in px. */
export function blurChannel(a: Float32Array, w: number, h: number, size: number): Float32Array {
  const r = Math.max(0, Math.round(size / 3));
  if (r === 0) return a.slice();
  const s = a.slice();
  const t = new Float32Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    boxBlurPass(s, t, w, h, r, true);
    boxBlurPass(t, s, w, h, r, false);
  }
  return s;
}

export function effectsActive(fx?: LayerEffects): boolean {
  return !!fx && !!(fx.stroke?.enabled || fx.dropShadow?.enabled || fx.outerGlow?.enabled || fx.colorOverlay?.enabled);
}

/** How far effects can reach beyond the layer's own pixels. */
export function effectsExtent(fx?: LayerEffects): number {
  if (!fx) return 0;
  let e = 0;
  if (fx.stroke?.enabled && fx.stroke.position !== 'inside') e = Math.max(e, fx.stroke.size);
  if (fx.dropShadow?.enabled) e = Math.max(e, fx.dropShadow.distance + fx.dropShadow.size);
  if (fx.outerGlow?.enabled) e = Math.max(e, fx.outerGlow.size * 1.5);
  return Math.ceil(e) + 2;
}

/** Normal "over" of a straight colour with coverage onto a premultiplied buffer. */
function overColor(dst: Float32Array, i: number, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  const k = 1 - a;
  dst[i] = r * a + dst[i] * k;
  dst[i + 1] = g * a + dst[i + 1] * k;
  dst[i + 2] = b * a + dst[i + 2] * k;
  dst[i + 3] = a + dst[i + 3] * k;
}

/**
 * Renders the layer content plus its effects. Input and output are straight RGBA (w*h*4).
 * Order bottom→top: drop shadow, outer glow, outside stroke, content (with colour overlay), inside stroke.
 */
export function applyEffects(fx: LayerEffects, content: Float32Array, w: number, h: number): Float32Array {
  const n = w * h;
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) alpha[i] = content[i * 4 + 3];
  const out = new Float32Array(n * 4);

  if (fx.dropShadow?.enabled) {
    const ds = fx.dropShadow;
    const rad = (ds.angle * Math.PI) / 180;
    const dx = Math.round(-Math.cos(rad) * ds.distance);
    const dy = Math.round(Math.sin(rad) * ds.distance);
    const shifted = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const sy = y - dy;
      if (sy < 0 || sy >= h) continue;
      for (let x = 0; x < w; x++) {
        const sx = x - dx;
        if (sx >= 0 && sx < w) shifted[y * w + x] = alpha[sy * w + sx];
      }
    }
    const blurred = blurChannel(shifted, w, h, ds.size);
    const [r, g, b] = parseColor(ds.color);
    for (let i = 0; i < n; i++) overColor(out, i * 4, r / 255, g / 255, b / 255, blurred[i] * ds.opacity);
  }
  if (fx.outerGlow?.enabled) {
    const og = fx.outerGlow;
    const blurred = blurChannel(alpha, w, h, og.size);
    const [r, g, b] = parseColor(og.color);
    for (let i = 0; i < n; i++) overColor(out, i * 4, r / 255, g / 255, b / 255, Math.min(1, blurred[i] * 2) * og.opacity);
  }
  let insideStroke: Float32Array | null = null;
  let strokeRgb: [number, number, number] = [0, 0, 0];
  if (fx.stroke?.enabled && fx.stroke.size > 0) {
    const st = fx.stroke;
    const [r, g, b] = parseColor(st.color);
    strokeRgb = [r / 255, g / 255, b / 255];
    const outSize = st.position === 'outside' ? st.size : st.position === 'center' ? st.size / 2 : 0;
    const inSize = st.position === 'inside' ? st.size : st.position === 'center' ? st.size / 2 : 0;
    if (outSize > 0) {
      const d = distanceTransform(w, h, (i) => alpha[i] >= 0.5);
      for (let i = 0; i < n; i++) {
        const cov = Math.max(0, Math.min(1, outSize + 1 - d[i]));
        overColor(out, i * 4, strokeRgb[0], strokeRgb[1], strokeRgb[2], cov * st.opacity);
      }
    }
    if (inSize > 0) {
      const d = distanceTransform(w, h, (i) => alpha[i] < 0.5);
      insideStroke = new Float32Array(n);
      for (let i = 0; i < n; i++) insideStroke[i] = Math.max(0, Math.min(1, inSize + 1 - d[i])) * alpha[i] * st.opacity;
    }
  }
  const co = fx.colorOverlay?.enabled ? fx.colorOverlay : null;
  const coRgb = co ? parseColor(co.color).map((v) => v / 255) : null;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    let r = content[p], g = content[p + 1], b = content[p + 2];
    const a = content[p + 3];
    if (co && coRgb && a > 0) {
      let br: number, bg: number, bb: number;
      if (co.blend === 'normal') { br = coRgb[0]; bg = coRgb[1]; bb = coRgb[2]; }
      else if (isNonSeparable(co.blend)) [br, bg, bb] = blendNonSeparable(co.blend, [r, g, b], [coRgb[0], coRgb[1], coRgb[2]]);
      else { br = blendChannel(co.blend, r, coRgb[0]); bg = blendChannel(co.blend, g, coRgb[1]); bb = blendChannel(co.blend, b, coRgb[2]); }
      r += (br - r) * co.opacity; g += (bg - g) * co.opacity; b += (bb - b) * co.opacity;
    }
    overColor(out, p, r, g, b, a);
    if (insideStroke) overColor(out, p, strokeRgb[0], strokeRgb[1], strokeRgb[2], insideStroke[i]);
  }
  // back to straight alpha
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = out[p + 3];
    if (a > 0) { out[p] /= a; out[p + 1] /= a; out[p + 2] /= a; }
  }
  return out;
}
