/**
 * W3C Compositing & Blending Level 1 blend functions (the same formulas Photoshop and
 * browsers use), operating on straight (non-premultiplied) colour in 0..1.
 */
import type { BlendMode } from './model';

export function blendChannel(mode: BlendMode, b: number, s: number): number {
  switch (mode) {
    case 'multiply': return b * s;
    case 'screen': return b + s - b * s;
    case 'overlay': return hardLight(s, b);
    case 'darken': return Math.min(b, s);
    case 'lighten': return Math.max(b, s);
    case 'color-dodge': return b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case 'color-burn': return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case 'hard-light': return hardLight(b, s);
    case 'soft-light': {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case 'difference': return Math.abs(b - s);
    case 'exclusion': return b + s - 2 * b * s;
    case 'add': return Math.min(1, b + s);
    case 'subtract': return Math.max(0, b - s);
    case 'linear-burn': return Math.max(0, b + s - 1);
    case 'divide': return s <= 0 ? 1 : Math.min(1, b / s);
    case 'vivid-light':
      return s <= 0.5 ? (s <= 0 ? 0 : b >= 1 ? 1 : 1 - Math.min(1, (1 - b) / (2 * s))) : s >= 1 ? 1 : Math.min(1, b / (2 * (1 - s)));
    case 'linear-light': return Math.max(0, Math.min(1, b + 2 * s - 1));
    case 'pin-light': return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
    case 'hard-mix': return b + s >= 1 ? 1 : 0;
    default: return s;
  }
}

function hardLight(b: number, s: number): number {
  return s <= 0.5 ? b * 2 * s : b + (2 * s - 1) - b * (2 * s - 1);
}

const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;

function clipColor(c: [number, number, number]): [number, number, number] {
  const l = lum(c[0], c[1], c[2]);
  const n = Math.min(c[0], c[1], c[2]);
  const x = Math.max(c[0], c[1], c[2]);
  if (n < 0) for (let i = 0; i < 3; i++) c[i] = l + ((c[i] - l) * l) / (l - n || 1e-9);
  if (x > 1) for (let i = 0; i < 3; i++) c[i] = l + ((c[i] - l) * (1 - l)) / (x - l || 1e-9);
  return c;
}

function setLum(c: [number, number, number], l: number): [number, number, number] {
  const d = l - lum(c[0], c[1], c[2]);
  return clipColor([c[0] + d, c[1] + d, c[2] + d]);
}

function sat(c: [number, number, number]): number {
  return Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
}

function setSat(c: [number, number, number], s: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]);
  const [mn, md, mx] = idx;
  if (c[mx] > c[mn]) {
    out[md] = ((c[md] - c[mn]) * s) / (c[mx] - c[mn]);
    out[mx] = s;
  }
  out[mn] = 0;
  return out;
}

export function isNonSeparable(mode: BlendMode): boolean {
  return mode === 'hue' || mode === 'saturation' || mode === 'color' || mode === 'luminosity' || mode === 'darker-color' || mode === 'lighter-color';
}

export function blendNonSeparable(mode: BlendMode, b: [number, number, number], s: [number, number, number]): [number, number, number] {
  switch (mode) {
    case 'hue': return setLum(setSat(s, sat(b)), lum(b[0], b[1], b[2]));
    case 'saturation': return setLum(setSat(b, sat(s)), lum(b[0], b[1], b[2]));
    case 'color': return setLum([s[0], s[1], s[2]], lum(b[0], b[1], b[2]));
    case 'luminosity': return setLum([b[0], b[1], b[2]], lum(s[0], s[1], s[2]));
    case 'darker-color': return lum(s[0], s[1], s[2]) < lum(b[0], b[1], b[2]) ? s : b;
    case 'lighter-color': return lum(s[0], s[1], s[2]) > lum(b[0], b[1], b[2]) ? s : b;
    default: return s;
  }
}
