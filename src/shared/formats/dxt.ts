/**
 * Block compression (S3TC / BCn) encoder and decoder.
 *
 * Decoding follows the D3D9 reference behaviour that IW4 relies on:
 *  - BC1 (DXT1): 4-colour mode when c0 > c1, otherwise 3-colour + transparent black.
 *  - BC2 (DXT3): explicit 4-bit alpha + BC1 colour (always 4-colour mode).
 *  - BC3 (DXT5): interpolated 8-bit alpha + BC1 colour (always 4-colour mode).
 *  - BC4/BC5 (ATI1/ATI2): decoded for import only.
 *
 * The encoder is a principal-component range fit with least-squares endpoint
 * refinement (the same approach as the public domain stb_dxt), including the
 * optimal single-colour tables. It is deterministic so exports are reproducible.
 */

export type BlockFormat = 'DXT1' | 'DXT3' | 'DXT5' | 'BC4' | 'BC5';

export function blockBytes(format: BlockFormat): number {
  return format === 'DXT1' || format === 'BC4' ? 8 : 16;
}

export function compressedSize(format: BlockFormat, width: number, height: number): number {
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  return bw * bh * blockBytes(format);
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

function unpack565(c: number, out: number[], o: number): void {
  const r = (c >> 11) & 31;
  const g = (c >> 5) & 63;
  const b = c & 31;
  out[o] = (r << 3) | (r >> 2);
  out[o + 1] = (g << 2) | (g >> 4);
  out[o + 2] = (b << 3) | (b >> 2);
}

function decodeColorBlock(
  src: Uint8Array,
  off: number,
  dst: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  bx: number,
  by: number,
  allowThreeColor: boolean,
  writeAlpha: boolean,
): void {
  const c0 = src[off] | (src[off + 1] << 8);
  const c1 = src[off + 2] | (src[off + 3] << 8);
  const pal: number[] = new Array(16).fill(0);
  unpack565(c0, pal, 0);
  unpack565(c1, pal, 4);
  pal[3] = 255;
  pal[7] = 255;
  if (c0 > c1 || !allowThreeColor) {
    for (let i = 0; i < 3; i++) {
      pal[8 + i] = ((2 * pal[i] + pal[4 + i]) / 3) | 0;
      pal[12 + i] = ((pal[i] + 2 * pal[4 + i]) / 3) | 0;
    }
    pal[11] = 255;
    pal[15] = 255;
  } else {
    for (let i = 0; i < 3; i++) {
      pal[8 + i] = ((pal[i] + pal[4 + i]) / 2) | 0;
      pal[12 + i] = 0;
    }
    pal[11] = 255;
    pal[15] = 0;
  }
  const bits = src[off + 4] | (src[off + 5] << 8) | (src[off + 6] << 16) | (src[off + 7] << 24);
  for (let py = 0; py < 4; py++) {
    const y = by * 4 + py;
    if (y >= height) break;
    for (let px = 0; px < 4; px++) {
      const x = bx * 4 + px;
      if (x >= width) continue;
      const idx = (bits >>> (2 * (py * 4 + px))) & 3;
      const d = (y * width + x) * 4;
      dst[d] = pal[idx * 4];
      dst[d + 1] = pal[idx * 4 + 1];
      dst[d + 2] = pal[idx * 4 + 2];
      if (writeAlpha) dst[d + 3] = pal[idx * 4 + 3];
    }
  }
}

function alphaPalette(a0: number, a1: number, out: number[]): void {
  out[0] = a0;
  out[1] = a1;
  if (a0 > a1) {
    for (let i = 1; i < 7; i++) out[i + 1] = (((7 - i) * a0 + i * a1) / 7) | 0;
  } else {
    for (let i = 1; i < 5; i++) out[i + 1] = (((5 - i) * a0 + i * a1) / 5) | 0;
    out[6] = 0;
    out[7] = 255;
  }
}

function decodeAlphaBlock(
  src: Uint8Array,
  off: number,
  dst: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  bx: number,
  by: number,
  channel: number,
): void {
  const pal: number[] = new Array(8).fill(0);
  alphaPalette(src[off], src[off + 1], pal);
  // 48 bits of 3-bit indices
  let lo = src[off + 2] | (src[off + 3] << 8) | (src[off + 4] << 16);
  let hi = src[off + 5] | (src[off + 6] << 8) | (src[off + 7] << 16);
  for (let i = 0; i < 16; i++) {
    let idx: number;
    if (i < 8) {
      idx = lo & 7;
      lo >>>= 3;
    } else {
      idx = hi & 7;
      hi >>>= 3;
    }
    const x = bx * 4 + (i & 3);
    const y = by * 4 + (i >> 2);
    if (x < width && y < height) dst[(y * width + x) * 4 + channel] = pal[idx];
  }
}

/** Decode a BCn surface into RGBA8. */
export function decodeBlocks(format: BlockFormat, src: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  const bb = blockBytes(format);
  const need = bw * bh * bb;
  if (src.length < need) throw new Error(`Truncated ${format} data: need ${need} bytes, have ${src.length}`);
  let off = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      switch (format) {
        case 'DXT1':
          decodeColorBlock(src, off, out, width, height, bx, by, true, true);
          break;
        case 'DXT3': {
          for (let i = 0; i < 16; i++) {
            const byte = src[off + (i >> 1)];
            const a4 = i & 1 ? byte >> 4 : byte & 15;
            const x = bx * 4 + (i & 3);
            const y = by * 4 + (i >> 2);
            if (x < width && y < height) out[(y * width + x) * 4 + 3] = a4 * 17;
          }
          decodeColorBlock(src, off + 8, out, width, height, bx, by, false, false);
          break;
        }
        case 'DXT5':
          decodeAlphaBlock(src, off, out, width, height, bx, by, 3);
          decodeColorBlock(src, off + 8, out, width, height, bx, by, false, false);
          break;
        case 'BC4':
          decodeAlphaBlock(src, off, out, width, height, bx, by, 0);
          for (let py = 0; py < 4; py++)
            for (let px = 0; px < 4; px++) {
              const x = bx * 4 + px;
              const y = by * 4 + py;
              if (x < width && y < height) {
                const d = (y * width + x) * 4;
                out[d + 1] = out[d];
                out[d + 2] = out[d];
                out[d + 3] = 255;
              }
            }
          break;
        case 'BC5':
          decodeAlphaBlock(src, off, out, width, height, bx, by, 0);
          decodeAlphaBlock(src, off + 8, out, width, height, bx, by, 1);
          for (let py = 0; py < 4; py++)
            for (let px = 0; px < 4; px++) {
              const x = bx * 4 + px;
              const y = by * 4 + py;
              if (x < width && y < height) {
                const d = (y * width + x) * 4;
                // Reconstruct Z for tangent-space normals
                const nx = out[d] / 127.5 - 1;
                const ny = out[d + 1] / 127.5 - 1;
                const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
                out[d + 2] = Math.round((nz * 0.5 + 0.5) * 255);
                out[d + 3] = 255;
              }
            }
          break;
      }
      off += bb;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

const expand5 = new Uint8Array(32);
const expand6 = new Uint8Array(64);
for (let i = 0; i < 32; i++) expand5[i] = (i << 3) | (i >> 2);
for (let i = 0; i < 64; i++) expand6[i] = (i << 2) | (i >> 4);

/** Optimal endpoint pairs for single colours (stb_dxt "omatch" tables). */
const omatch5 = new Uint8Array(512);
const omatch6 = new Uint8Array(512);
function prepareOptTable(table: Uint8Array, expand: Uint8Array, size: number): void {
  for (let i = 0; i < 256; i++) {
    let bestErr = 256;
    for (let mn = 0; mn < size; mn++) {
      for (let mx = 0; mx < size; mx++) {
        const mine = expand[mn];
        const maxe = expand[mx];
        let err = Math.abs((((maxe * 2 + mine) / 3) | 0) - i);
        // DX10 allows 3% interpolation error: penalise wide endpoint spans (integer maths as in stb_dxt)
        err += ((Math.abs(maxe - mine) * 3) / 100) | 0;
        if (err < bestErr) {
          table[i * 2] = mx;
          table[i * 2 + 1] = mn;
          bestErr = err;
        }
      }
    }
  }
}
prepareOptTable(omatch5, expand5, 32);
prepareOptTable(omatch6, expand6, 64);

function as565(r: number, g: number, b: number): number {
  return ((mul8bit(r, 31) << 11) | (mul8bit(g, 63) << 5) | mul8bit(b, 31)) >>> 0;
}
function mul8bit(a: number, b: number): number {
  const t = a * b + 128;
  return (t + (t >> 8)) >> 8;
}

function evalColors(c0: number, c1: number, out: Int32Array): void {
  const r0 = expand5[(c0 >> 11) & 31], g0 = expand6[(c0 >> 5) & 63], b0 = expand5[c0 & 31];
  const r1 = expand5[(c1 >> 11) & 31], g1 = expand6[(c1 >> 5) & 63], b1 = expand5[c1 & 31];
  out[0] = r0; out[1] = g0; out[2] = b0;
  out[4] = r1; out[5] = g1; out[6] = b1;
  out[8] = ((2 * r0 + r1) / 3) | 0; out[9] = ((2 * g0 + g1) / 3) | 0; out[10] = ((2 * b0 + b1) / 3) | 0;
  out[12] = ((r0 + 2 * r1) / 3) | 0; out[13] = ((g0 + 2 * g1) / 3) | 0; out[14] = ((b0 + 2 * b1) / 3) | 0;
}

/** Index selection: returns the 32-bit index mask for 4-colour mode. */
function matchColorsBlock(block: Uint8Array, color: Int32Array): number {
  let mask = 0;
  const dirr = color[0] - color[4];
  const dirg = color[1] - color[5];
  const dirb = color[2] - color[6];
  const dots = new Int32Array(16);
  for (let i = 0; i < 16; i++) dots[i] = block[i * 4] * dirr + block[i * 4 + 1] * dirg + block[i * 4 + 2] * dirb;
  const stops = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) stops[i] = color[i * 4] * dirr + color[i * 4 + 1] * dirg + color[i * 4 + 2] * dirb;
  // stops order along the line: c0(0), c2(2), c3(3), c1(1)
  const c0Point = stops[1] + stops[3];
  const halfPoint = stops[3] + stops[2];
  const c3Point = stops[2] + stops[0];
  for (let i = 15; i >= 0; i--) {
    const dot = dots[i] * 2;
    mask <<= 2;
    if (dot < halfPoint) mask |= dot < c0Point ? 1 : 3;
    else mask |= dot < c3Point ? 2 : 0;
  }
  return mask >>> 0;
}

function optimizeColorsBlock(block: Uint8Array): [number, number] {
  const nIterPower = 4;
  const mu = [0, 0, 0];
  const mn = [255, 255, 255];
  const mx = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    let muv = 0, minv = 255, maxv = 0;
    for (let i = 0; i < 16; i++) {
      const v = block[i * 4 + ch];
      muv += v;
      if (v < minv) minv = v;
      if (v > maxv) maxv = v;
    }
    mu[ch] = (muv + 8) >> 4;
    mn[ch] = minv;
    mx[ch] = maxv;
  }
  const cov = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 16; i++) {
    const r = block[i * 4] - mu[0];
    const g = block[i * 4 + 1] - mu[1];
    const b = block[i * 4 + 2] - mu[2];
    cov[0] += r * r; cov[1] += r * g; cov[2] += r * b;
    cov[3] += g * g; cov[4] += g * b; cov[5] += b * b;
  }
  const covf = cov.map((c) => c / 255);
  let vfr = mx[0] - mn[0];
  let vfg = mx[1] - mn[1];
  let vfb = mx[2] - mn[2];
  for (let iter = 0; iter < nIterPower; iter++) {
    const r = vfr * covf[0] + vfg * covf[1] + vfb * covf[2];
    const g = vfr * covf[1] + vfg * covf[3] + vfb * covf[4];
    const b = vfr * covf[2] + vfg * covf[4] + vfb * covf[5];
    vfr = r; vfg = g; vfb = b;
  }
  let magn = Math.max(Math.abs(vfr), Math.abs(vfg), Math.abs(vfb));
  let vr: number, vg: number, vb: number;
  if (magn < 4) {
    vr = 299; vg = 587; vb = 114; // luminance
  } else {
    magn = 512 / magn;
    vr = (vfr * magn) | 0;
    vg = (vfg * magn) | 0;
    vb = (vfb * magn) | 0;
  }
  let mind = 0x7fffffff, maxd = -0x7fffffff;
  let minp = 0, maxp = 0;
  for (let i = 0; i < 16; i++) {
    const dot = block[i * 4] * vr + block[i * 4 + 1] * vg + block[i * 4 + 2] * vb;
    if (dot < mind) { mind = dot; minp = i; }
    if (dot > maxd) { maxd = dot; maxp = i; }
  }
  const max16 = as565(block[maxp * 4], block[maxp * 4 + 1], block[maxp * 4 + 2]);
  const min16 = as565(block[minp * 4], block[minp * 4 + 1], block[minp * 4 + 2]);
  return [max16, min16];
}

