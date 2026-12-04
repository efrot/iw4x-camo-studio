/**
 * Procedural camouflage / pattern styles.
 *
 * Each style is a pure field function evaluated in "pattern units". It writes the coverage
 * (0..1) of every colour layer above the base colour, so a generated pattern becomes a set of
 * ordinary editable layers (one per colour). All primitives are periodic when px/py > 0, so
 * tile-space output wraps seamlessly.
 */
import { cover, fbm, frac, hash01, hashInt, perlin, turbulence, worley } from './noise';
import { MORE_STYLES } from './moreStyles';

export interface ParamDef { key: string; label: string; min: number; max: number; step: number; def: number }

export interface StyleDef {
  id: string;
  label: string;
  category: 'Military' | 'Geometric' | 'Organic' | 'Material' | 'Abstract';
  description: string;
  palette: string[];
  layerNames: string[];
  params: ParamDef[];
  field(x: number, y: number, px: number, py: number, s: number, p: Record<string, number>, out: Float32Array): void;
}

const P = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, min, max, step, def });

/** Scale one axis by k while keeping an integer period (keeps tiles seamless). */
function axis(v: number, period: number, k: number): [number, number] {
  if (period <= 0) return [v / k, 0];
  const p2 = Math.max(1, Math.round(period / k));
  return [(v * p2) / period, p2];
}

const TAU = Math.PI * 2;
const wrapI = (i: number, p: number) => (p > 0 ? ((i % p) + p) % p : i);

