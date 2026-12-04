/**
 * Small image tools for logos and stickers: background removal (by colour, flood-filled from the
 * image border so inner areas of the same colour stay), trimming empty borders and recolouring.
 * Pure functions over RGBA buffers so they run in tests and workers.
 */
import type { PixelBuffer } from '../document/composite';

/** True if any pixel is (partly) transparent. */
export function hasTransparency(b: PixelBuffer): boolean {
  for (let i = 3; i < b.data.length; i += 4) if (b.data[i] < 250) return true;
  return false;
}

/** Most common border colour (quantised), the likely background of a logo on a flat backdrop. */
export function borderColor(b: PixelBuffer): [number, number, number] {
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  const add = (x: number, y: number) => {
    const p = (y * b.width + x) * 4;
    if (b.data[p + 3] < 128) return;
    const r = b.data[p], g = b.data[p + 1], bl = b.data[p + 2];
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (bl >> 4);
    const e = counts.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += bl;
    counts.set(k, e);
  };
  for (let x = 0; x < b.width; x++) { add(x, 0); add(x, b.height - 1); }
  for (let y = 0; y < b.height; y++) { add(0, y); add(b.width - 1, y); }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const e of counts.values()) if (!best || e.n > best.n) best = e;
  return best ? [Math.round(best.r / best.n), Math.round(best.g / best.n), Math.round(best.b / best.n)] : [255, 255, 255];
}

export interface RemoveBackgroundOptions {
  /** colour distance (0–255) still counted as background */
  tolerance: number;
  /** soft edge width in colour distance units */
  softness: number;
  /** remove matching colour everywhere, not only areas connected to the border */
  global?: boolean;
  /** background colour; defaults to the most common border colour */
  color?: [number, number, number];
}

/**
 * Makes the background transparent. Returns a new buffer and how many pixels were cleared.
 * Edges get partial alpha, and colour fringes are decontaminated towards the foreground.
 */
export function removeBackground(src: PixelBuffer, o: RemoveBackgroundOptions): { buffer: PixelBuffer; removed: number; color: [number, number, number] } {
  const W = src.width, H = src.height, N = W * H;
  const bg = o.color ?? borderColor(src);
  const tol = Math.max(0, o.tolerance), soft = Math.max(1, o.softness);
  const dist = new Float32Array(N);
  const d = src.data;
  for (let i = 0; i < N; i++) {
    const p = i * 4;
    const dr = d[p] - bg[0], dg = d[p + 1] - bg[1], db = d[p + 2] - bg[2];
    dist[i] = d[p + 3] < 8 ? 0 : Math.sqrt((dr * dr * 2 + dg * dg * 4 + db * db * 3) / 9);
  }
  const limit = tol + soft;
  const reach = new Uint8Array(N);
  if (o.global) {
    for (let i = 0; i < N; i++) if (dist[i] <= limit) reach[i] = 1;
  } else {
    // flood fill from the border through pixels close to the background colour
    const stack: number[] = [];
    const push = (i: number) => {
      if (!reach[i] && dist[i] <= limit) { reach[i] = 1; stack.push(i); }
    };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % W, y = (i / W) | 0;
      if (x > 0) push(i - 1);
      if (x < W - 1) push(i + 1);
      if (y > 0) push(i - W);
      if (y < H - 1) push(i + W);
    }
  }
  const out = new Uint8ClampedArray(d);
  let removed = 0;
  for (let i = 0; i < N; i++) {
    if (!reach[i]) continue;
    const p = i * 4;
    const t = dist[i] <= tol ? 0 : Math.min(1, (dist[i] - tol) / soft);
    if (t <= 0) { out[p + 3] = 0; removed++; continue; }
    // un-premultiply the background out of the edge colour
    for (let c = 0; c < 3; c++) out[p + c] = Math.max(0, Math.min(255, (d[p + c] - bg[c] * (1 - t)) / t));
    out[p + 3] = Math.round(d[p + 3] * t);
  }
  return { buffer: { width: W, height: H, data: out }, removed, color: bg };
}