function stbSclamp(y: number, p0: number, p1: number): number {
  const x = y | 0;
  if (x < p0) return p0;
  if (x > p1) return p1;
  return x;
}

/** Least-squares endpoint refinement; returns [max16, min16, changed]. */
function refineBlock(block: Uint8Array, mask: number, pmax: number, pmin: number): [number, number, boolean] {
  const w1Tab = [3, 0, 2, 1];
  const prods = [0x090000, 0x000900, 0x040102, 0x010402];
  let akku = 0;
  let max16: number, min16: number;
  let At1r = 0, At1g = 0, At1b = 0, At2r = 0, At2g = 0, At2b = 0;
  let cm = mask;
  if ((mask ^ (mask << 2)) >>> 0 < 4) {
    // all pixels have the same index → use average colour
    let r = 8, g = 8, b = 8;
    for (let i = 0; i < 16; i++) { r += block[i * 4]; g += block[i * 4 + 1]; b += block[i * 4 + 2]; }
    r >>= 4; g >>= 4; b >>= 4;
    max16 = (omatch5[r * 2] << 11) | (omatch6[g * 2] << 5) | omatch5[b * 2];
    min16 = (omatch5[r * 2 + 1] << 11) | (omatch6[g * 2 + 1] << 5) | omatch5[b * 2 + 1];
  } else {
    for (let i = 0; i < 16; i++, cm >>>= 2) {
      const step = cm & 3;
      const w1 = w1Tab[step];
      const r = block[i * 4], g = block[i * 4 + 1], b = block[i * 4 + 2];
      akku += prods[step];
      At1r += w1 * r; At1g += w1 * g; At1b += w1 * b;
      At2r += r; At2g += g; At2b += b;
    }
    At2r = 3 * At2r - At1r;
    At2g = 3 * At2g - At1g;
    At2b = 3 * At2b - At1b;
    const xx = akku >> 16;
    const yy = (akku >> 8) & 0xff;
    const xy = akku & 0xff;
    const denom = xx * yy - xy * xy;
    if (denom === 0) return [pmax, pmin, false];
    const fr = (3 * 31) / 255 / denom;
    const fg = (fr * 63) / 31;
    max16 = (stbSclamp((At1r * yy - At2r * xy) * fr + 0.5, 0, 31) << 11) |
      (stbSclamp((At1g * yy - At2g * xy) * fg + 0.5, 0, 63) << 5) |
      stbSclamp((At1b * yy - At2b * xy) * fr + 0.5, 0, 31);
    min16 = (stbSclamp((At2r * xx - At1r * xy) * fr + 0.5, 0, 31) << 11) |
      (stbSclamp((At2g * xx - At1g * xy) * fg + 0.5, 0, 63) << 5) |
      stbSclamp((At2b * xx - At1b * xy) * fr + 0.5, 0, 31);
  }
  return [max16, min16, pmin !== min16 || pmax !== max16];
}

