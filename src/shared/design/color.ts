/**
 * Colour helpers for the design tools: conversions (hex, RGB, HSL, OKLab), colour harmonies,
 * curated palettes, readable contrast and dominant-colour extraction (k-means in OKLab).
 */
import { rng } from '../generate/noise';

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function isHexColor(s: unknown): s is string {
  return typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
}

/** h 0..360, s and l 0..1 */
export function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): RGB {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export const hsl = (h: number, s: number, l: number) => rgbToHex(hslToRgb(h, s, l));

const toLinear = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };

/** OKLab (perceptual): L 0..1, a/b about -0.4..0.4. */
export function rgbToOklab([r, g, b]: RGB): [number, number, number] {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Perceptual distance between two colours (0 = identical, ~1 = black vs white). */
export function colorDistance(a: string | RGB, b: string | RGB): number {
  const x = rgbToOklab(typeof a === 'string' ? hexToRgb(a) : a), y = rgbToOklab(typeof b === 'string' ? hexToRgb(b) : b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

export function luminance(c: string | RGB): number {
  const [r, g, b] = typeof c === 'string' ? hexToRgb(c) : c;
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG contrast ratio (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Black or white, whichever reads better on the colour. */
export function readableOn(c: string): string {
  return contrastRatio(c, '#000000') >= contrastRatio(c, '#ffffff') ? '#111111' : '#ffffff';
}

export function shade(c: string, dl: number, ds = 0): string {
  const [h, s, l] = rgbToHsl(hexToRgb(c));
  return hsl(h, s + ds, l + dl);
}

export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a), y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

// ---------------------------------------------------------------- harmonies

export type Harmony = 'complementary' | 'analogous' | 'triadic' | 'split' | 'monochrome' | 'tetradic';
export const HARMONY_LABELS: Record<Harmony, string> = {
  complementary: 'Complementary', analogous: 'Analogous', triadic: 'Triadic', split: 'Split complementary', monochrome: 'Monochromatic', tetradic: 'Four-colour square',
};

/** Builds an n-colour palette (darkest first, like the generators' base → accents) from one colour. */
export function harmony(base: string, kind: Harmony, n: number): string[] {
  const [h, s, l] = rgbToHsl(hexToRgb(base));
  const hues: number[] =
    kind === 'complementary' ? [h, h + 180] :
    kind === 'analogous' ? [h - 30, h, h + 30] :
    kind === 'triadic' ? [h, h + 120, h + 240] :
    kind === 'split' ? [h, h + 150, h + 210] :
    kind === 'tetradic' ? [h, h + 90, h + 180, h + 270] : [h];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const hue = hues[i % hues.length];
    const step = n > 1 ? i / (n - 1) : 0;
    // spread lightness from dark to light so pattern layers stay distinguishable
    const li = kind === 'monochrome' ? 0.12 + step * 0.72 : Math.max(0.1, Math.min(0.88, (l * 0.5 + 0.25) + (step - 0.5) * 0.55));
    out.push(hsl(hue, kind === 'monochrome' ? s * (0.6 + 0.4 * step) : Math.max(0.15, s), li));
  }
  return sortByLightness(out);
}

export function sortByLightness(p: string[]): string[] {
  return [...p].sort((a, b) => luminance(a) - luminance(b));
}

/** Resizes a palette to n colours (repeats/derives shades when it is shorter). */
export function fitPalette(p: string[], n: number): string[] {
  if (!p.length) return Array.from({ length: n }, (_, i) => hsl(0, 0, 0.15 + (0.7 * i) / Math.max(1, n - 1)));
  if (p.length >= n) {
    // keep the extremes, take evenly spaced colours in between
    if (n === 1) return [p[0]];
    return Array.from({ length: n }, (_, i) => p[Math.round((i * (p.length - 1)) / (n - 1))]);
  }
  const out = [...p];
  let i = 0;
  while (out.length < n) {
    const src = p[i % p.length];
    out.push(shade(src, luminance(src) > 0.4 ? -0.18 - 0.06 * Math.floor(i / p.length) : 0.18 + 0.06 * Math.floor(i / p.length)));
    i++;
  }
  return out;
}

// ---------------------------------------------------------------- curated palettes

export interface NamedPalette {
  id: string;
  name: string;
  group: 'Classic' | 'Modern' | 'Luxury' | 'Street' | 'Nature' | 'Theory';
  colors: string[];
}

/** Original colour combinations (colours themselves are not copyrightable). */
export const PALETTES: NamedPalette[] = [
  { id: 'red-tiger', name: 'Red tiger', group: 'Classic', colors: ['#1a0f0d', '#5e1410', '#b3261e', '#e0644a'] },
  { id: 'blue-tiger', name: 'Blue tiger', group: 'Classic', colors: ['#0b1020', '#14305e', '#2f6fd6', '#7fb2ff'] },
  { id: 'fall', name: 'Autumn', group: 'Classic', colors: ['#2b1d12', '#6b3d17', '#c2641a', '#e8a15a'] },
  { id: 'arctic', name: 'Arctic', group: 'Classic', colors: ['#5c6670', '#9aa5ae', '#d5dde3', '#f6f8fa'] },
  { id: 'woodland', name: 'Woodland', group: 'Classic', colors: ['#1d1f1a', '#3b4a26', '#5b6b3a', '#6e5434'] },
  { id: 'desert', name: 'Desert', group: 'Classic', colors: ['#7d6646', '#a68c62', '#c8b48a', '#e2d3b0'] },
  { id: 'urban', name: 'Urban', group: 'Classic', colors: ['#2b2f33', '#5c6368', '#9aa1a6', '#d9dde0'] },
  { id: 'gold', name: 'Gold', group: 'Classic', colors: ['#4a3410', '#8f6a1f', '#d4a937', '#f6e08b'] },
  { id: 'digital-green', name: 'Digital green', group: 'Classic', colors: ['#2c2f25', '#4a5636', '#6f7a5a', '#8a7a58'] },
  { id: 'night', name: 'Night ops', group: 'Classic', colors: ['#0c0d10', '#1b1e24', '#2c313a', '#454c57'] },
  { id: 'neon', name: 'Neon', group: 'Modern', colors: ['#0a0a12', '#00f5d4', '#f15bb5', '#fee440'] },
  { id: 'vaporwave', name: 'Vaporwave', group: 'Modern', colors: ['#2d1b4e', '#ff71ce', '#01cdfe', '#b967ff'] },
  { id: 'cyberpunk', name: 'Cyberpunk', group: 'Modern', colors: ['#0d0221', '#ff2a6d', '#05d9e8', '#f9f871'] },
  { id: 'galaxy', name: 'Galaxy', group: 'Modern', colors: ['#07061a', '#3b1f6e', '#d94f9b', '#ffffff'] },
  { id: 'dark-matter', name: 'Dark matter', group: 'Modern', colors: ['#050505', '#1a0b2e', '#6a0dad', '#c77dff'] },
  { id: 'toxic', name: 'Toxic', group: 'Modern', colors: ['#0b0f0a', '#1f3b0b', '#7cff01', '#e8ff8a'] },
  { id: 'ice-blue', name: 'Ice', group: 'Modern', colors: ['#0d1b2a', '#1b4965', '#62b6cb', '#cae9ff'] },
  { id: 'inferno', name: 'Inferno', group: 'Modern', colors: ['#120400', '#6a040f', '#e85d04', '#ffba08'] },
  { id: 'black-gold', name: 'Black & gold', group: 'Luxury', colors: ['#0b0b0b', '#1f1b14', '#b08d3c', '#f3d98b'] },
  { id: 'marble-white', name: 'White marble', group: 'Luxury', colors: ['#3e3a36', '#b9b4ab', '#e2ded7', '#f7f5f1'] },
  { id: 'obsidian', name: 'Obsidian', group: 'Luxury', colors: ['#050608', '#14161c', '#2a2f3a', '#6b7a99'] },
  { id: 'rose-gold', name: 'Rose gold', group: 'Luxury', colors: ['#3b2a2a', '#9e6b62', '#d8a39a', '#f4d8cd'] },
  { id: 'emerald', name: 'Emerald', group: 'Luxury', colors: ['#03150e', '#0b3d2e', '#1f7a5a', '#d4af37'] },
  { id: 'royal', name: 'Royal', group: 'Luxury', colors: ['#0e0b2b', '#2a1f6e', '#5b3fd1', '#d4af37'] },
  { id: 'porcelain', name: 'Porcelain', group: 'Luxury', colors: ['#1d3f72', '#4a77b4', '#dfe7f2', '#fbfcfe'] },
  { id: 'chrome', name: 'Chrome', group: 'Luxury', colors: ['#2b2e33', '#70767e', '#c3c8ce', '#f5f7f9'] },
  { id: 'graffiti', name: 'Graffiti', group: 'Street', colors: ['#141414', '#ff2e63', '#08d9d6', '#fcf300'] },
  { id: 'y2k', name: 'Y2K', group: 'Street', colors: ['#c0c0c8', '#8ec5ff', '#ff9ce6', '#f2f2f2'] },
  { id: 'racing', name: 'Racing', group: 'Street', colors: ['#101114', '#e10600', '#f2f2f2', '#ffd100'] },
  { id: 'retro', name: 'Retro', group: 'Street', colors: ['#264653', '#2a9d8f', '#e9c46a', '#e76f51'] },
  { id: 'comic', name: 'Comic', group: 'Street', colors: ['#1d1d1f', '#ff4d6d', '#ffd23f', '#fff6d6'] },
  { id: 'sakura', name: 'Sakura', group: 'Street', colors: ['#2b1b24', '#c9184a', '#ff8fab', '#ffe5ec'] },
  { id: 'irezumi', name: 'Irezumi ink', group: 'Street', colors: ['#111111', '#1d3557', '#c1121f', '#f6bd60'] },
  { id: 'monochrome', name: 'Monochrome', group: 'Street', colors: ['#0d0d0d', '#4d4d4d', '#a6a6a6', '#f2f2f2'] },
  { id: 'lava', name: 'Lava', group: 'Nature', colors: ['#1a0a05', '#3d1a0b', '#ff5a00', '#ffd27a'] },
  { id: 'ocean', name: 'Ocean', group: 'Nature', colors: ['#0b2545', '#13315c', '#2a6f97', '#e8f1f2'] },
  { id: 'forest', name: 'Forest', group: 'Nature', colors: ['#1f2d1c', '#3f6b35', '#6c9a4b', '#c7d9a3'] },
  { id: 'earth', name: 'Earth tones', group: 'Nature', colors: ['#3d2b1f', '#7f5539', '#b08968', '#e6ccb2'] },
  { id: 'storm', name: 'Storm', group: 'Nature', colors: ['#0a0614', '#2b2d42', '#8d99ae', '#edf2f4'] },
  { id: 'sunset', name: 'Sunset', group: 'Nature', colors: ['#2d0a31', '#8f2d56', '#f46036', '#ffd166'] },
  { id: 'pastel', name: 'Pastel', group: 'Theory', colors: ['#cdb4db', '#ffc8dd', '#bde0fe', '#a2d2ff'] },
  { id: 'high-contrast', name: 'High contrast', group: 'Theory', colors: ['#000000', '#ffffff', '#ff3b30', '#ffcc00'] },
];

// ---------------------------------------------------------------- dominant colours

export interface ColorCluster {
  color: string;
  /** share of the sampled (opaque) pixels, 0..1 */
  share: number;
}

/**
 * Dominant colours of an RGBA image: k-means in OKLab on a deterministic subsample of opaque
 * pixels, k chosen up to maxColors and merged when two clusters are perceptually the same.
 */
export function dominantColors(data: Uint8ClampedArray | Uint8Array, maxColors = 6, opts: { samples?: number; mergeBelow?: number } = {}): ColorCluster[] {
  const total = data.length >> 2;
  const want = Math.min(opts.samples ?? 6000, total);
  const step = Math.max(1, Math.floor(total / Math.max(1, want)));
  const pts: number[][] = [];
  const rgbs: RGB[] = [];
  for (let i = 0; i < total; i += step) {
    if (data[i * 4 + 3] < 128) continue;
    const c: RGB = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    rgbs.push(c);
    pts.push(rgbToOklab(c));
  }
  if (!pts.length) return [];
  const k = Math.min(maxColors, pts.length);
  // k-means++ seeding with a fixed seed (reproducible)
  const rand = rng(1234567);
  const centers: number[][] = [pts[Math.floor(rand() * pts.length)].slice()];
  const d2 = new Float64Array(pts.length);
  while (centers.length < k) {
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      let best = Infinity;
      for (const c of centers) best = Math.min(best, (pts[i][0] - c[0]) ** 2 + (pts[i][1] - c[1]) ** 2 + (pts[i][2] - c[2]) ** 2);
      d2[i] = best;
      sum += best;
    }
    if (sum <= 1e-12) break;
    let r = rand() * sum, idx = 0;
    while (idx < pts.length - 1 && (r -= d2[idx]) > 0) idx++;
    centers.push(pts[idx].slice());
  }
  const assign = new Int32Array(pts.length);
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < pts.length; i++) {
      let best = Infinity, bi = 0;
      centers.forEach((c, j) => {
        const d = (pts[i][0] - c[0]) ** 2 + (pts[i][1] - c[1]) ** 2 + (pts[i][2] - c[2]) ** 2;
        if (d < best) { best = d; bi = j; }
      });
      assign[i] = bi;
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) {
      const s = sums[assign[i]];
      s[0] += pts[i][0]; s[1] += pts[i][1]; s[2] += pts[i][2]; s[3]++;
    }
    sums.forEach((s, j) => { if (s[3]) centers[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  // representative colour = average RGB of members (avoids OKLab → RGB round trip)
  const acc = centers.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < pts.length; i++) {
    const a = acc[assign[i]];
    a[0] += rgbs[i][0]; a[1] += rgbs[i][1]; a[2] += rgbs[i][2]; a[3]++;
  }
  let clusters = acc.filter((a) => a[3] > 0).map((a) => ({ color: rgbToHex([a[0] / a[3], a[1] / a[3], a[2] / a[3]]), n: a[3] }));
  // merge near-identical clusters
  const merge = opts.mergeBelow ?? 0.04;
  clusters.sort((a, b) => b.n - a.n);
  const out: { color: string; n: number }[] = [];
  for (const c of clusters) {
    const near = out.find((o) => colorDistance(o.color, c.color) < merge);
    if (near) near.n += c.n;
    else out.push({ ...c });
  }
  clusters = out;
  const n = clusters.reduce((s, c) => s + c.n, 0);
  return clusters.map((c) => ({ color: c.color, share: c.n / n })).sort((a, b) => b.share - a.share);
}

/** Simple measures of an image's look, used to suggest matching designs. */
export function imageCharacter(data: Uint8ClampedArray | Uint8Array, width: number, height: number): { contrast: number; complexity: number; saturation: number } {
  let sum = 0, sum2 = 0, n = 0, edges = 0, sat = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20000)));
  for (let y = 0; y < height - step; y += step)
    for (let x = 0; x < width - step; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const l = luminance([data[i], data[i + 1], data[i + 2]]);
      const j = (y * width + x + step) * 4, k = ((y + step) * width + x) * 4;
      const lx = luminance([data[j], data[j + 1], data[j + 2]]), ly = luminance([data[k], data[k + 1], data[k + 2]]);
      edges += Math.abs(l - lx) + Math.abs(l - ly) > 0.12 ? 1 : 0;
      sum += l; sum2 += l * l; n++;
      sat += rgbToHsl([data[i], data[i + 1], data[i + 2]])[1];
    }
  if (!n) return { contrast: 0, complexity: 0, saturation: 0 };
  const mean = sum / n;
  return { contrast: Math.min(1, Math.sqrt(Math.max(0, sum2 / n - mean * mean)) * 3), complexity: Math.min(1, (edges / n) * 4), saturation: sat / n };
}
