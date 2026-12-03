/**
 * 2D raster operations used by the painting tools: soft round dabs (with optional wrap-around
 * for seamless camo tiles), stroke interpolation, flood fill / magic wand, gradients, clone
 * stamping and selection shapes. All functions work on straight-alpha RGBA buffers.
 */
import type { PixelBuffer } from '@shared/document/composite';
import type { Rect } from '@shared/document/model';
import { rectUnion } from '@shared/document/model';

export interface Dab2D {
  x: number;
  y: number;
  radius: number;
  /** 0..1 fraction of the radius at full strength */
  hardness: number;
  /** 0..1 strength per dab */
  flow: number;
  color: [number, number, number];
  erase?: boolean;
  /** wrap at the buffer edges (seamless tiles) */
  wrap?: boolean;
  /** selection value 0..1 per pixel index */
  sel?: ((i: number) => number) | null;
  /** paint only where the layer already has alpha */
  lockAlpha?: boolean;
  /** cap the per-stroke alpha (stroke opacity), uses `strokeMax` buffer */
  strokeMax?: Float32Array | null;
  opacity?: number;
}

function blendPixel(D: Uint8ClampedArray, p: number, color: [number, number, number], a: number, erase: boolean, lockAlpha: boolean): void {
  if (erase) {
    D[p + 3] = D[p + 3] * (1 - a);
    return;
  }
  const da = D[p + 3] / 255;
  if (lockAlpha) {
    for (let k = 0; k < 3; k++) D[p + k] = D[p + k] + (color[k] - D[p + k]) * a;
    return;
  }
  const oa = a + da * (1 - a);
  if (oa <= 0) return;
  for (let k = 0; k < 3; k++) D[p + k] = (color[k] * a + D[p + k] * da * (1 - a)) / oa;
  D[p + 3] = oa * 255;
}

/** One round dab. Returns the touched rect (in buffer coords; may be several rects merged when wrapping). */
export function dab2D(buf: PixelBuffer, o: Dab2D): Rect | null {
  const W = buf.width, H = buf.height, D = buf.data;
  const r = Math.max(0.5, o.radius);
  const hard = Math.max(0, Math.min(0.999, o.hardness));
  const x0 = Math.floor(o.x - r), x1 = Math.ceil(o.x + r), y0 = Math.floor(o.y - r), y1 = Math.ceil(o.y + r);
  let rect: Rect | null = null;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  const opacity = o.opacity ?? 1;
  for (let y = y0; y <= y1; y++) {
    let ty = y;
    if (o.wrap) ty = ((y % H) + H) % H;
    else if (y < 0 || y >= H) continue;
    for (let x = x0; x <= x1; x++) {
      let tx = x;
      if (o.wrap) tx = ((x % W) + W) % W;
      else if (x < 0 || x >= W) continue;
      const d = Math.hypot(x + 0.5 - o.x, y + 0.5 - o.y) / r;
      if (d > 1) continue;
      const fall = d <= hard ? 1 : 1 - (d - hard) / (1 - hard);
      let a = fall * fall * (3 - 2 * fall) * o.flow;
      const i = ty * W + tx;
      if (o.sel) a *= o.sel(i);
      if (a <= 0) continue;
      if (o.strokeMax) {
        // build-up within a stroke is capped at the stroke opacity
        const prev = o.strokeMax[i];
        const next = Math.min(opacity, prev + a * (opacity - prev));
        if (next <= prev) continue;
        a = (next - prev) / Math.max(1e-6, 1 - prev);
        o.strokeMax[i] = next;
      } else a *= opacity;
      blendPixel(D, i * 4, o.color, Math.min(1, a), !!o.erase, !!o.lockAlpha);
      if (tx < minX) minX = tx;
      if (tx > maxX) maxX = tx;
      if (ty < minY) minY = ty;
      if (ty > maxY) maxY = ty;
    }
  }
  if (maxX >= 0) rect = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  return rect;
}

/** Calls fn for evenly spaced points from a to b (excluding a), carrying the leftover distance. */
export function strokeSegment(a: [number, number], b: [number, number], spacing: number, carry: number, fn: (x: number, y: number, t: number) => void): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const step = Math.max(0.5, spacing);
  let d = step - carry;
  while (d <= len) {
    const t = len > 0 ? d / len : 1;
    fn(a[0] + dx * t, a[1] + dy * t, t);
    d += step;
  }
  return len - (d - step);
}