const colorScratch = new Int32Array(16);

/** Encode a 4x4 RGBA block (64 bytes) into 8 bytes of BC1 colour data (4-colour mode). */
function compressColorBlock(dst: Uint8Array, off: number, block: Uint8Array): void {
  let max16: number, min16: number, mask: number;
  // Single-colour check
  let same = true;
  for (let i = 1; i < 16 && same; i++) {
    if (block[i * 4] !== block[0] || block[i * 4 + 1] !== block[1] || block[i * 4 + 2] !== block[2]) same = false;
  }
  if (same) {
    const r = block[0], g = block[1], b = block[2];
    mask = 0xaaaaaaaa;
    max16 = (omatch5[r * 2] << 11) | (omatch6[g * 2] << 5) | omatch5[b * 2];
    min16 = (omatch5[r * 2 + 1] << 11) | (omatch6[g * 2 + 1] << 5) | omatch5[b * 2 + 1];
  } else {
    [max16, min16] = optimizeColorsBlock(block);
    if (max16 !== min16) {
      evalColors(max16, min16, colorScratch);
      mask = matchColorsBlock(block, colorScratch);
    } else mask = 0;
    for (let it = 0; it < 2; it++) {
      const lastmask = mask;
      const [nmax, nmin, changed] = refineBlock(block, mask, max16, min16);
      max16 = nmax; min16 = nmin;
      if (changed) {
        if (max16 !== min16) {
          evalColors(max16, min16, colorScratch);
          mask = matchColorsBlock(block, colorScratch);
        } else {
          mask = 0;
          break;
        }
      }
      if (mask === lastmask) break;
    }
  }
  if (max16 < min16) {
    const t = min16; min16 = max16; max16 = t;
    mask ^= 0x55555555;
  }
  dst[off] = max16 & 0xff;
  dst[off + 1] = max16 >> 8;
  dst[off + 2] = min16 & 0xff;
  dst[off + 3] = min16 >> 8;
  dst[off + 4] = mask & 0xff;
  dst[off + 5] = (mask >>> 8) & 0xff;
  dst[off + 6] = (mask >>> 16) & 0xff;
  dst[off + 7] = (mask >>> 24) & 0xff;
}