/** Bounding box of pixels with alpha above the threshold, or null if the image is empty. */
export function opaqueBounds(b: PixelBuffer, threshold = 8): { x: number; y: number; w: number; h: number } | null {
  let x0 = b.width, y0 = b.height, x1 = -1, y1 = -1;
  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      if (b.data[(y * b.width + x) * 4 + 3] > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Crops away fully transparent borders (keeps `pad` pixels). */
export function trimTransparent(b: PixelBuffer, pad = 2): PixelBuffer {
  const r = opaqueBounds(b);
  if (!r) return b;
  const x0 = Math.max(0, r.x - pad), y0 = Math.max(0, r.y - pad);
  const x1 = Math.min(b.width, r.x + r.w + pad), y1 = Math.min(b.height, r.y + r.h + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w === b.width && h === b.height) return b;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(b.data.subarray(((y0 + y) * b.width + x0) * 4, ((y0 + y) * b.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data: out };
}

/** Downscales (box filter) so neither side exceeds `max`. */
export function limitSize(b: PixelBuffer, max: number): PixelBuffer {
  const sc = Math.min(1, max / Math.max(b.width, b.height));
  if (sc >= 1) return b;
  const w = Math.max(1, Math.round(b.width * sc)), h = Math.max(1, Math.round(b.height * sc));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y / sc), sy1 = Math.max(sy0 + 1, Math.min(b.height, Math.floor((y + 1) / sc)));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x / sc), sx1 = Math.max(sx0 + 1, Math.min(b.width, Math.floor((x + 1) / sc)));
      let r = 0, g = 0, bl = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const p = (sy * b.width + sx) * 4, pa = b.data[p + 3];
          r += b.data[p] * pa; g += b.data[p + 1] * pa; bl += b.data[p + 2] * pa; a += pa; n++;
        }
      }
      const o = (y * w + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = bl / a; }
      out[o + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}

/** Turns every visible pixel into one colour (keeps alpha), e.g. a white sticker → design colour. */
export function solidColor(b: PixelBuffer, rgb: [number, number, number]): PixelBuffer {
  const out = new Uint8ClampedArray(b.data);
  for (let i = 0; i < out.length; i += 4) { out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; }
  return { width: b.width, height: b.height, data: out };
}

export interface SeamReport {
  /** mean colour step across the left/right wrap edge (0–255 scale) */
  horizontal: number;
  /** mean colour step across the top/bottom wrap edge */
  vertical: number;
  /** the strongest ordinary step between neighbouring columns / rows inside the tile */
  interior: number;
  /** how much stronger the wrap edges are than the strong steps inside the image */
  ratio: number;
  verdict: 'seamless' | 'faint' | 'visible';
}

const px = (d: Uint8ClampedArray, i: number, j: number) => (Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2])) / 3;

/** The strongest step inside the image, floored at 1 so flat images do not divide by zero. */
function strongStep(steps: number[]): number {
  return Math.max(1, ...steps);
}

/**
 * Measures how visible the seams of a repeating tile are. Every boundary between two neighbouring
 * columns gets its mean colour step; the boundary where the right edge meets the left edge is
 * compared with the strongest one inside the tile, and the same for rows. Patterns
 * with hard edges (digital camo) have strong boundaries inside too, so only a step that stands out
 * from everything inside the image counts as a seam.
 */
export function seamReport(b: PixelBuffer): SeamReport {
  const W = b.width, H = b.height, d = b.data;
  if (W < 3 || H < 3) return { horizontal: 0, vertical: 0, interior: 0, ratio: 1, verdict: 'seamless' };
  const cols = new Array<number>(W).fill(0); // cols[x]: step between x and x+1 (W-1 wraps to 0)
  const rows = new Array<number>(H).fill(0);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      cols[x] += px(d, i, (y * W + ((x + 1) % W)) * 4);
      rows[y] += px(d, i, (((y + 1) % H) * W + x) * 4);
    }
  for (let x = 0; x < W; x++) cols[x] /= H;
  for (let y = 0; y < H; y++) rows[y] /= W;
  const h = cols[W - 1], v = rows[H - 1];
  const refH = strongStep(cols.slice(0, W - 1)), refV = strongStep(rows.slice(0, H - 1));
  const ratio = Math.max(h / refH, v / refV);
  // a seamless tile's wrap edge is just another boundary, rarely the strongest one by much
  const verdict = ratio < 1.4 ? 'seamless' : ratio < 2.2 ? 'faint' : 'visible';
  return { horizontal: h, vertical: v, interior: (refH + refV) / 2, ratio, verdict };
}

/**
 * Makes a tile repeat without a hard seam: near the edges the image cross-fades into a copy of itself
 * shifted by half, whose edges come from the middle of the image and so continue across the wrap.
 * `amount` (0–1) widens the blend band (12 % of the tile at 1). RGBA in, RGBA out.
 */
export function makeSeamless(src: Uint8ClampedArray, W: number, H: number, amount = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  const band = Math.max(4, Math.round(Math.min(W, H) * 0.12 * Math.max(0.1, Math.min(1, amount))));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // distance to the nearest wrap edge, counted so both sides of the seam get the same weight
      const ex = Math.min(x + 0.5, W - 0.5 - x), ey = Math.min(y + 0.5, H - 0.5 - y);
      const w = Math.max(0, 1 - Math.min(ex, ey) / band);
      if (w <= 0) continue;
      const sx = (x + (W >> 1)) % W, sy = (y + (H >> 1)) % H;
      const o = (y * W + x) * 4, q = (sy * W + sx) * 4;
      const ww = w * w * (3 - 2 * w);
      for (let k = 0; k < 4; k++) out[o + k] = src[o + k] * (1 - ww) + src[q + k] * ww;
    }
  return out;
}
