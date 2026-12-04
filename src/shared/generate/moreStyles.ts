/**
 * Additional procedural styles (2.0): stripes, Japanese-inspired waves, halftone, cracks, lightning,
 * clouds, watercolour, splatter, brushed metal, forged carbon, holographic bands, low-poly facets,
 * ocean waves, ice crystals, leaves, drips, grunge, sticker bombing, stars, fades, plaid, terrazzo,
 * art-deco fans and more. Same contract as styles.ts: pure, deterministic, periodic when px/py > 0.
 */
import type { ParamDef, StyleDef } from './styles';
import { cover, fbm, frac, hash01, hashInt, perlin, turbulence, worley } from './noise';

const P = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, min, max, step, def });
const TAU = Math.PI * 2;
const wrapI = (i: number, p: number) => (p > 0 ? ((i % p) + p) % p : i);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Projection along one of four tile-safe directions: 0 horizontal bands, 1 / diagonal, 2 vertical, 3 \ diagonal. */
const project = (x: number, y: number, dir: number) => (dir === 0 ? y : dir === 1 ? x + y : dir === 2 ? x : x - y);

export const MORE_STYLES: StyleDef[] = [
  {
    id: 'stripes', label: 'Stripes', category: 'Geometric', description: 'Racing, diagonal or vertical stripes with optional pinstripes.',
    palette: ['#15171a', '#ff7a1a', '#f2f2f2'], layerNames: ['Base', 'Stripes', 'Pinstripes'],
    params: [P('count', 'Stripes per unit', 1, 16, 3, 1), P('direction', 'Direction', 0, 3, 1, 1), P('width', 'Stripe width', 0.05, 0.95, 0.4), P('pin', 'Pinstripes', 0, 1, 0.5)],
    field(x, y, _px, _py, _s, p, out) {
      const d = Math.abs(frac(project(x, y, Math.round(p.direction)) * Math.round(p.count)) - 0.5);
      const half = p.width * 0.5;
      out[1] = cover(half - d, 0, 0.01);
      out[2] = p.pin > 0 ? cover(0.012 + p.pin * 0.02 - Math.abs(d - half - 0.05), 0, 0.006) : 0;
    },
  },
  {
    id: 'chevron', label: 'Chevron zigzag', category: 'Geometric', description: 'Bold zigzag bands.',
    palette: ['#101114', '#e8e8e8', '#ff3b30'], layerNames: ['Base', 'Zigzags', 'Accent zigzags'],
    params: [P('zigs', 'Zigzags per unit', 1, 12, 4, 1), P('bands', 'Bands per unit', 1, 12, 4, 1), P('height', 'Zigzag height', 0, 1, 0.5), P('width', 'Band width', 0.1, 0.9, 0.45)],
    field(x, y, _px, _py, _s, p, out) {
      const z = Math.abs(frac(x * Math.round(p.zigs)) - 0.5) * 2;
      const v = y * Math.round(p.bands) + z * p.height * 1.5;
      const band = Math.floor(v), d = Math.abs(frac(v) - 0.5);
      const on = cover(p.width * 0.5 - d, 0, 0.015);
      const accent = ((band % 3) + 3) % 3 === 2;
      out[1] = accent ? 0 : on;
      out[2] = accent ? on : 0;
    },
  },
  {
    id: 'checker', label: 'Checker / argyle', category: 'Geometric', description: 'Checkerboard or diamond argyle with crossing lines.',
    palette: ['#1b1d21', '#c9a45c', '#f4efe6'], layerNames: ['Base', 'Squares', 'Lines'],
    params: [P('cells', 'Cells per unit', 2, 24, 6, 1), P('diamond', 'Diamond (argyle)', 0, 1, 1, 1), P('lines', 'Lines', 0, 1, 0.4)],
    field(x, y, _px, _py, _s, p, out) {
      const n = Math.round(p.cells);
      const u = p.diamond >= 0.5 ? x + y : x, v = p.diamond >= 0.5 ? x - y : y;
      const cu = Math.floor(u * n), cv = Math.floor(v * n);
      out[1] = ((cu + cv) & 1) === 0 ? 1 : 0;
      if (p.lines > 0) {
        const fu = frac(u * n), fv = frac(v * n);
        out[2] = cover(p.lines * 0.04 - Math.min(fu, 1 - fu, fv, 1 - fv), 0, 0.006);
      }
    },
  },
  {
    id: 'seigaiha', label: 'Wave scales (seigaiha-inspired)', category: 'Geometric', description: 'Overlapping concentric half-circles, a traditional Japanese-inspired wave motif.',
    palette: ['#14213d', '#e5e5e5', '#fca311'], layerNames: ['Base', 'Rings', 'Ring outlines'],
    params: [P('scales', 'Scales per unit', 2, 16, 6, 1), P('rings', 'Rings per scale', 2, 6, 4, 1), P('outline', 'Outlines', 0, 1, 0.5)],
    field(x, y, _px, _py, _s, p, out) {
      const n = Math.round(p.scales);
      const X = x * n, Y = y * n;
      const top = Math.floor(Y * 2) + 2;
      for (let j = top; j >= top - 4; j--) {
        const cy = j * 0.5;
        const off = (j & 1) * 0.5;
        const cx = Math.round(X - off) + off;
        const d = Math.hypot(X - cx, Y - cy);
        if (d < 0.5) {
          const r = d / 0.5 * Math.round(p.rings);
          const ring = Math.floor(r);
          out[1] = ring & 1 ? 1 : 0;
          out[2] = p.outline > 0 ? cover(p.outline * 0.12 - Math.abs(frac(r) - 0.5) + 0.38, 0, 0.03) * (d > 0.06 ? 1 : 0) : 0;
          return;
        }
      }
    },
  },
  {
    id: 'halftone', label: 'Comic halftone', category: 'Abstract', description: 'Pop-art halftone dots over bold colour areas.',
    palette: ['#fff6d6', '#ff4d6d', '#1d1d1f'], layerNames: ['Paper', 'Colour areas', 'Dots'],
    params: [P('dots', 'Dots per unit', 6, 48, 18, 1), P('amount', 'Dot size', 0, 1, 0.55), P('areas', 'Colour areas', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      out[1] = cover(fbm(x, y, px, py, s + 3, 3), 0.25 - p.areas * 0.5, 0.02);
      const n = Math.round(p.dots);
      const u = (x + y) * n, v = (x - y) * n;
      const du = frac(u) - 0.5, dv = frac(v) - 0.5;
      const d = Math.hypot(du, dv) * 1.414;
      const tone = clamp01((fbm(x * 2, y * 2, px * 2, py * 2, s + 9, 3) + 0.7) / 1.4);
      out[2] = cover(tone * p.amount * 0.75 - d, 0, 0.04);
    },
  },
  {
    id: 'cracks', label: 'Cracked earth / lava', category: 'Organic', description: 'Plates separated by cracks that can glow like lava.',
    palette: ['#2a1a12', '#3d271b', '#ff5a00', '#ffd27a'], layerNames: ['Ground', 'Plate tones', 'Glow', 'Crack cores'],
    params: [P('plates', 'Plates per unit', 2, 16, 5, 1), P('width', 'Crack width', 0, 1, 0.35), P('glow', 'Glow', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.plates);
      const wx = x + fbm(x * 3, y * 3, px * 3, py * 3, s + 1, 2) * 0.08, wy = y + fbm(x * 3, y * 3, px * 3, py * 3, s + 2, 2) * 0.08;
      const w = worley(wx * n, wy * n, px * n, py * n, s + 5, 0.9);
      const e = w.f2 - w.f1;
      out[1] = (w.id % 997) / 997 > 0.5 ? cover(0.6 - e, 0, 0.6) : 0;
      out[2] = p.glow * cover(-e, -(0.08 + p.width * 0.2), 0.12);
      out[3] = cover(-e, -(0.015 + p.width * 0.05), 0.015);
    },
  },
  {
    id: 'lightning', label: 'Lightning', category: 'Abstract', description: 'Branching electric bolts with glow.',
    palette: ['#0a0614', '#5b2a9e', '#9fd8ff', '#ffffff'], layerNames: ['Dark', 'Glow', 'Bolts', 'Cores'],
    params: [P('bolts', 'Bolt density', 1, 8, 3, 1), P('glow', 'Glow', 0, 1, 0.6), P('branches', 'Branches', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const k = Math.round(p.bolts);
      const a = Math.abs(fbm(x * k, y * k, px * k, py * k, s + 1, 5, 0.55));
      const b = Math.abs(fbm(x * k * 2, y * k * 2, px * k * 2, py * k * 2, s + 7, 4, 0.55));
      const line = Math.min(a, b + (1 - p.branches) * 0.2);
      out[1] = p.glow * clamp01(1 - line * 6);
      out[2] = cover(0.035 - line, 0, 0.012);
      out[3] = cover(0.012 - line, 0, 0.006);
    },
  },
  {
    id: 'clouds', label: 'Clouds', category: 'Organic', description: 'Soft layered clouds.',
    palette: ['#2b4c7e', '#567ebb', '#cfe0f5', '#ffffff'], layerNames: ['Sky', 'Haze', 'Clouds', 'Highlights'],
    params: [P('cover', 'Cloud cover', 0, 1, 0.5), P('soft', 'Softness', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const f = fbm(x, y, px, py, s + 1, 6, 0.55);
      out[1] = cover(f, -0.3 - p.cover * 0.2, 0.3 + p.soft * 0.3);
      out[2] = cover(f, 0.15 - p.cover * 0.4, 0.08 + p.soft * 0.25);
      out[3] = cover(f + fbm(x * 2, y * 2, px * 2, py * 2, s + 4, 3) * 0.3, 0.4 - p.cover * 0.3, 0.1 + p.soft * 0.2);
    },
  },
  {
    id: 'watercolor', label: 'Watercolour', category: 'Abstract', description: 'Soft pigment blooms with darker dried edges.',
    palette: ['#f6f1e7', '#7fb3d5', '#e59aa5', '#f3c969'], layerNames: ['Paper', 'Wash A', 'Wash B', 'Wash C'],
    params: [P('amount', 'Pigment', 0, 1, 0.5), P('edges', 'Dried edges', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      for (let k = 1; k < 4; k++) {
        const wx = x + fbm(x * 2, y * 2, px * 2, py * 2, s + k * 13, 3) * 0.15;
        const f = fbm(wx, y, px, py, s + k * 101, 5, 0.6);
        const t = 0.15 - p.amount * 0.35 + (k - 1) * 0.05;
        const body = cover(f, t, 0.12) * 0.55;
        const edge = Math.exp(-(((f - t) / 0.03) ** 2)) * p.edges * 0.45;
        out[k] = clamp01(body + (f > t - 0.02 ? edge : 0));
      }
    },
  },
  {
    id: 'splatter', label: 'Ink splatter', category: 'Abstract', description: 'Paint splashes with flung droplets.',
    palette: ['#f2f2f2', '#111111', '#ff2d55'], layerNames: ['Base', 'Splashes', 'Accent splashes'],
    params: [P('splats', 'Splashes per unit', 1, 8, 3, 1), P('size', 'Size', 0, 1, 0.5), P('drops', 'Droplets', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.splats);
      const w = worley(x * n, y * n, px * n, py * n, s + 3, 0.8);
      const h = (w.id % 1000) / 1000;
      const edge = fbm(x * n * 4, y * n * 4, px * n * 4, py * n * 4, s + 5, 3) * 0.12;
      const blob = h < 0.55 ? cover(0.12 + p.size * 0.25 * (0.5 + h) + edge - w.f1, 0, 0.01) : 0;
      const w2 = worley(x * n * 6, y * n * 6, px * n * 6, py * n * 6, s + 9, 1);
      const drop = hash01(w2.id, 3, s) < p.drops * 0.35 ? cover(0.12 - w2.f1, 0, 0.02) : 0;
      const accent = h < 0.18;
      out[1] = accent ? 0 : Math.max(blob, drop * (h < 0.7 ? 1 : 0));
      out[2] = accent ? blob : 0;
    },
  },
  {
    id: 'brushed', label: 'Brushed metal', category: 'Material', description: 'Fine directional brushing on bare metal.',
    palette: ['#8d939a', '#c9ced3', '#5c6167'], layerNames: ['Metal', 'Bright streaks', 'Dark streaks'],
    params: [P('streaks', 'Streak density', 10, 120, 60, 1), P('contrast', 'Contrast', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const k = Math.round(p.streaks);
      const n = perlin(x * 2, y * k, px * 2, py * k, s + 1) * 0.6 + perlin(x * 4, y * k * 2, px * 4, py * k * 2, s + 2) * 0.4;
      out[1] = clamp01(n * (0.8 + p.contrast * 1.5));
      out[2] = clamp01(-n * (0.8 + p.contrast * 1.5));
    },
  },
  {
    id: 'forged', label: 'Forged carbon', category: 'Material', description: 'Chopped carbon flakes pressed in random directions.',
    palette: ['#0b0c0e', '#3b3f45', '#1d2024'], layerNames: ['Resin', 'Bright flakes', 'Mid flakes'],
    params: [P('flakes', 'Flakes per unit', 3, 24, 9, 1), P('shine', 'Shine', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.flakes);
      const wx = x + fbm(x * 4, y * 4, px * 4, py * 4, s + 1, 2) * 0.06, wy = y + fbm(x * 4, y * 4, px * 4, py * 4, s + 2, 2) * 0.06;
      const w = worley(wx * n, wy * n, px * n, py * n, s + 3, 1);
      const h = (w.id % 1009) / 1009;
      const inFlake = cover(w.f2 - w.f1, 0.04, 0.03);
      out[1] = h > 0.62 ? inFlake * (0.5 + 0.5 * p.shine) : 0;
      out[2] = h > 0.3 && h <= 0.62 ? inFlake : 0;
    },
  },
  {
    id: 'iridescent', label: 'Holographic bands', category: 'Abstract', description: 'Shifting rainbow bands like a holographic foil.',
    palette: ['#c8ccd4', '#36e2ff', '#ff4fd8', '#ffe94a'], layerNames: ['Silver', 'Cyan', 'Magenta', 'Yellow'],
    params: [P('bands', 'Bands per unit', 1, 8, 3, 1), P('warp', 'Swirl', 0, 1, 0.6), P('soft', 'Softness', 0, 1, 0.7)],
    field(x, y, px, py, s, p, out) {
      const ph = (x + y) * Math.round(p.bands) * TAU + fbm(x * 2, y * 2, px * 2, py * 2, s + 1, 4) * p.warp * 8;
      const soft = 0.1 + p.soft * 0.6;
      out[1] = cover(Math.sin(ph), 0.2, soft);
      out[2] = cover(Math.sin(ph + 2.094), 0.2, soft);
      out[3] = cover(Math.sin(ph + 4.189), 0.35, soft);
    },
  },
  {
    id: 'lowpoly', label: 'Low-poly facets', category: 'Geometric', description: 'Triangular facets in three tones.',
    palette: ['#1e2a3a', '#2f4a6d', '#4f7cac', '#9ec5e8'], layerNames: ['Dark', 'Tone A', 'Tone B', 'Light'],
    params: [P('cells', 'Facets per unit', 2, 20, 6, 1), P('gradient', 'Light direction', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.cells);
      const gx = x * n, gy = y * n;
      const cx = Math.floor(gx), cy = Math.floor(gy);
      const fx = gx - cx, fy = gy - cy;
      const flip = hashInt(wrapI(cx, px * n), wrapI(cy, py * n), s) & 1;
      const upper = flip ? fx > fy : fx + fy < 1;
      const h = hash01(wrapI(cx, px * n) * 2 + (upper ? 1 : 0), wrapI(cy, py * n), s + 7);
      const light = clamp01(h * 0.7 + p.gradient * 0.3 * (0.5 + 0.5 * Math.sin((cy / Math.max(1, py * n || n)) * TAU)));
      out[1] = light > 0.25 && light <= 0.5 ? 1 : 0;
      out[2] = light > 0.5 && light <= 0.75 ? 1 : 0;
      out[3] = light > 0.75 ? 1 : 0;
    },
  },
  {
    id: 'waves', label: 'Ocean waves', category: 'Organic', description: 'Rolling waves with foam crests.',
    palette: ['#0b2545', '#13315c', '#2a6f97', '#e8f1f2'], layerNames: ['Deep', 'Water', 'Shallows', 'Foam'],
    params: [P('waves', 'Waves per unit', 1, 12, 4, 1), P('height', 'Wave height', 0, 1, 0.5), P('foam', 'Foam', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const k = Math.round(p.waves);
      const v = y * k + Math.sin(x * TAU * Math.max(1, Math.round(k / 2))) * p.height * 0.6 + fbm(x * 2, y * 2, px * 2, py * 2, s + 1, 3) * 0.5;
      // mirrored (triangle) bands stay continuous where the wave function wraps
      const f = 1 - Math.abs(frac(v) - 0.5) * 2;
      out[1] = cover(f, 0.25, 0.08);
      out[2] = cover(f, 0.6, 0.12);
      out[3] = p.foam * cover(f, 0.9 - p.foam * 0.08, 0.02) * cover(fbm(x * 8, y * 8, px * 8, py * 8, s + 3, 2), -0.2, 0.2);
    },
  },
  {
    id: 'crystals', label: 'Ice crystals', category: 'Organic', description: 'Faceted ice with bright edges and sparkles.',
    palette: ['#cfe8f7', '#9cc9e8', '#ffffff', '#5fa8d3'], layerNames: ['Ice', 'Facet shade', 'Edges', 'Deep facets'],
    params: [P('cells', 'Crystals per unit', 2, 16, 6, 1), P('edges', 'Edge brightness', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.cells);
      const w = worley(x * n, y * n, px * n, py * n, s + 2, 1);
      const h = (w.id % 991) / 991;
      const ang = Math.atan2(y * n - w.cy, x * n - w.cx);
      const facet = Math.floor(((ang + Math.PI) / TAU) * 6 + h * 6) % 2;
      out[1] = facet ? 0.8 : 0;
      out[3] = h < 0.25 ? 0.7 : 0;
      out[2] = cover(p.edges * 0.08 - (w.f2 - w.f1), 0, 0.02);
    },
  },
  {
    id: 'leaves', label: 'Leaves', category: 'Organic', description: 'Scattered leaves with midribs.',
    palette: ['#1f2d1c', '#3f6b35', '#6c9a4b', '#c7d9a3'], layerNames: ['Ground', 'Dark leaves', 'Light leaves', 'Veins'],
    params: [P('leaves', 'Leaves per unit', 2, 14, 5, 1), P('size', 'Leaf size', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.leaves);
      for (let layer = 0; layer < 2; layer++) {
        const w = worley(x * n + layer * 0.37, y * n + layer * 0.61, px * n, py * n, s + 11 + layer * 5, 0.8);
        const a = ((w.id % 360) / 360) * Math.PI;
        const dx = x * n + layer * 0.37 - w.cx, dy = y * n + layer * 0.61 - w.cy;
        const u = (dx * Math.cos(a) + dy * Math.sin(a)) / (0.3 + p.size * 0.35);
        const v = (-dx * Math.sin(a) + dy * Math.cos(a)) / (0.3 + p.size * 0.35);
        const width = 0.38 * (1 - u * u);
        if (Math.abs(u) < 1 && Math.abs(v) < width) {
          const k = (w.id >>> 3) & 1 ? 2 : 1;
          out[k] = 1;
          out[k === 1 ? 2 : 1] = 0;
          out[3] = Math.abs(v) < 0.02 ? 1 : 0;
        }
      }
    },
  },
  {
    id: 'drips', label: 'Paint drips', category: 'Abstract', description: 'Graffiti-style paint running down from a sprayed band.',
    palette: ['#141414', '#ff2e63', '#08d9d6'], layerNames: ['Wall', 'Paint', 'Second colour'],
    params: [P('drips', 'Drips per unit', 4, 40, 16, 1), P('length', 'Drip length', 0, 1, 0.6), P('band', 'Spray band', 0, 1, 0.3)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.drips);
      const col = Math.floor(x * n), fx = frac(x * n) - 0.5;
      const h = hash01(wrapI(col, px * n), 1, s), h2 = hash01(wrapI(col, px * n), 2, s);
      const width = 0.12 + h2 * 0.25;
      const fy = frac(y);
      const band = p.band * 0.35 + fbm(x * 4, 0, px * 4, 0, s + 3, 2) * 0.05;
      const len = band + p.length * 0.6 * h;
      const inDrip = Math.abs(fx) < width && fy < len;
      const tip = Math.hypot(fx / width, (fy - len) / (width / n * 4)) < 1;
      const paint = fy < band || inDrip || tip ? 1 : 0;
      const second = hash01(wrapI(col, px * n), 5, s) < 0.25;
      out[1] = second && fy >= band ? 0 : paint;
      out[2] = second && fy >= band ? paint : 0;
    },
  },
  {
    id: 'grunge', label: 'Grunge', category: 'Abstract', description: 'Dirty speckles, stains and scratches.',
    palette: ['#3a3630', '#1c1a17', '#6d665a', '#a79f8f'], layerNames: ['Base', 'Stains', 'Speckles', 'Scratches'],
    params: [P('dirt', 'Dirt', 0, 1, 0.5), P('scratches', 'Scratches', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      out[1] = cover(turbulence(x * 2, y * 2, px * 2, py * 2, s + 1, 5), 0.55 - p.dirt * 0.3, 0.12) * 0.85;
      out[2] = hash01(wrapI(Math.floor(x * 256), px * 256), wrapI(Math.floor(y * 256), py * 256), s + 3) < p.dirt * 0.08 ? 1 : 0;
      const sc = Math.abs(perlin(x * 3, y * 40, px * 3, py * 40, s + 5));
      out[3] = p.scratches * cover(0.03 - sc, 0, 0.01) * cover(fbm(x * 3, y * 3, px * 3, py * 3, s + 7, 2), 0, 0.1);
    },
  },
  {
    id: 'stickers', label: 'Sticker bomb', category: 'Abstract', description: 'Overlapping round and square stickers with white borders.',
    palette: ['#1e1e24', '#ffffff', '#ff5d8f', '#4cc9f0', '#ffd60a'], layerNames: ['Base', 'Borders', 'Pink', 'Blue', 'Yellow'],
    params: [P('stickers', 'Stickers per unit', 2, 12, 5, 1), P('size', 'Size', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.stickers);
      for (let layer = 0; layer < 3; layer++) {
        const w = worley(x * n + layer * 0.43, y * n + layer * 0.29, px * n, py * n, s + 21 + layer * 7, 0.9);
        const h = (w.id % 1000) / 1000;
        const dx = x * n + layer * 0.43 - w.cx, dy = y * n + layer * 0.29 - w.cy;
        const r = 0.25 + p.size * 0.3 * (0.6 + h * 0.6);
        const a = h * TAU;
        const ux = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)), uy = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
        const d = (w.id >>> 4) & 1 ? Math.hypot(dx, dy) : Math.max(ux, uy) * 1.15;
        if (d < r) {
          const inner = d < r - 0.05;
          const k = 2 + ((w.id >>> 6) % 3);
          for (let c = 1; c < 5; c++) out[c] = 0;
          out[inner ? k : 1] = 1;
        }
      }
    },
  },
  {
    id: 'stars', label: 'Stars', category: 'Geometric', description: 'Scattered five-point stars.',
    palette: ['#0b132b', '#f4f4f4', '#ffc300'], layerNames: ['Base', 'Stars', 'Gold stars'],
    params: [P('stars', 'Stars per unit', 2, 16, 6, 1), P('size', 'Star size', 0, 1, 0.5), P('gold', 'Gold share', 0, 1, 0.3)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.stars);
      const w = worley(x * n, y * n, px * n, py * n, s + 4, 0.7);
      const dx = x * n - w.cx, dy = y * n - w.cy;
      const rot = ((w.id % 100) / 100) * TAU;
      const th = Math.atan2(dy, dx) + rot;
      const outer = 0.18 + p.size * 0.22, inner = outer * 0.45;
      const rr = inner + (outer - inner) * Math.abs(Math.cos(2.5 * th)) ** 4;
      const on = cover(rr - Math.hypot(dx, dy), 0, 0.012);
      const gold = (w.id >>> 7) % 100 < p.gold * 100;
      out[1] = gold ? 0 : on;
      out[2] = gold ? on : 0;
    },
  },
  {
    id: 'fade', label: 'Fade / ombré', category: 'Abstract', description: 'Smooth two-way colour fade with grain (mirrored so it tiles).',
    palette: ['#1a1a2e', '#e94560', '#f5d76e'], layerNames: ['Start', 'Middle', 'End'],
    params: [P('direction', 'Direction', 0, 3, 0, 1), P('grain', 'Grain', 0, 1, 0.3)],
    field(x, y, px, py, s, p, out) {
      const t = Math.abs(frac(project(x, y, Math.round(p.direction)) / Math.max(1, px || 1)) - 0.5) * 2;
      const g = (hash01(wrapI(Math.floor(x * 512), px * 512), wrapI(Math.floor(y * 512), py * 512), s) - 0.5) * p.grain * 0.15;
      out[1] = clamp01((t + g) * 2);
      out[2] = clamp01((t + g - 0.5) * 2);
    },
  },
  {
    id: 'plaid', label: 'Plaid', category: 'Geometric', description: 'Crossing woven bands like a tartan.',
    palette: ['#1d3557', '#a4161a', '#2a9d8f', '#f1faee'], layerNames: ['Base', 'Vertical bands', 'Horizontal bands', 'Thin lines'],
    params: [P('bands', 'Bands per unit', 1, 8, 3, 1), P('width', 'Band width', 0.1, 0.8, 0.35), P('lines', 'Thin lines', 0, 1, 0.5)],
    field(x, y, _px, _py, _s, p, out) {
      const k = Math.round(p.bands);
      const dx = Math.abs(frac(x * k) - 0.5), dy = Math.abs(frac(y * k) - 0.5);
      out[1] = cover(p.width * 0.5 - dx, 0, 0.005) * 0.75;
      out[2] = cover(p.width * 0.5 - dy, 0, 0.005) * 0.75;
      out[3] = p.lines * Math.max(cover(0.012 - Math.abs(frac(x * k * 2 + 0.25) - 0.5), 0, 0.004), cover(0.012 - Math.abs(frac(y * k * 2 + 0.25) - 0.5), 0, 0.004));
    },
  },
  {
    id: 'terrazzo', label: 'Terrazzo', category: 'Material', description: 'Polished stone chips set in a pale base.',
    palette: ['#ece6dc', '#d26a4b', '#2f4858', '#9fb8ad'], layerNames: ['Base', 'Chips A', 'Chips B', 'Chips C'],
    params: [P('chips', 'Chips per unit', 3, 24, 10, 1), P('size', 'Chip size', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.chips);
      const w = worley(x * n, y * n, px * n, py * n, s + 8, 1);
      const edge = fbm(x * n * 3, y * n * 3, px * n * 3, py * n * 3, s + 9, 2) * 0.08;
      const r = 0.12 + p.size * 0.25 * (0.4 + ((w.id >>> 8) % 100) / 100);
      const on = cover(r + edge - w.f1, 0, 0.01);
      const k = 1 + (w.id % 4);
      if (k < 4) out[k] = on;
    },
  },
  {
    id: 'deco', label: 'Art-deco fans', category: 'Geometric', description: 'Rows of fan shapes with sunburst rays, a luxury geometric look.',
    palette: ['#0d0d0d', '#d4af37', '#1f1f1f'], layerNames: ['Base', 'Gold lines', 'Fan fill'],
    params: [P('fans', 'Fans per unit', 2, 12, 5, 1), P('rays', 'Rays per fan', 4, 16, 8, 1), P('lines', 'Line width', 0, 1, 0.4)],
    field(x, y, _px, _py, _s, p, out) {
      const n = Math.round(p.fans);
      const X = x * n, Y = y * n;
      const top = Math.floor(Y * 2) + 2;
      for (let j = top; j >= top - 4; j--) {
        const cy = j * 0.5;
        const off = (j & 1) * 0.5;
        const cx = Math.round(X - off) + off;
        const dx = X - cx, dy = cy - Y;
        const d = Math.hypot(dx, dy);
        if (d < 0.5 && dy >= -0.02) {
          const ang = Math.atan2(dy, dx);
          const ray = Math.abs(frac((ang / Math.PI) * Math.round(p.rays)) - 0.5);
          const lw = 0.02 + p.lines * 0.05;
          const arc = Math.abs(d - 0.48) < lw * 0.5 || Math.abs(d - 0.2) < lw * 0.5;
          out[2] = 1;
          out[1] = arc || (ray > 0.5 - lw * 2 && d > 0.2) ? 1 : 0;
          return;
        }
      }
    },
  },
  {
    id: 'koi', label: 'Koi scales (irezumi-inspired)', category: 'Organic', description: 'Bold overlapping fish scales with shaded edges, inspired by Japanese tattoo art.',
    palette: ['#1a1a1a', '#c1121f', '#f6bd60', '#fdf0d5'], layerNames: ['Ink', 'Red scales', 'Gold scales', 'Highlights'],
    params: [P('scales', 'Scales per unit', 2, 14, 6, 1), P('gold', 'Gold share', 0, 1, 0.35), P('shade', 'Edge shading', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.scales);
      const X = x * n, Y = y * n;
      const top = Math.floor(Y * 2) + 2;
      for (let j = top; j >= top - 4; j--) {
        const cy = j * 0.5;
        const off = (j & 1) * 0.5;
        const ci = Math.round(X - off);
        const cx = ci + off;
        const d = Math.hypot(X - cx, Y - cy);
        if (d < 0.55) {
          const h = hash01(wrapI(ci, px * n), wrapI(j, py * n * 2), s);
          const body = d < 0.55 - 0.06 ? 1 : 0;
          const shade = 1 - p.shade * clamp01((d - 0.2) / 0.35);
          out[1] = h >= p.gold ? body * shade : 0;
          out[2] = h < p.gold ? body * shade : 0;
          out[3] = body * cover(0.12 - Math.hypot(X - cx + 0.12, Y - cy + 0.15), 0, 0.08) * 0.7;
          return;
        }
      }
    },
  },
];