/** BC1 with 1-bit alpha: 3-colour mode, index 3 = transparent black. */
function compressColorBlockPunchThrough(dst: Uint8Array, off: number, block: Uint8Array): void {
  // fit endpoints using opaque pixels only
  const opaque: number[] = [];
  for (let i = 0; i < 16; i++) if (block[i * 4 + 3] >= 128) opaque.push(i);
  if (opaque.length === 0) {
    dst.fill(0, off, off + 4);
    dst[off + 4] = 0xff; dst[off + 5] = 0xff; dst[off + 6] = 0xff; dst[off + 7] = 0xff;
    return;
  }
  let minr = 255, ming = 255, minb = 255, maxr = 0, maxg = 0, maxb = 0;
  for (const i of opaque) {
    const r = block[i * 4], g = block[i * 4 + 1], b = block[i * 4 + 2];
    minr = Math.min(minr, r); ming = Math.min(ming, g); minb = Math.min(minb, b);
    maxr = Math.max(maxr, r); maxg = Math.max(maxg, g); maxb = Math.max(maxb, b);
  }
  let c0 = as565(minr, ming, minb);
  let c1 = as565(maxr, maxg, maxb);
  if (c0 > c1) { const t = c0; c0 = c1; c1 = t; }
  const pal = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const tmp: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  unpack565(c0, tmp, 0);
  unpack565(c1, tmp, 4);
  pal[0] = tmp[0]; pal[1] = tmp[1]; pal[2] = tmp[2];
  pal[3] = tmp[4]; pal[4] = tmp[5]; pal[5] = tmp[6];
  pal[6] = (tmp[0] + tmp[4]) >> 1; pal[7] = (tmp[1] + tmp[5]) >> 1; pal[8] = (tmp[2] + tmp[6]) >> 1;
  let mask = 0;
  for (let i = 15; i >= 0; i--) {
    mask <<= 2;
    if (block[i * 4 + 3] < 128) { mask |= 3; continue; }
    let best = 0, bestErr = Infinity;
    for (let k = 0; k < 3; k++) {
      const dr = block[i * 4] - pal[k * 3], dg = block[i * 4 + 1] - pal[k * 3 + 1], db = block[i * 4 + 2] - pal[k * 3 + 2];
      const e = dr * dr + dg * dg + db * db;
      if (e < bestErr) { bestErr = e; best = k; }
    }
    mask |= best; // 0=c0, 1=c1, 2=mid
  }
  dst[off] = c0 & 0xff; dst[off + 1] = c0 >> 8;
  dst[off + 2] = c1 & 0xff; dst[off + 3] = c1 >> 8;
  dst[off + 4] = mask & 0xff; dst[off + 5] = (mask >>> 8) & 0xff;
  dst[off + 6] = (mask >>> 16) & 0xff; dst[off + 7] = (mask >>> 24) & 0xff;
}

