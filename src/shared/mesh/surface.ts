/**
 * Surface baking: rasterises a model's triangles in UV space so every texel of the weapon
 * texture knows its 3D model-space position, normal, triangle, UV island and joint.
 *
 * This is what makes painting "on the real texture" work from the 3D view: a brush dab is a
 * sphere in model space, applied to every texel whose surface position falls inside it, which
 * paints both sides of a UV seam consistently. The same map drives decal projection,
 * object-space procedural patterns, UV island selection and cross-weapon transfer.
 */
import type { SurfaceMap } from '../generate/generator';
import type { PixelBuffer } from '../document/composite';

export interface SurfacePrim {
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array;
  indices: Uint32Array;
  vertexJoint?: Int16Array | null;
}

export interface SurfaceBake extends SurfaceMap {
  /** primitive index per texel (-1 = empty) */
  prim: Int16Array;
  /** UV island id per texel (-1 = empty), unique across primitives */
  island: Int32Array;
  /** dominant joint index per texel (-1 = unknown) */
  joint: Int16Array;
  islandCount: number;
  /** island id → primitive index */
  islandPrim: Int32Array;
  /** 1 = covered by a triangle, 2 = gutter (copied from a neighbour so edges/mips stay clean) */
  // `valid` from SurfaceMap holds these values
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

class UnionFind {
  p: Int32Array;
  constructor(n: number) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
  }
  find(a: number): number {
    while (this.p[a] !== a) {
      this.p[a] = this.p[this.p[a]];
      a = this.p[a];
    }
    return a;
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.p[ra] = rb;
  }
}

/** Island id per triangle: triangles sharing a vertex (or an identical UV coordinate) are connected. */
export function triangleIslands(prim: SurfacePrim): { tri: Int32Array; count: number } {
  const nv = prim.uvs.length / 2;
  const uf = new UnionFind(nv);
  const byUv = new Map<string, number>();
  for (let v = 0; v < nv; v++) {
    const key = `${Math.round(prim.uvs[v * 2] * 1e5)},${Math.round(prim.uvs[v * 2 + 1] * 1e5)}`;
    const o = byUv.get(key);
    if (o === undefined) byUv.set(key, v);
    else uf.union(v, o);
  }
  const idx = prim.indices;
  for (let t = 0; t < idx.length; t += 3) {
    uf.union(idx[t], idx[t + 1]);
    uf.union(idx[t], idx[t + 2]);
  }
  const roots = new Map<number, number>();
  const tri = new Int32Array(idx.length / 3);
  for (let t = 0; t < tri.length; t++) {
    const r = uf.find(idx[t * 3]);
    let id = roots.get(r);
    if (id === undefined) {
      id = roots.size;
      roots.set(r, id);
    }
    tri[t] = id;
  }
  return { tri, count: roots.size };
}