/** Region of similar colour (magic wand / bucket). Returns a 0/255 mask. */
export function floodRegion(src: Uint8ClampedArray, W: number, H: number, x: number, y: number, tolerance: number, contiguous: boolean): Uint8Array {
  const out = new Uint8Array(W * H);
  if (x < 0 || y < 0 || x >= W || y >= H) return out;
  const s = (y * W + x) * 4;
  const r0 = src[s], g0 = src[s + 1], b0 = src[s + 2], a0 = src[s + 3];
  const tol = tolerance * tolerance * 4;
  const match = (i: number) => {
    const p = i * 4;
    const dr = src[p] - r0, dg = src[p + 1] - g0, db = src[p + 2] - b0, da = src[p + 3] - a0;
    return dr * dr + dg * dg + db * db + da * da <= tol;
  };
  if (!contiguous) {
    for (let i = 0; i < W * H; i++) if (match(i)) out[i] = 255;
    return out;
  }
  const stack = [y * W + x];
  out[y * W + x] = 255;
  while (stack.length) {
    const i = stack.pop()!;
    const px = i % W, py = (i / W) | 0;
    // scanline-ish 4-neighbour fill
    if (px > 0 && !out[i - 1] && match(i - 1)) { out[i - 1] = 255; stack.push(i - 1); }
    if (px < W - 1 && !out[i + 1] && match(i + 1)) { out[i + 1] = 255; stack.push(i + 1); }
    if (py > 0 && !out[i - W] && match(i - W)) { out[i - W] = 255; stack.push(i - W); }
    if (py < H - 1 && !out[i + W] && match(i + W)) { out[i + W] = 255; stack.push(i + W); }
  }
  return out;
}

/** Fill a mask region with a colour. */
export function fillMask(buf: PixelBuffer, mask: Uint8Array, color: [number, number, number], opacity: number, sel?: ((i: number) => number) | null): Rect | null {
  let r: Rect | null = null;
  const W = buf.width;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let a = (mask[i] / 255) * opacity;
    if (sel) a *= sel(i);
    if (a <= 0) continue;
    blendPixel(buf.data, i * 4, color, a, false, false);
    const x = i % W, y = (i / W) | 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX >= 0) r = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  return r;
}

/** Linear or radial two-colour gradient over the buffer (within the selection). */
export function gradientFill(buf: PixelBuffer, x0: number, y0: number, x1: number, y1: number, c0: [number, number, number, number], c1: [number, number, number, number], radial: boolean, opacity: number, sel?: ((i: number) => number) | null): Rect {
  const W = buf.width, H = buf.height, D = buf.data;
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  const len = Math.sqrt(len2);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let a = opacity;
      if (sel) a *= sel(i);
      if (a <= 0) continue;
      const px = x + 0.5 - x0, py = y + 0.5 - y0;
      const t = Math.max(0, Math.min(1, radial ? Math.hypot(px, py) / len : (px * dx + py * dy) / len2));
      const ca = (c0[3] + (c1[3] - c0[3]) * t) / 255;
      const col: [number, number, number] = [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
      blendPixel(D, i * 4, col, a * ca, false, false);
    }
  return { x: 0, y: 0, w: W, h: H };
}

/** Clone stamp: copies pixels from `src` (a snapshot) offset by (ox, oy) through a soft dab. */
export function cloneDab(buf: PixelBuffer, src: Uint8ClampedArray, ox: number, oy: number, o: Omit<Dab2D, 'color' | 'erase'>): Rect | null {
  const W = buf.width, H = buf.height, D = buf.data;
  const r = Math.max(0.5, o.radius);
  const hard = Math.max(0, Math.min(0.999, o.hardness));
  let rect: Rect | null = null;
  for (let y = Math.floor(o.y - r); y <= Math.ceil(o.y + r); y++) {
    const ty = o.wrap ? ((y % H) + H) % H : y;
    if (ty < 0 || ty >= H) continue;
    for (let x = Math.floor(o.x - r); x <= Math.ceil(o.x + r); x++) {
      const tx = o.wrap ? ((x % W) + W) % W : x;
      if (tx < 0 || tx >= W) continue;
      const d = Math.hypot(x + 0.5 - o.x, y + 0.5 - o.y) / r;
      if (d > 1) continue;
      let sx = x + ox, sy = y + oy;
      if (o.wrap) { sx = ((sx % W) + W) % W; sy = ((sy % H) + H) % H; }
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const fall = d <= hard ? 1 : 1 - (d - hard) / (1 - hard);
      let a = fall * fall * (3 - 2 * fall) * o.flow * (o.opacity ?? 1);
      const i = ty * W + tx;
      if (o.sel) a *= o.sel(i);
      if (a <= 0) continue;
      const s = (sy * W + sx) * 4, p = i * 4;
      const sa = src[s + 3] / 255;
      blendPixel(D, p, [src[s], src[s + 1], src[s + 2]], a * sa, false, false);
      rect = rectUnion(rect, { x: tx, y: ty, w: 1, h: 1 });
    }
  }
  return rect;
}