/** Encode one channel of a block with the BC3/BC4 interpolated alpha scheme. */
function compressAlphaBlock(dst: Uint8Array, off: number, block: Uint8Array, channel: number): void {
  let mn = 255, mx = 0;
  for (let i = 0; i < 16; i++) {
    const a = block[i * 4 + channel];
    if (a < mn) mn = a;
    if (a > mx) mx = a;
  }
  const pal = new Array<number>(8);
  const tryMode = (a0: number, a1: number): { err: number; idx: number[] } => {
    alphaPalette(a0, a1, pal);
    let err = 0;
    const idx: number[] = new Array(16);
    for (let i = 0; i < 16; i++) {
      const a = block[i * 4 + channel];
      let best = 0, be = 1e9;
      for (let k = 0; k < 8; k++) {
        const e = Math.abs(pal[k] - a);
        if (e < be) { be = e; best = k; }
      }
      idx[i] = best;
      err += be * be;
    }
    return { err, idx };
  };
  let a0 = mx, a1 = mn;
  let res = tryMode(mx, mn === mx ? mn : mn);
  if (mx === mn) {
    a0 = mx; a1 = mn;
    res = { err: 0, idx: new Array(16).fill(0) };
  } else {
    // 6-value mode using only non-extreme values, with explicit 0/255
    let mn2 = 255, mx2 = 0;
    for (let i = 0; i < 16; i++) {
      const a = block[i * 4 + channel];
      if (a !== 0 && a !== 255) { mn2 = Math.min(mn2, a); mx2 = Math.max(mx2, a); }
    }
    if (mn2 <= mx2 && (mn === 0 || mx === 255)) {
      const alt = tryMode(mn2, mx2 === mn2 ? mx2 : mx2);
      if (mn2 <= mx2 && alt.err < res.err) {
        res = alt;
        a0 = mn2; a1 = mx2;
      }
    }
  }
  dst[off] = a0;
  dst[off + 1] = a1;
  let bits = 0n;
  for (let i = 15; i >= 0; i--) bits = (bits << 3n) | BigInt(res.idx[i]);
  for (let k = 0; k < 6; k++) dst[off + 2 + k] = Number((bits >> BigInt(8 * k)) & 0xffn);
}