/** Bake surface data for a set of primitives that share one texture. */
export function bakeSurface(prims: SurfacePrim[], W: number, H: number, gutter = 4): SurfaceBake {
  const n = W * H;
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  const valid = new Uint8Array(n);
  const prim = new Int16Array(n).fill(-1);
  const island = new Int32Array(n).fill(-1);
  const joint = new Int16Array(n).fill(-1);
  const islandPrim: number[] = [];
  let islandBase = 0;
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  prims.forEach((pr, pi) => {
    const { tri, count } = triangleIslands(pr);
    for (let i = 0; i < count; i++) islandPrim.push(pi);
    const P = pr.positions, N = pr.normals, UV = pr.uvs, I = pr.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      let u0 = UV[a * 2], v0 = UV[a * 2 + 1], u1 = UV[b * 2], v1 = UV[b * 2 + 1], u2 = UV[c * 2], v2 = UV[c * 2 + 1];
      // move tiled triangles into the 0..1 tile they mostly cover
      const ou = Math.floor(Math.min(u0, u1, u2)), ov = Math.floor(Math.min(v0, v1, v2));
      u0 -= ou; u1 -= ou; u2 -= ou; v0 -= ov; v1 -= ov; v2 -= ov;
      const x0 = u0 * W, y0 = v0 * H, x1 = u1 * W, y1 = v1 * H, x2 = u2 * W, y2 = v2 * H;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-9) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(W * 2, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(H * 2, Math.ceil(Math.max(y0, y1, y2)));
      const isl = islandBase + tri[t / 3];
      const ja = pr.vertexJoint ? pr.vertexJoint[a] : -1;
      for (let y = minY; y < maxY; y++) {
        const py = y + 0.5;
        for (let x = minX; x < maxX; x++) {
          const px = x + 0.5;
          let w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
          let w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
          let w2 = 1 - w0 - w1;
          const eps = -1e-4;
          if (w0 < eps || w1 < eps || w2 < eps) continue;
          w0 = Math.max(0, w0); w1 = Math.max(0, w1); w2 = Math.max(0, w2);
          const tx = x % W, ty = y % H;
          const i = ty * W + tx;
          valid[i] = 1;
          prim[i] = pi;
          island[i] = isl;
          joint[i] = ja;
          for (let k = 0; k < 3; k++) {
            const p = P[a * 3 + k] * w0 + P[b * 3 + k] * w1 + P[c * 3 + k] * w2;
            positions[i * 3 + k] = p;
            if (p < bmin[k]) bmin[k] = p;
            if (p > bmax[k]) bmax[k] = p;
            normals[i * 3 + k] = N ? N[a * 3 + k] * w0 + N[b * 3 + k] * w1 + N[c * 3 + k] * w2 : 0;
          }
          if (!N) {
            // flat normal from the triangle
            const ex = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
            const fx = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
            normals[i * 3] = ex[1] * fx[2] - ex[2] * fx[1];
            normals[i * 3 + 1] = ex[2] * fx[0] - ex[0] * fx[2];
            normals[i * 3 + 2] = ex[0] * fx[1] - ex[1] * fx[0];
          }
          const nl = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
          normals[i * 3] /= nl; normals[i * 3 + 1] /= nl; normals[i * 3 + 2] /= nl;
        }
      }
    }
    islandBase += count;
  });

  // gutter: grow covered texels outward so painting/decals also fill the padding texels
  let frontier: number[] = [];
  for (let i = 0; i < n; i++) if (valid[i] === 1) frontier.push(i);
  for (let pass = 0; pass < gutter; pass++) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (valid[j]) continue;
        valid[j] = 2;
        prim[j] = prim[i];
        island[j] = island[i];
        joint[j] = joint[i];
        for (let k = 0; k < 3; k++) {
          positions[j * 3 + k] = positions[i * 3 + k];
          normals[j * 3 + k] = normals[i * 3 + k];
        }
        next.push(j);
      }
    }
    frontier = next;
  }
  return { width: W, height: H, positions, normals, valid, prim, island, joint, islandCount: islandBase, islandPrim: Int32Array.from(islandPrim), boundsMin: bmin, boundsMax: bmax };
}

/** Uniform grid over texel positions for radius / nearest queries. */
export class TexelGrid {
  readonly cell: number;
  private readonly cells = new Map<number, number[]>();
  private readonly min: [number, number, number];

  constructor(readonly bake: SurfaceMap, cellSize: number, filter?: (i: number) => boolean) {
    this.cell = Math.max(1e-4, cellSize);
    let mn: [number, number, number] = [Infinity, Infinity, Infinity];
    for (let i = 0; i < bake.valid.length; i++) {
      if (!bake.valid[i]) continue;
      for (let k = 0; k < 3; k++) mn[k] = Math.min(mn[k], bake.positions[i * 3 + k]);
    }
    if (!Number.isFinite(mn[0])) mn = [0, 0, 0];
    this.min = mn;
    for (let i = 0; i < bake.valid.length; i++) {
      if (!bake.valid[i] || (filter && !filter(i))) continue;
      const key = this.key(bake.positions[i * 3], bake.positions[i * 3 + 1], bake.positions[i * 3 + 2]);
      let list = this.cells.get(key);
      if (!list) this.cells.set(key, (list = []));
      list.push(i);
    }
  }