const BASE_STYLES: StyleDef[] = [
  {
    id: 'woodland', label: 'Woodland', category: 'Military', description: 'Large organic blobs in layered earth and foliage colours.',
    palette: ['#5b6b3a', '#3b4a26', '#6e5434', '#1d1f1a'], layerNames: ['Base green', 'Dark green', 'Brown', 'Black'],
    params: [P('density', 'Coverage', 0, 1, 0.5), P('detail', 'Edge roughness', 0, 1, 0.45), P('soft', 'Edge softness', 0, 1, 0.08)],
    field(x, y, px, py, s, p, out) {
      for (let k = 1; k < 4; k++) {
        let f = fbm(x, y, px, py, s + k * 101, 4);
        f += p.detail * 0.35 * fbm(x * 4, y * 4, px * 4, py * 4, s + k * 31, 3);
        const t = 0.12 - p.density * 0.3 + (k - 1) * 0.06;
        out[k] = cover(f, t, 0.01 + p.soft * 0.2);
      }
    },
  },
  {
    id: 'desert', label: 'Desert', category: 'Military', description: 'Soft sand and tan blotches with small speckles.',
    palette: ['#c8b48a', '#a68c62', '#7d6646'], layerNames: ['Sand', 'Tan', 'Brown speckles'],
    params: [P('density', 'Coverage', 0, 1, 0.5), P('speckles', 'Speckles', 0, 1, 0.45), P('soft', 'Edge softness', 0, 1, 0.35)],
    field(x, y, px, py, s, p, out) {
      out[1] = cover(fbm(x, y, px, py, s + 5, 3), 0.1 - p.density * 0.3, 0.02 + p.soft * 0.3);
      const w = worley(x * 6, y * 6, px * 6, py * 6, s + 9);
      const cluster = fbm(x * 2, y * 2, px * 2, py * 2, s + 13, 2);
      out[2] = w.f1 < 0.12 + p.speckles * 0.22 && cluster > 0.15 - p.speckles * 0.4 ? 1 : 0;
    },
  },
  {
    id: 'urban', label: 'Urban / Arctic', category: 'Military', description: 'Crisp grey-scale blotches for snow and city maps.',
    palette: ['#d9dde0', '#9aa1a6', '#5c6368', '#2b2f33'], layerNames: ['Light', 'Mid grey', 'Dark grey', 'Charcoal'],
    params: [P('density', 'Coverage', 0, 1, 0.45), P('detail', 'Edge roughness', 0, 1, 0.6), P('soft', 'Edge softness', 0, 1, 0.02)],
    field(x, y, px, py, s, p, out) {
      for (let k = 1; k < 4; k++) {
        let f = fbm(x * 1.0, y * 1.0, px, py, s + k * 211, 5, 0.55);
        f += p.detail * 0.4 * fbm(x * 8, y * 8, px * 8, py * 8, s + k * 17, 2);
        out[k] = cover(f, 0.15 - p.density * 0.3 + (k - 1) * 0.08, 0.005 + p.soft * 0.2);
      }
    },
  },
  {
    id: 'digital', label: 'Digital (pixel)', category: 'Military', description: 'Pixelated blob camo on a square grid.',
    palette: ['#6f7a5a', '#4a5636', '#8a7a58', '#2c2f25'], layerNames: ['Base', 'Green', 'Tan', 'Black'],
    params: [P('pixels', 'Pixels per unit', 4, 32, 12, 1), P('density', 'Coverage', 0, 1, 0.5), P('detail', 'Noise detail', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.pixels);
      const qx = (Math.floor(x * n) + 0.5) / n, qy = (Math.floor(y * n) + 0.5) / n;
      for (let k = 1; k < 4; k++) {
        let f = fbm(qx, qy, px, py, s + k * 97, 4);
        f += p.detail * 0.3 * fbm(qx * 4, qy * 4, px * 4, py * 4, s + k * 7, 2);
        out[k] = f > 0.12 - p.density * 0.3 + (k - 1) * 0.05 ? 1 : 0;
      }
    },
  },
  {
    id: 'tiger', label: 'Tiger stripe', category: 'Military', description: 'Horizontal brush-like stripes with darker cores.',
    palette: ['#7d7a4e', '#3b3f25', '#141512'], layerNames: ['Base', 'Stripes', 'Stripe cores'],
    params: [P('stripes', 'Stripes per unit', 1, 8, 3, 1), P('thickness', 'Thickness', 0, 1, 0.5), P('warp', 'Warp', 0, 1, 0.5), P('soft', 'Edge softness', 0, 1, 0.05)],
    field(x, y, px, py, s, p, out) {
      const [sx, spx] = axis(x, px, 3);
      const w = fbm(sx, y, spx, py, s + 3, 4) * (0.3 + p.warp);
      const v = Math.sin(TAU * (y * Math.round(p.stripes) + w));
      const th = fbm(sx * 2, y * 2, spx * 2, py * 2, s + 11, 3);
      out[1] = cover(v + th * 0.8, 1.05 - p.thickness * 1.1, 0.02 + p.soft * 0.3);
      out[2] = cover(v + th * 0.8, 1.45 - p.thickness * 0.9, 0.02 + p.soft * 0.3);
    },
  },
  {
    id: 'splinter', label: 'Splinter', category: 'Military', description: 'Angular shards with rain streaks.',
    palette: ['#8b8a6a', '#556043', '#6e5a3e', '#2a2c22'], layerNames: ['Base', 'Green shards', 'Brown shards', 'Rain'],
    params: [P('density', 'Shard coverage', 0, 1, 0.55), P('rain', 'Rain streaks', 0, 1, 0.5), P('cells', 'Shards per unit', 1, 8, 3, 1)],
    field(x, y, px, py, s, p, out) {
      const c = Math.round(p.cells);
      const sh = x + y;
      const w = worley(sh * c, y * c, px * c, py * c, s + 1, 0.9);
      const h = (w.id % 1000) / 1000;
      out[1] = h < p.density * 0.5 ? 1 : 0;
      out[2] = h > 1 - p.density * 0.45 ? 1 : 0;
      const lines = 24;
      const lx = frac(x * lines - y * 2);
      // dash cells live on a sheared lattice; reduce them to a canonical cell so tiles wrap exactly
      const L = Math.floor(x * lines - y * 2), B = Math.floor(y * 6);
      const k = py > 0 ? Math.floor(B / (py * 6)) : 0;
      const dash = hash01(wrapI(L + k * 2 * py, px * lines), B - k * py * 6, s + 5);
      out[3] = lx < 0.18 && dash < p.rain * 0.7 ? 1 : 0;
    },
  },
  {
    id: 'multicam', label: 'Multi-terrain blend', category: 'Military', description: 'Soft, blended blobs with small sharp branches.',
    palette: ['#a39470', '#837a56', '#5d5c3c', '#6b4f36', '#3a3426'], layerNames: ['Base', 'Soft olive', 'Green', 'Brown', 'Branches'],
    params: [P('density', 'Coverage', 0, 1, 0.5), P('branches', 'Branches', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      out[1] = cover(fbm(x, y, px, py, s + 1, 3), 0.05 - p.density * 0.3, 0.35);
      out[2] = cover(fbm(x * 2, y * 2, px * 2, py * 2, s + 2, 3), 0.2 - p.density * 0.3, 0.12);
      out[3] = cover(fbm(x * 2, y * 2, px * 2, py * 2, s + 3, 4), 0.25 - p.density * 0.3, 0.05);
      const t = turbulence(x * 3, y * 3, px * 3, py * 3, s + 4, 3);
      out[4] = cover(-t, -0.06 - p.branches * 0.08, 0.015) * cover(fbm(x * 2, y * 2, px * 2, py * 2, s + 6, 2), 0.25 - p.branches * 0.5, 0.05);
    },
  },
  {
    id: 'flecktarn', label: 'Flecktarn (dots)', category: 'Military', description: 'Clusters of small dots in five colours.',
    palette: ['#6c6a4c', '#46502f', '#2f3a22', '#5e4630', '#141410'], layerNames: ['Base', 'Light green', 'Dark green', 'Brown', 'Black'],
    params: [P('dots', 'Dots per unit', 3, 20, 9, 1), P('size', 'Dot size', 0, 1, 0.5), P('cluster', 'Clustering', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.dots);
      for (let k = 1; k < 5; k++) {
        const w = worley(x * n, y * n, px * n, py * n, s + k * 41, 0.85);
        const cl = fbm(x * 2, y * 2, px * 2, py * 2, s + k * 3, 3);
        out[k] = cover(-w.f1, -(0.22 + p.size * 0.22), 0.04) * cover(cl, 0.25 - p.cluster * 0.45 + k * 0.03, 0.05);
      }
    },
  },
  {
    id: 'hex', label: 'Hex grid', category: 'Geometric', description: 'Honeycomb cells with random colour fills and gaps.',
    palette: ['#24272b', '#ff7a1a', '#3a3f45'], layerNames: ['Gaps', 'Accent cells', 'Cells'],
    params: [P('cells', 'Cells per unit', 2, 24, 8, 1), P('accent', 'Accent amount', 0, 1, 0.15), P('gap', 'Gap width', 0, 1, 0.25)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.cells);
      const rows = n * 2;
      const gy = y * rows, row = Math.floor(gy);
      let best = 1e9, second = 1e9, id = 0;
      for (let r = row - 1; r <= row + 1; r++) {
        const off = (((r % 2) + 2) % 2) * 0.5;
        const gx = x * n - off;
        const c0 = Math.floor(gx);
        for (let c = c0 - 1; c <= c0 + 1; c++) {
          const cx = c + 0.5 + off, cy = (r + 0.5) / 2;
          const d = Math.hypot(x * n - cx, (y * n - cy) * 1.1547);
          if (d < best) { second = best; best = d; id = hashInt(wrapI(c, px * n), wrapI(r, py * rows), s); }
          else if (d < second) second = d;
        }
      }
      const inCell = cover(second - best, p.gap * 0.25, 0.02);
      const pick = (id % 1000) / 1000;
      out[1] = inCell * (pick < p.accent ? 1 : 0);
      out[2] = inCell * (pick >= p.accent ? 1 : 0);
    },
  },
  {
    id: 'cells', label: 'Voronoi cells', category: 'Geometric', description: 'Irregular cells with outlines.',
    palette: ['#2b2e33', '#454b52', '#6b737c', '#ff8a1e'], layerNames: ['Base', 'Cell tone A', 'Cell tone B', 'Outlines'],
    params: [P('cells', 'Cells per unit', 1, 16, 5, 1), P('outline', 'Outline width', 0, 1, 0.2), P('jitter', 'Irregularity', 0, 1, 0.9)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.cells);
      const w = worley(x * n, y * n, px * n, py * n, s, p.jitter);
      const h = (w.id % 997) / 997;
      out[1] = h < 0.4 ? 1 : 0;
      out[2] = h > 0.7 ? 1 : 0;
      out[3] = p.outline > 0 ? cover(-(w.f2 - w.f1), -p.outline * 0.15, 0.02) : 0;
    },
  },
  {
    id: 'carbon', label: 'Carbon fiber', category: 'Material', description: 'Woven 2x2 twill carbon fibre.',
    palette: ['#0d0e10', '#3a3d42', '#1c1e21'], layerNames: ['Gaps', 'Highlights', 'Weave'],
    params: [P('weaves', 'Weaves per unit', 2, 32, 12, 1), P('shine', 'Shine', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const n = Math.max(4, Math.round(p.weaves / 4) * 4);
      const gx = x * n, gy = y * n;
      const cx = Math.floor(gx), cy = Math.floor(gy);
      const horizontal = (((cx + cy) >> 1) & 1) === 0;
      const u = horizontal ? frac(gy) : frac(gx);
      const along = horizontal ? frac(gx) : frac(gy);
      const strand = Math.sin(Math.PI * u);
      out[2] = cover(strand, 0.25, 0.1);
      out[1] = Math.max(0, strand - 0.55) * 2.2 * p.shine * (0.6 + 0.4 * Math.sin(Math.PI * along));
    },
  },
  {
    id: 'damascus', label: 'Damascus steel', category: 'Material', description: 'Folded, warped metal layers.',
    palette: ['#3d4146', '#8c939b', '#c9ced4'], layerNames: ['Dark steel', 'Bright layers', 'Highlights'],
    params: [P('bands', 'Bands per unit', 2, 24, 8, 1), P('warp', 'Warp', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const w = fbm(x, y, px, py, s, 5) * (0.5 + p.warp * 2);
      const v = Math.sin(TAU * (y * Math.round(p.bands) + w + 0.3 * fbm(x * 3, y * 3, px * 3, py * 3, s + 9, 2)));
      out[1] = cover(v, 0.1, 0.25);
      out[2] = cover(v, 0.85, 0.1);
    },
  },
  {
    id: 'marble', label: 'Marble', category: 'Material', description: 'Stone veins on a polished base.',
    palette: ['#e9e6e1', '#b9b4ab', '#3e3a36'], layerNames: ['Stone', 'Clouds', 'Veins'],
    params: [P('veins', 'Vein density', 1, 8, 3, 1), P('turb', 'Turbulence', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      out[1] = cover(fbm(x * 2, y * 2, px * 2, py * 2, s + 2, 4), 0.1, 0.4) * 0.6;
      const t = turbulence(x, y, px, py, s, 5) * (1 + p.turb * 4);
      const v = Math.abs(Math.sin(TAU * (x * Math.round(p.veins) + t)));
      out[2] = cover(-v, -0.08, 0.06);
    },
  },
  {
    id: 'topo', label: 'Topographic', category: 'Abstract', description: 'Contour lines of a height field.',
    palette: ['#1f2226', '#ff8a1e', '#ffc078'], layerNames: ['Base', 'Contours', 'Index contours'],
    params: [P('levels', 'Contour levels', 4, 40, 14, 1), P('width', 'Line width', 0, 1, 0.35)],
    field(x, y, px, py, s, p, out) {
      const h = fbm(x, y, px, py, s, 4) * 0.5 + 0.5;
      const t = h * Math.round(p.levels);
      const d = Math.min(frac(t), 1 - frac(t));
      const w = 0.03 + p.width * 0.12;
      const line = cover(-d, -w, 0.03);
      const idx = Math.round(t) % 5 === 0;
      out[1] = idx ? 0 : line;
      out[2] = idx ? cover(-d, -w * 1.6, 0.03) : 0;
    },
  },
  {
    id: 'scales', label: 'Dragon scales', category: 'Organic', description: 'Overlapping scale rows.',
    palette: ['#1c3326', '#2f6b47', '#9fd6a8'], layerNames: ['Edges', 'Scale body', 'Scale shine'],
    params: [P('scales', 'Scales per unit', 2, 20, 8, 1), P('shine', 'Shine', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.scales);
      const gx = x * n, gy = y * n * 2;
      const row = Math.floor(gy);
      out[1] = 0; out[2] = 0;
      for (let r = row + 1; r >= row - 2; r--) {
        const off = (((r % 2) + 2) % 2) * 0.5;
        const cx = Math.floor(gx - off) + 0.5 + off;
        for (const c of [cx - 1, cx, cx + 1]) {
          const d = Math.hypot(gx - c, (gy - r) / 2 * 1.2);
          if (d < 0.62 && gy <= r + 0.15) {
            out[1] = cover(-d, -0.56, 0.05);
            out[2] = Math.max(0, 1 - d / 0.5) * p.shine * cover(r - gy + 0.6, 0.5, 0.4);
            return;
          }
        }
      }
    },
  },
  {
    id: 'leopard', label: 'Leopard rosettes', category: 'Organic', description: 'Broken rosettes with darker centres.',
    palette: ['#c9a25e', '#2a2017', '#9a6b33'], layerNames: ['Fur', 'Rosettes', 'Centres'],
    params: [P('spots', 'Spots per unit', 2, 16, 6, 1), P('size', 'Spot size', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.spots);
      const w = worley(x * n, y * n, px * n, py * n, s, 0.8);
      const r1 = 0.15 + p.size * 0.12, r2 = r1 + 0.12;
      const broken = perlin(x * n * 3, y * n * 3, px * n * 3, py * n * 3, s + 5);
      out[1] = w.f1 > r1 && w.f1 < r2 && broken > -0.25 ? 1 : 0;
      out[2] = cover(-w.f1, -r1, 0.03);
    },
  },
  {
    id: 'zebra', label: 'Zebra', category: 'Organic', description: 'Bold warped stripes.',
    palette: ['#f0efe9', '#121212'], layerNames: ['Light', 'Stripes'],
    params: [P('stripes', 'Stripes per unit', 2, 16, 5, 1), P('warp', 'Warp', 0, 1, 0.6)],
    field(x, y, px, py, s, p, out) {
      const v = Math.sin(TAU * (x * Math.round(p.stripes) + fbm(x, y, px, py, s, 4) * (0.4 + p.warp * 1.4)));
      out[1] = cover(v, 0, 0.08);
    },
  },
  {
    id: 'circuit', label: 'Circuit board', category: 'Abstract', description: 'Traces and pads on a PCB.',
    palette: ['#0f2a1d', '#2fbf71', '#d4af37'], layerNames: ['Board', 'Traces', 'Pads'],
    params: [P('grid', 'Grid cells per unit', 4, 32, 12, 1), P('density', 'Trace density', 0, 1, 0.55)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.grid);
      const gx = x * n, gy = y * n;
      const cx = Math.floor(gx), cy = Math.floor(gy);
      const fx = gx - cx, fy = gy - cy;
      const wx = wrapI(cx, px * n), wy = wrapI(cy, py * n);
      const hz = hash01(wx, wy, s) < p.density;
      const vt = hash01(wx, wy, s + 1) < p.density * 0.8;
      const tw = 0.09;
      let t = 0;
      if (hz && Math.abs(fy - 0.5) < tw) t = 1;
      if (vt && Math.abs(fx - 0.5) < tw) t = 1;
      out[1] = t;
      const pad = hash01(wx, wy, s + 2) < 0.18;
      out[2] = pad && Math.hypot(fx - 0.5, fy - 0.5) < 0.22 ? 1 : 0;
    },
  },
  {
    id: 'nebula', label: 'Nebula / galaxy', category: 'Abstract', description: 'Glowing clouds with stars.',
    palette: ['#07061a', '#3b1f6e', '#d94f9b', '#ffffff'], layerNames: ['Space', 'Clouds', 'Glow', 'Stars'],
    params: [P('clouds', 'Cloud amount', 0, 1, 0.55), P('stars', 'Stars', 0, 1, 0.5)],
    field(x, y, px, py, s, p, out) {
      out[1] = cover(fbm(x, y, px, py, s, 5), 0.15 - p.clouds * 0.5, 0.5);
      out[2] = cover(fbm(x * 2, y * 2, px * 2, py * 2, s + 1, 5), 0.35 - p.clouds * 0.4, 0.3) * out[1];
      const w = worley(x * 24, y * 24, px * 24, py * 24, s + 2, 1);
      out[3] = (w.id % 1000) / 1000 < p.stars * 0.35 ? cover(-w.f1, -0.08, 0.06) : 0;
    },
  },
  {
    id: 'brush', label: 'Brush strokes', category: 'Abstract', description: 'Painted horizontal strokes.',
    palette: ['#2d2f33', '#ff7a1a', '#f2f2f2', '#121315'], layerNames: ['Base', 'Stroke A', 'Stroke B', 'Stroke C'],
    params: [P('density', 'Coverage', 0, 1, 0.45), P('stretch', 'Stroke length', 1, 8, 4, 1)],
    field(x, y, px, py, s, p, out) {
      const [sx, spx] = axis(x, px, Math.round(p.stretch));
      for (let k = 1; k < 4; k++) {
        const f = fbm(sx, y * 3, spx, py * 3, s + k * 13, 4) + 0.2 * perlin(x * 16, y * 48, px * 16, py * 48, s + k);
        out[k] = cover(f, 0.32 - p.density * 0.35 + k * 0.03, 0.03);
      }
    },
  },
  {
    id: 'glitch', label: 'Glitch', category: 'Abstract', description: 'Shifted digital bands and blocks.',
    palette: ['#15161a', '#00e5ff', '#ff2e88', '#e8e8e8'], layerNames: ['Base', 'Cyan bands', 'Magenta blocks', 'Noise lines'],
    params: [P('bands', 'Bands per unit', 4, 48, 18, 1), P('amount', 'Glitch amount', 0, 1, 0.45)],
    field(x, y, px, py, s, p, out) {
      const n = Math.round(p.bands);
      const band = Math.floor(y * n);
      const wb = wrapI(band, py * n);
      const shift = hash01(wb, 0, s) * 4;
      const sx = x + shift;
      const blk = Math.floor(sx * 6);
      const wblk = wrapI(blk, px * 6);
      out[1] = hash01(wb, 1, s) < p.amount * 0.5 && fbm(sx, y, px, py, s + 3, 2) > 0 ? 1 : 0;
      out[2] = hash01(wblk, wb, s + 4) < p.amount * 0.18 ? 1 : 0;
      out[3] = hash01(wrapI(Math.floor(y * n * 8), py * n * 8), 3, s) < p.amount * 0.08 ? 0.8 : 0;
    },
  },
];

export const STYLES: StyleDef[] = [...BASE_STYLES, ...MORE_STYLES];

export const STYLE_MAP = new Map(STYLES.map((s) => [s.id, s]));

export function defaultParams(style: StyleDef): Record<string, number> {
  return Object.fromEntries(style.params.map((p) => [p.key, p.def]));
}
