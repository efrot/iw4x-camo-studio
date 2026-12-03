/**
 * Deterministic, optionally periodic noise primitives. Period 0 = not periodic.
 * Periodic noise tiles seamlessly over `period` lattice cells, which is what makes the
 * generated camo detail maps wrap without seams (IW4 tiles them with detailScale).
 */

export function hashInt(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function hash01(x: number, y: number, s: number): number {
  return hashInt(x, y, s) / 4294967296;
}

const GX = [1, -1, 1, -1, 1.4142, -1.4142, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, 1.4142, -1.4142];

const wrap = (i: number, p: number) => (p > 0 ? ((i % p) + p) % p : i);
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Gradient noise in about [-1, 1]. */
export function perlin(x: number, y: number, px: number, py: number, s: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const ix0 = wrap(x0, px), ix1 = wrap(x0 + 1, px), iy0 = wrap(y0, py), iy1 = wrap(y0 + 1, py);
  const g00 = hashInt(ix0, iy0, s) & 7, g10 = hashInt(ix1, iy0, s) & 7, g01 = hashInt(ix0, iy1, s) & 7, g11 = hashInt(ix1, iy1, s) & 7;
  const n00 = GX[g00] * fx + GY[g00] * fy;
  const n10 = GX[g10] * (fx - 1) + GY[g10] * fy;
  const n01 = GX[g01] * fx + GY[g01] * (fy - 1);
  const n11 = GX[g11] * (fx - 1) + GY[g11] * (fy - 1);
  const u = fade(fx), v = fade(fy);
  const a = n00 + (n10 - n00) * u, b = n01 + (n11 - n01) * u;
  return (a + (b - a) * v) * 1.1;
}

/** Fractal noise; periods double with frequency so it stays periodic. */
export function fbm(x: number, y: number, px: number, py: number, s: number, octaves = 4, gain = 0.5): number {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * perlin(x * freq, y * freq, px * freq, py * freq, s + o * 1013);
    norm += amp;
    amp *= gain;
    freq *= 2;
  }
  return sum / norm;
}

/** Turbulence (|noise| fbm) in about [0, 1]. */
export function turbulence(x: number, y: number, px: number, py: number, s: number, octaves = 4): number {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * Math.abs(perlin(x * freq, y * freq, px * freq, py * freq, s + o * 7919));
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export interface WorleyResult { f1: number; f2: number; id: number; cx: number; cy: number }
const wr: WorleyResult = { f1: 0, f2: 0, id: 0, cx: 0, cy: 0 };

/** Cellular noise: distance to nearest / second nearest feature point (one per cell). Reuses one result object. */
export function worley(x: number, y: number, px: number, py: number, s: number, jitter = 1): WorleyResult {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  let f1 = 1e9, f2 = 1e9, id = 0, cx = 0, cy = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cxI = x0 + i, cyI = y0 + j;
      const hx = wrap(cxI, px), hy = wrap(cyI, py);
      const h = hashInt(hx, hy, s);
      const fx = cxI + 0.5 + (((h & 0xffff) / 65536) - 0.5) * jitter;
      const fy = cyI + 0.5 + (((h >>> 16) / 65536) - 0.5) * jitter;
      const d = Math.hypot(x - fx, y - fy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hashInt(hx, hy, s + 77);
        cx = fx;
        cy = fy;
      } else if (d < f2) f2 = d;
    }
  }
  wr.f1 = f1; wr.f2 = f2; wr.id = id; wr.cx = cx; wr.cy = cy;
  return wr;
}

/** Soft threshold: 0 below t, 1 above, linear ramp of width `soft`. */
export function cover(v: number, t: number, soft: number): number {
  const k = (v - t) / Math.max(1e-4, soft) + 0.5;
  return k <= 0 ? 0 : k >= 1 ? 1 : k;
}

export const frac = (v: number) => v - Math.floor(v);

/** Seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
