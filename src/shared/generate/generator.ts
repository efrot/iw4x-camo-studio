/**
 * Runs a procedural style into per-colour coverage maps and turns them into editable layers.
 *
 * Spaces
 *   tile    seamless tile across the image (camo detail maps; IW4 repeats them via detailScale)
 *   uv      same pattern laid out over a weapon texture's UV space (follows UV islands, has seams)
 *   object  evaluated on the 3D model surface (triplanar over model-space positions baked into
 *           the texture), so the pattern flows continuously across UV seams
 */
import type { GroupLayer, ProceduralSpec, RasterLayer } from '../document/model';
import { baseLayer, newId, parseColor } from '../document/model';
import type { PixelBuffer } from '../document/composite';
import { STYLE_MAP, defaultParams, type StyleDef } from './styles';

export interface GenerateRequest {
  style: string;
  seed: number;
  params: Record<string, number | string | boolean>;
  palette: string[];
  /** pattern units across the image width (tile/uv) or per 100 model units (object) */
  scale: number;
  space: 'tile' | 'uv' | 'object';
  width: number;
  height: number;
  /** supersampling factor per axis for anti-aliasing (1-3) */
  supersample?: number;
}

/** Texel → model-space surface data, produced by rasterising the mesh in UV space. */
export interface SurfaceMap {
  width: number;
  height: number;
  positions: Float32Array; // xyz per texel
  normals: Float32Array; // xyz per texel
  valid: Uint8Array; // 1 where a triangle covers the texel
}

export interface GenerateResult {
  /** coverage per colour; [0] is the base colour (always 1 where valid) */
  coverage: Float32Array[];
  palette: string[];
  layerNames: string[];
  width: number;
  height: number;
}

export function resolveStyle(id: string): StyleDef {
  const s = STYLE_MAP.get(id);
  if (!s) throw new Error(`Unknown generator style '${id}'`);
  return s;
}

function numericParams(style: StyleDef, params: Record<string, number | string | boolean>): Record<string, number> {
  const out = defaultParams(style);
  for (const def of style.params) {
    const v = params[def.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[def.key] = Math.max(def.min, Math.min(def.max, v));
  }
  return out;
}

export function generatePattern(req: GenerateRequest, surface?: SurfaceMap): GenerateResult {
  const style = resolveStyle(req.style);
  const K = style.palette.length;
  const W = req.width, H = req.height;
  if (W < 1 || H < 1 || W > 8192 || H > 8192) throw new Error('Invalid generator size');
  const p = numericParams(style, req.params);
  const seed = (req.seed >>> 0) % 2147483647;
  const coverage = Array.from({ length: K }, () => new Float32Array(W * H));
  const tmp = new Float32Array(K);
  const acc = new Float32Array(K);
  const ss = Math.max(1, Math.min(3, Math.round(req.supersample ?? 1)));
  const inv = 1 / (ss * ss);

  if (req.space === 'object') {
    if (!surface || surface.width !== W || surface.height !== H) throw new Error('Object-space generation needs a surface map of the same size');
    const density = Math.max(0.01, req.scale) / 100;
    const ax = new Float32Array(K), ay = new Float32Array(K), az = new Float32Array(K);
    for (let i = 0; i < W * H; i++) {
      if (!surface.valid[i]) continue;
      const x = surface.positions[i * 3] * density, y = surface.positions[i * 3 + 1] * density, z = surface.positions[i * 3 + 2] * density;
      let nx = Math.abs(surface.normals[i * 3]), ny = Math.abs(surface.normals[i * 3 + 1]), nz = Math.abs(surface.normals[i * 3 + 2]);
      nx = nx ** 4; ny = ny ** 4; nz = nz ** 4;
      const sum = nx + ny + nz || 1;
      nx /= sum; ny /= sum; nz /= sum;
      ax.fill(0); ay.fill(0); az.fill(0);
      if (nx > 0.01) style.field(y, z, 0, 0, seed, p, ax);
      if (ny > 0.01) style.field(x, z, 0, 0, seed + 1, p, ay);
      if (nz > 0.01) style.field(x, y, 0, 0, seed + 2, p, az);
      coverage[0][i] = 1;
      for (let k = 1; k < K; k++) coverage[k][i] = ax[k] * nx + ay[k] * ny + az[k] * nz;
    }
  } else {
    const px = Math.max(1, Math.round(req.scale));
    const py = Math.max(1, Math.round((req.scale * H) / W));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        acc.fill(0);
        for (let sy = 0; sy < ss; sy++)
          for (let sx = 0; sx < ss; sx++) {
            tmp.fill(0);
            style.field(((x + (sx + 0.5) / ss) / W) * px, ((y + (sy + 0.5) / ss) / H) * py, px, py, seed, p, tmp);
            for (let k = 1; k < K; k++) acc[k] += tmp[k];
          }
        const i = y * W + x;
        coverage[0][i] = 1;
        for (let k = 1; k < K; k++) coverage[k][i] = acc[k] * inv;
      }
    }
  }
  const palette = style.palette.map((c, i) => req.palette[i] ?? c);
  return { coverage, palette, layerNames: style.layerNames, width: W, height: H };
}