// ------------------------------------------------------------------ selections

export function rectMask(W: number, H: number, x0: number, y0: number, x1: number, y1: number, ellipse: boolean): Uint8Array {
  const m = new Uint8Array(W * H);
  const ax = Math.max(0, Math.floor(Math.min(x0, x1))), bx = Math.min(W, Math.ceil(Math.max(x0, x1)));
  const ay = Math.max(0, Math.floor(Math.min(y0, y1))), by = Math.min(H, Math.ceil(Math.max(y0, y1)));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
  for (let y = ay; y < by; y++)
    for (let x = ax; x < bx; x++) {
      if (ellipse) {
        const nx = (x + 0.5 - cx) / (rx || 1), ny = (y + 0.5 - cy) / (ry || 1);
        const d = Math.sqrt(nx * nx + ny * ny);
        if (d > 1) continue;
        // anti-aliased edge
        const edge = (1 - d) * Math.min(rx, ry);
        m[y * W + x] = edge >= 1 ? 255 : Math.round(255 * Math.max(0, edge));
      } else m[y * W + x] = 255;
    }
  return m;
}

/** Polygon (lasso) mask using even-odd scanline filling. */
export function polygonMask(W: number, H: number, pts: [number, number][]): Uint8Array {
  const m = new Uint8Array(W * H);
  if (pts.length < 3) return m;
  for (let y = 0; y < H; y++) {
    const py = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= py && by > py) || (by <= py && ay > py)) xs.push(ax + ((py - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const s = Math.max(0, Math.round(xs[k])), e = Math.min(W, Math.round(xs[k + 1]));
      for (let x = s; x < e; x++) m[y * W + x] = 255;
    }
  }
  return m;
}

export function combineMasks(prev: Uint8Array | null, next: Uint8Array, mode: 'replace' | 'add' | 'subtract' | 'intersect'): Uint8Array {
  if (!prev || mode === 'replace') return next;
  const out = new Uint8Array(next.length);
  for (let i = 0; i < next.length; i++) {
    if (mode === 'add') out[i] = Math.max(prev[i], next[i]);
    else if (mode === 'subtract') out[i] = Math.max(0, prev[i] - next[i]);
    else out[i] = Math.min(prev[i], next[i]);
  }
  return out;
}

export function maskBounds(m: Uint8Array, W: number, H: number): Rect | null {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (m[y * W + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Grow (positive) or shrink (negative) a selection by n pixels, or feather it. */
export function morphMask(m: Uint8Array, W: number, H: number, n: number): Uint8Array {
  let cur = m;
  const grow = n > 0;
  for (let pass = 0; pass < Math.abs(n); pass++) {
    const out = new Uint8Array(cur);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let v = cur[i];
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          const nv = nx < 0 || ny < 0 || nx >= W || ny >= H ? 0 : cur[ny * W + nx];
          v = grow ? Math.max(v, nv) : Math.min(v, nv);
        }
        out[i] = v;
      }
    cur = out;
  }
  return cur;
}

export function featherMask(m: Uint8Array, W: number, H: number, radius: number): Uint8Array {
  if (radius <= 0) return m;
  const r = Math.round(radius);
  const tmp = new Float32Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += m[y * W + Math.max(0, Math.min(W - 1, x))];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = acc / (2 * r + 1);
      acc += m[y * W + Math.min(W - 1, x + r + 1)] - m[y * W + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.max(0, Math.min(H - 1, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = Math.round(acc / (2 * r + 1));
      acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

/** Edge segments of a mask for drawing marching ants: list of [x0,y0,x1,y1] in pixel units. */
export function maskOutline(m: Uint8Array, W: number, H: number, limit = 200000): number[] {
  const segs: number[] = [];
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] >= 128;
  for (let y = 0; y <= H && segs.length < limit * 4; y++)
    for (let x = 0; x <= W; x++) {
      const c = on(x, y);
      if (c !== on(x, y - 1)) segs.push(x, y, x + 1, y);
      if (c !== on(x - 1, y)) segs.push(x, y, x, y + 1);
    }
  return segs;
}
