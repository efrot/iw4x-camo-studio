/**
 * Colour adjustments as pure per-pixel functions (used by adjustment layers and by
 * destructive filter commands). All operate on straight RGB in 0..255.
 */
import type { Adjustment } from './model';
import { parseColor } from './model';

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** Monotone cubic interpolation through curve points (0..255 → 0..255) into a LUT. */
export function curveLut(points: [number, number][]): Uint8Array {
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  if (!pts.length || pts[0][0] > 0) pts.unshift([0, pts[0]?.[1] ?? 0]);
  if (pts[pts.length - 1][0] < 255) pts.push([255, pts[pts.length - 1][1]]);
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const d: number[] = [];
  const m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  const lut = new Uint8Array(256);
  let seg = 0;
  for (let x = 0; x < 256; x++) {
    while (seg < n - 2 && x > xs[seg + 1]) seg++;
    const h = xs[seg + 1] - xs[seg] || 1;
    const t = Math.max(0, Math.min(1, (x - xs[seg]) / h));
    const t2 = t * t, t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * ys[seg] + (t3 - 2 * t2 + t) * h * m[seg] + (-2 * t3 + 3 * t2) * ys[seg + 1] + (t3 - t2) * h * m[seg + 1];
    lut[x] = Math.max(0, Math.min(255, Math.round(y)));
  }
  return lut;
}

export function gradientLut(stops: { pos: number; color: string }[]): Uint8Array {
  const s = [...stops].sort((a, b) => a.pos - b.pos).map((x) => ({ pos: x.pos, c: parseColor(x.color) }));
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let a = s[0], b = s[s.length - 1];
    for (let k = 0; k < s.length - 1; k++) if (t >= s[k].pos && t <= s[k + 1].pos) { a = s[k]; b = s[k + 1]; break; }
    if (t <= s[0].pos) b = a = s[0];
    if (t >= s[s.length - 1].pos) a = b = s[s.length - 1];
    const f = b.pos > a.pos ? (t - a.pos) / (b.pos - a.pos) : 0;
    for (let c = 0; c < 4; c++) lut[i * 4 + c] = Math.round(a.c[c] + (b.c[c] - a.c[c]) * f);
  }
  return lut;
}

export type PixelFn = (r: number, g: number, b: number) => [number, number, number];