/** Flattens a result (normal blending, bottom to top) into RGBA. */
export function flattenPattern(r: GenerateResult): PixelBuffer {
  const out = new Uint8ClampedArray(r.width * r.height * 4);
  const cols = r.palette.map(parseColor);
  for (let i = 0; i < r.width * r.height; i++) {
    let cr = 0, cg = 0, cb = 0, ca = 0;
    for (let k = 0; k < r.coverage.length; k++) {
      const a = r.coverage[k][i] * (cols[k][3] / 255);
      if (a <= 0) continue;
      cr = cols[k][0] * a + cr * (1 - a);
      cg = cols[k][1] * a + cg * (1 - a);
      cb = cols[k][2] * a + cb * (1 - a);
      ca = a + ca * (1 - a);
    }
    if (ca > 0) {
      out[i * 4] = cr / ca; out[i * 4 + 1] = cg / ca; out[i * 4 + 2] = cb / ca; out[i * 4 + 3] = ca * 255;
    }
  }
  return { width: r.width, height: r.height, data: out };
}

export interface GeneratedLayers {
  group: GroupLayer;
  buffers: Map<string, PixelBuffer>;
}

/** One raster layer per colour (base at the bottom) inside a group that remembers the settings. */
export function patternToLayers(r: GenerateResult, req: GenerateRequest, name?: string): GeneratedLayers {
  const style = resolveStyle(req.style);
  const buffers = new Map<string, PixelBuffer>();
  const children: RasterLayer[] = [];
  const W = r.width, H = r.height;
  r.coverage.forEach((cov, k) => {
    const [cr, cg, cb, ca] = parseColor(r.palette[k]);
    const data = new Uint8ClampedArray(W * H * 4);
    let any = false;
    for (let i = 0; i < W * H; i++) {
      const a = cov[i] * ca;
      if (a <= 0) continue;
      any = true;
      data[i * 4] = cr; data[i * 4 + 1] = cg; data[i * 4 + 2] = cb; data[i * 4 + 3] = a + 0.5;
    }
    if (!any && k > 0) return;
    const id = newId('b');
    buffers.set(id, { width: W, height: H, data });
    children.push({ ...baseLayer(r.layerNames[k] ?? `Colour ${k + 1}`, { role: 'generated' }), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H } });
  });
  const spec: ProceduralSpec = { style: req.style, seed: req.seed, params: { ...req.params, scale: req.scale }, palette: r.palette, space: req.space };
  const group: GroupLayer = {
    ...baseLayer(name ?? `${style.label} (generated)`, { role: 'generated', blend: 'pass-through', preserved: { procedural: spec } }),
    type: 'group',
    children,
    collapsed: false,
  };
  return { group, buffers };
}