  private coord(v: number, k: number): number {
    return Math.floor((v - this.min[k]) / this.cell);
  }
  private key(x: number, y: number, z: number): number {
    return this.hashKey(this.coord(x, 0), this.coord(y, 1), this.coord(z, 2));
  }
  private hashKey(cx: number, cy: number, cz: number): number {
    return ((cx + 1024) * 2048 + (cy + 1024)) * 2048 + (cz + 1024);
  }

  /** Calls fn(texelIndex, distance) for every texel within radius r of p. */
  query(p: [number, number, number], r: number, fn: (i: number, d: number) => void): void {
    const P = this.bake.positions;
    const c0 = [this.coord(p[0] - r, 0), this.coord(p[1] - r, 1), this.coord(p[2] - r, 2)];
    const c1 = [this.coord(p[0] + r, 0), this.coord(p[1] + r, 1), this.coord(p[2] + r, 2)];
    const r2 = r * r;
    for (let x = c0[0]; x <= c1[0]; x++)
      for (let y = c0[1]; y <= c1[1]; y++)
        for (let z = c0[2]; z <= c1[2]; z++) {
          const list = this.cells.get(this.hashKey(x, y, z));
          if (!list) continue;
          for (const i of list) {
            const dx = P[i * 3] - p[0], dy = P[i * 3 + 1] - p[1], dz = P[i * 3 + 2] - p[2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 <= r2) fn(i, Math.sqrt(d2));
          }
        }
  }

  /** Nearest texel to p (searching outward up to maxR), optionally scored with normal agreement. */
  nearest(p: [number, number, number], maxR: number, normal?: [number, number, number], normalWeight = 0): number {
    let best = -1, bestScore = Infinity;
    const N = this.bake.normals;
    for (let r = this.cell; r <= maxR * 2; r *= 2) {
      this.query(p, r, (i, d) => {
        let s = d;
        if (normal && normalWeight > 0) s += normalWeight * (1 - (N[i * 3] * normal[0] + N[i * 3 + 1] * normal[1] + N[i * 3 + 2] * normal[2]));
        if (s < bestScore) {
          bestScore = s;
          best = i;
        }
      });
      if (best >= 0) return best;
    }
    return best;
  }
}

export interface DabOptions {
  center: [number, number, number];
  radius: number;
  /** 0..1, how much of the radius is fully opaque */
  hardness: number;
  /** 0..1 per dab */
  flow: number;
  color: [number, number, number];
  /** direction from surface towards the camera; texels facing away are skipped */
  viewDir: [number, number, number];
  erase?: boolean;
  /** optional extra visibility test (e.g. depth buffer) */
  visible?: (i: number) => boolean;
  /** restrict to an island or component */
  allow?: (i: number) => boolean;
}