/** Compiles an adjustment into a fast per-pixel function. */
export function compileAdjustment(adj: Adjustment): PixelFn {
  switch (adj.kind) {
    case 'hueSaturation':
      return (r, g, b) => {
        const [h, s, l] = rgbToHsl(r, g, b);
        const nh = adj.colorize ? adj.hue : h + adj.hue;
        let ns = adj.colorize ? Math.max(0, Math.min(1, (adj.saturation + 100) / 200)) : s * (1 + adj.saturation / 100);
        ns = Math.max(0, Math.min(1, ns));
        let nl = l;
        if (adj.lightness > 0) nl = l + (1 - l) * (adj.lightness / 100);
        else nl = l * (1 + adj.lightness / 100);
        return hslToRgb(nh, ns, nl);
      };
    case 'brightnessContrast': {
      const c = Math.max(-100, Math.min(100, adj.contrast));
      const f = (259 * (c * 2.55 + 255)) / (255 * (259 - c * 2.55));
      const br = adj.brightness * 1.5;
      return (r, g, b) => [f * (r + br - 128) + 128, f * (g + br - 128) + 128, f * (b + br - 128) + 128];
    }
    case 'levels': {
      const lut = new Uint8Array(256);
      for (let i = 0; i < 256; i++) {
        let v = (i - adj.inBlack) / Math.max(1, adj.inWhite - adj.inBlack);
        v = Math.max(0, Math.min(1, v));
        v = Math.pow(v, 1 / Math.max(0.01, adj.gamma));
        lut[i] = Math.round(adj.outBlack + v * (adj.outWhite - adj.outBlack));
      }
      return (r, g, b) => [lut[r | 0], lut[g | 0], lut[b | 0]];
    }
    case 'curves': {
      const lut = curveLut(adj.points);
      return (r, g, b) => [lut[r | 0], lut[g | 0], lut[b | 0]];
    }
    case 'colorBalance':
      return (r, g, b) => {
        const l = (r + g + b) / 765;
        const ws = Math.max(0, 1 - l * 3), wh = Math.max(0, l * 3 - 2), wm = 1 - ws - wh;
        const add = (i: number) => (adj.shadows[i] * ws + adj.midtones[i] * wm + adj.highlights[i] * wh) * 1.28;
        return [r + add(0), g + add(1), b + add(2)];
      };
    case 'gradientMap': {
      const lut = gradientLut(adj.stops);
      return (r, g, b) => {
        const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b) | 0;
        return [lut[l * 4], lut[l * 4 + 1], lut[l * 4 + 2]];
      };
    }
    case 'invert':
      return (r, g, b) => [255 - r, 255 - g, 255 - b];
    case 'blackWhite':
      return (r, g, b) => {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        return [l, l, l];
      };
    case 'threshold':
      return (r, g, b) => {
        const v = 0.299 * r + 0.587 * g + 0.114 * b >= adj.level ? 255 : 0;
        return [v, v, v];
      };
    case 'posterize': {
      const n = Math.max(2, Math.min(255, adj.levels | 0));
      const q = (v: number) => Math.round(Math.round((v / 255) * (n - 1)) * (255 / (n - 1)));
      return (r, g, b) => [q(r), q(g), q(b)];
    }
    case 'selectiveColor': {
      const [fr, fg, fb] = parseColor(adj.from);
      const [tr, tg, tb] = parseColor(adj.to);
      const tol = Math.max(1, adj.tolerance);
      const soft = Math.max(0, adj.softness);
      const [fh, fs, fl] = rgbToHsl(fr, fg, fb);
      const [th, ts, tl] = rgbToHsl(tr, tg, tb);
      return (r, g, b) => {
        const dist = Math.sqrt((r - fr) ** 2 + (g - fg) ** 2 + (b - fb) ** 2) / 4.41;
        let w = dist <= tol ? 1 : dist <= tol + soft ? 1 - (dist - tol) / Math.max(1, soft) : 0;
        if (w <= 0) return [r, g, b];
        const [h, s, l] = rgbToHsl(r, g, b);
        // shift hue/sat/lightness by the difference between source and target colour (keeps shading)
        const nr = hslToRgb(h + (th - fh), Math.max(0, Math.min(1, s + (ts - fs))), Math.max(0, Math.min(1, l + (tl - fl))));
        w = Math.min(1, w);
        return [r + (nr[0] - r) * w, g + (nr[1] - g) * w, b + (nr[2] - b) * w];
      };
    }
    case 'vibrance':
      return (r, g, b) => {
        const mx = Math.max(r, g, b);
        const avg = (r + g + b) / 3;
        const amt = ((Math.abs(mx - avg) * 2) / 255) * (-adj.amount / 100) * 3;
        return [r + (mx - r) * amt, g + (mx - g) * amt, b + (mx - b) * amt];
      };
  }
}

export const DEFAULT_ADJUSTMENTS: Record<Adjustment['kind'], Adjustment> = {
  hueSaturation: { kind: 'hueSaturation', hue: 0, saturation: 0, lightness: 0, colorize: false },
  brightnessContrast: { kind: 'brightnessContrast', brightness: 0, contrast: 0 },
  levels: { kind: 'levels', inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 },
  curves: { kind: 'curves', points: [[0, 0], [128, 128], [255, 255]] },
  colorBalance: { kind: 'colorBalance', shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0] },
  gradientMap: { kind: 'gradientMap', stops: [{ pos: 0, color: '#101418' }, { pos: 1, color: '#ff8a1e' }] },
  invert: { kind: 'invert' },
  blackWhite: { kind: 'blackWhite' },
  threshold: { kind: 'threshold', level: 128 },
  posterize: { kind: 'posterize', levels: 4 },
  selectiveColor: { kind: 'selectiveColor', from: '#ff0000', to: '#0060ff', tolerance: 25, softness: 20 },
  vibrance: { kind: 'vibrance', amount: 30 },
};

export const ADJUSTMENT_LABELS: Record<Adjustment['kind'], string> = {
  hueSaturation: 'Hue / Saturation', brightnessContrast: 'Brightness / Contrast', levels: 'Levels', curves: 'Curves',
  colorBalance: 'Color Balance', gradientMap: 'Gradient Map', invert: 'Invert', blackWhite: 'Black & White',
  threshold: 'Threshold', posterize: 'Posterize', selectiveColor: 'Selective Color Replace', vibrance: 'Vibrance',
};