function fetchBlock(src: Uint8Array | Uint8ClampedArray, width: number, height: number, bx: number, by: number, block: Uint8Array): void {
  for (let py = 0; py < 4; py++) {
    const y = Math.min(by * 4 + py, height - 1);
    for (let px = 0; px < 4; px++) {
      const x = Math.min(bx * 4 + px, width - 1);
      const s = (y * width + x) * 4;
      const d = (py * 4 + px) * 4;
      block[d] = src[s];
      block[d + 1] = src[s + 1];
      block[d + 2] = src[s + 2];
      block[d + 3] = src[s + 3];
    }
  }
}

/** Encode an RGBA8 surface into BCn blocks. */
export function encodeBlocks(format: BlockFormat, rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  const bb = blockBytes(format);
  const out = new Uint8Array(bw * bh * bb);
  const block = new Uint8Array(64);
  let off = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      fetchBlock(rgba, width, height, bx, by, block);
      switch (format) {
        case 'DXT1': {
          let hasAlpha = false;
          for (let i = 0; i < 16; i++) if (block[i * 4 + 3] < 128) { hasAlpha = true; break; }
          if (hasAlpha) compressColorBlockPunchThrough(out, off, block);
          else compressColorBlock(out, off, block);
          break;
        }
        case 'DXT3': {
          for (let i = 0; i < 8; i++) {
            const a0 = (block[(i * 2) * 4 + 3] + 8) / 17 | 0;
            const a1 = (block[(i * 2 + 1) * 4 + 3] + 8) / 17 | 0;
            out[off + i] = (Math.min(15, a0)) | (Math.min(15, a1) << 4);
          }
          compressColorBlock(out, off + 8, block);
          break;
        }
        case 'DXT5':
          compressAlphaBlock(out, off, block, 3);
          compressColorBlock(out, off + 8, block);
          break;
        case 'BC4':
          compressAlphaBlock(out, off, block, 0);
          break;
        case 'BC5':
          compressAlphaBlock(out, off, block, 0);
          compressAlphaBlock(out, off + 8, block, 1);
          break;
      }
      off += bb;
    }
  }
  return out;
}