/** Applies one spherical brush dab to a full-texture RGBA buffer. Returns the touched texel rect. */
export function paintDab3D(grid: TexelGrid, buf: PixelBuffer, o: DabOptions): { x: number; y: number; w: number; h: number } | null {
  const N = grid.bake.normals;
  const W = buf.width;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  const hard = Math.max(0, Math.min(0.999, o.hardness));
  grid.query(o.center, o.radius, (i, d) => {
    if (N[i * 3] * o.viewDir[0] + N[i * 3 + 1] * o.viewDir[1] + N[i * 3 + 2] * o.viewDir[2] < 0.05) return;
    if (o.allow && !o.allow(i)) return;
    if (o.visible && !o.visible(i)) return;
    const t = d / o.radius;
    const fall = t <= hard ? 1 : Math.max(0, 1 - (t - hard) / (1 - hard));
    const a = fall * fall * (3 - 2 * fall) * o.flow;
    if (a <= 0) return;
    const p = i * 4;
    const D = buf.data;
    if (o.erase) {
      D[p + 3] = D[p + 3] * (1 - a);
    } else {
      const da = D[p + 3] / 255;
      const oa = a + da * (1 - a);
      for (let k = 0; k < 3; k++) D[p + k] = oa > 0 ? (o.color[k] * a + D[p + k] * da * (1 - a)) / oa : o.color[k];
      D[p + 3] = oa * 255;
    }
    const x = i % W, y = (i / W) | 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  });
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export interface Projector {
  /** centre of the decal on the surface */
  origin: [number, number, number];
  /** unit vectors: right, up, and forward (from camera into the surface) */
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  /** half extents in model units */
  halfWidth: number;
  halfHeight: number;
  /** how far in front/behind the origin texels are accepted */
  depth: number;
}

/**
 * Projects an image onto the surface (planar projection along `forward`), writing into a new
 * full-texture RGBA buffer. Works across UV islands and seams because it is evaluated per texel
 * in 3D.
 */
export function projectDecal(bake: SurfaceMap, image: PixelBuffer, pr: Projector, opts: { allow?: (i: number) => boolean; mirrorX?: boolean } = {}): PixelBuffer {
  const W = bake.width, H = bake.height;
  const out = new Uint8ClampedArray(W * H * 4);
  const P = bake.positions, N = bake.normals;
  const iw = image.width, ih = image.height, id = image.data;
  for (let i = 0; i < W * H; i++) {
    if (!bake.valid[i] || (opts.allow && !opts.allow(i))) continue;
    const dx = P[i * 3] - pr.origin[0], dy = P[i * 3 + 1] - pr.origin[1], dz = P[i * 3 + 2] - pr.origin[2];
    const depth = dx * pr.forward[0] + dy * pr.forward[1] + dz * pr.forward[2];
    if (Math.abs(depth) > pr.depth) continue;
    const facing = -(N[i * 3] * pr.forward[0] + N[i * 3 + 1] * pr.forward[1] + N[i * 3 + 2] * pr.forward[2]);
    if (facing < 0.1) continue;
    let a = (dx * pr.right[0] + dy * pr.right[1] + dz * pr.right[2]) / pr.halfWidth;
    const b = (dx * pr.up[0] + dy * pr.up[1] + dz * pr.up[2]) / pr.halfHeight;
    if (a < -1 || a > 1 || b < -1 || b > 1) continue;
    if (opts.mirrorX) a = -a;
    // bilinear sample
    const fx = ((a + 1) / 2) * iw - 0.5, fy = ((1 - b) / 2) * ih - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    let r = 0, g = 0, bl = 0, al = 0;
    for (const [sx, sy, w] of [[x0, y0, (1 - tx) * (1 - ty)], [x0 + 1, y0, tx * (1 - ty)], [x0, y0 + 1, (1 - tx) * ty], [x0 + 1, y0 + 1, tx * ty]] as const) {
      const cx = Math.max(0, Math.min(iw - 1, sx)), cy = Math.max(0, Math.min(ih - 1, sy));
      const p = (cy * iw + cx) * 4;
      const pa = (id[p + 3] / 255) * w;
      r += id[p] * pa; g += id[p + 1] * pa; bl += id[p + 2] * pa; al += pa;
    }
    if (al <= 0) continue;
    // fade at grazing angles so decals don't smear along edges
    const fade = Math.min(1, (facing - 0.1) / 0.25);
    const o = i * 4;
    out[o] = r / al; out[o + 1] = g / al; out[o + 2] = bl / al; out[o + 3] = al * fade * 255;
  }
  return { width: W, height: H, data: out };
}

export type TransferMode = 'whole' | 'component';

export interface TransferSide {
  bake: SurfaceBake;
  /** component label per joint index (for component mode) */
  jointLabels?: string[];
}

/**
 * Cross-weapon adaptation: re-maps a texture painted for one model onto another model's UV
 * layout by matching surface points in a normalised model space (optionally per component, e.g.
 * magazine→magazine, barrel→barrel), instead of stretching the 2D image.
 */
export function transferTexture(src: TransferSide, srcTex: PixelBuffer, dst: TransferSide, mode: TransferMode = 'component'): { buffer: PixelBuffer; matched: number; fallback: number } {
  const W = dst.bake.width, H = dst.bake.height;
  const out = new Uint8ClampedArray(W * H * 4);
  const label = (side: TransferSide, i: number) => {
    const j = side.bake.joint[i];
    return j >= 0 && side.jointLabels?.[j] ? side.jointLabels[j] : 'Body';
  };
  type Box = { min: number[]; max: number[] };
  const boxes = (side: TransferSide) => {
    const m = new Map<string, Box>();
    const P = side.bake.positions;
    for (let i = 0; i < side.bake.valid.length; i++) {
      if (side.bake.valid[i] !== 1) continue;
      const key = mode === 'component' ? label(side, i) : '*';
      let b = m.get(key);
      if (!b) m.set(key, (b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
      for (let k = 0; k < 3; k++) {
        b.min[k] = Math.min(b.min[k], P[i * 3 + k]);
        b.max[k] = Math.max(b.max[k], P[i * 3 + k]);
      }
    }
    return m;
  };
  const sb = boxes(src), db = boxes(dst);
  const all = (side: TransferSide): Box => {
    const b = { min: [...side.bake.boundsMin], max: [...side.bake.boundsMax] };
    return b;
  };
  const sAll = all(src), dAll = all(dst);
  const diag = Math.hypot(sAll.max[0] - sAll.min[0], sAll.max[1] - sAll.min[1], sAll.max[2] - sAll.min[2]) || 1;
  const grids = new Map<string, TexelGrid>();
  const gridFor = (key: string) => {
    let g = grids.get(key);
    if (!g) {
      g = new TexelGrid(src.bake, diag / 160, key === '*' ? undefined : (i) => label(src, i) === key);
      grids.set(key, g);
    }
    return g;
  };
  let matched = 0, fallback = 0;
  const P = dst.bake.positions, N = dst.bake.normals, S = srcTex.data;
  const mapPoint = (p: number[], from: Box, to: Box): [number, number, number] => {
    const q: number[] = [];
    for (let k = 0; k < 3; k++) {
      const fs = from.max[k] - from.min[k], ts = to.max[k] - to.min[k];
      q.push(fs > 1e-6 ? to.min[k] + ((p[k] - from.min[k]) / fs) * ts : (to.min[k] + to.max[k]) / 2);
    }
    return q as [number, number, number];
  };
  for (let i = 0; i < W * H; i++) {
    if (!dst.bake.valid[i]) continue;
    const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const n: [number, number, number] = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
    let key = mode === 'component' ? label(dst, i) : '*';
    let fromBox = db.get(key), toBox = sb.get(key);
    if (!fromBox || !toBox) {
      key = '*';
      fromBox = dAll;
      toBox = sAll;
      fallback++;
    } else matched++;
    const q = mapPoint(p, fromBox, toBox);
    const j = gridFor(key).nearest(q, diag * 0.25, n, diag * 0.02);
    if (j < 0) continue;
    // source texel index → pixel in source texture (same layout as its bake)
    const sx = j % src.bake.width, sy = (j / src.bake.width) | 0;
    const tx = Math.min(srcTex.width - 1, Math.floor((sx / src.bake.width) * srcTex.width));
    const ty = Math.min(srcTex.height - 1, Math.floor((sy / src.bake.height) * srcTex.height));
    const s = (ty * srcTex.width + tx) * 4, o = i * 4;
    out[o] = S[s]; out[o + 1] = S[s + 1]; out[o + 2] = S[s + 2]; out[o + 3] = S[s + 3];
  }
  return { buffer: { width: W, height: H, data: out }, matched, fallback };
}

/** Extends colour from covered texels into empty ones (edge padding) so mips don't bleed background. */
export function padTexture(buf: PixelBuffer, valid: Uint8Array, passes = 8): PixelBuffer {
  const W = buf.width, H = buf.height;
  const out = new Uint8ClampedArray(buf.data);
  const filled = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) filled[i] = valid[i] ? 1 : 0;
  for (let pass = 0; pass < passes; pass++) {
    const add: number[] = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (filled[i]) continue;
        let r = 0, g = 0, b = 0, a = 0, c = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (!filled[j]) continue;
          r += out[j * 4]; g += out[j * 4 + 1]; b += out[j * 4 + 2]; a += out[j * 4 + 3]; c++;
        }
        if (c) {
          out[i * 4] = r / c; out[i * 4 + 1] = g / c; out[i * 4 + 2] = b / c; out[i * 4 + 3] = a / c;
          add.push(i);
        }
      }
    if (!add.length) break;
    for (const i of add) filled[i] = 1;
  }
  return { width: W, height: H, data: out };
}
