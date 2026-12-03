/**
 * Plain RGBA8 raster used across main process, workers, renderer and tests.
 * Deliberately independent from DOM types so it works in Node and workers.
 */
export interface Raster {
  width: number;
  height: number;
  /** RGBA, row-major, top-left origin, non-premultiplied. */
  data: Uint8ClampedArray;
}

export function createRaster(width: number, height: number, fill?: [number, number, number, number]): Raster {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid raster size ${width}x${height}`);
  }
  if (width * height > 16384 * 16384) throw new Error(`Raster too large: ${width}x${height}`);
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fill[0];
      data[i + 1] = fill[1];
      data[i + 2] = fill[2];
      data[i + 3] = fill[3];
    }
  }
  return { width, height, data };
}

export function cloneRaster(r: Raster): Raster {
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) };
}

export function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function mipCount(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(width, height))) + 1;
}

/** 2x2 box downsample (handles odd/1-pixel dimensions). */
export function downsampleHalf(src: Raster, opts: { gammaCorrect?: boolean; alphaWeighted?: boolean } = {}): Raster {
  const w = Math.max(1, src.width >> 1);
  const h = Math.max(1, src.height >> 1);
  const out = createRaster(w, h);
  const sx = src.width > 1 ? 2 : 1;
  const sy = src.height > 1 ? 2 : 1;
  const toLin = (v: number) => (opts.gammaCorrect ? Math.pow(v / 255, 2.2) : v / 255);
  const toGam = (v: number) => (opts.gammaCorrect ? Math.pow(v, 1 / 2.2) * 255 : v * 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0, wsum = 0, n = 0;
      for (let dy = 0; dy < sy; dy++) {
        for (let dx = 0; dx < sx; dx++) {
          const i = ((y * sy + dy) * src.width + (x * sx + dx)) * 4;
          const al = src.data[i + 3] / 255;
          const wgt = opts.alphaWeighted ? al : 1;
          r += toLin(src.data[i]) * wgt;
          g += toLin(src.data[i + 1]) * wgt;
          b += toLin(src.data[i + 2]) * wgt;
          a += al;
          wsum += wgt;
          n++;
        }
      }
      const o = (y * w + x) * 4;
      if (wsum > 0) {
        out.data[o] = Math.round(toGam(r / wsum));
        out.data[o + 1] = Math.round(toGam(g / wsum));
        out.data[o + 2] = Math.round(toGam(b / wsum));
      } else {
        // fully transparent: fall back to plain average so colours stay defined
        let rr = 0, gg = 0, bb = 0;
        for (let dy = 0; dy < sy; dy++)
          for (let dx = 0; dx < sx; dx++) {
            const i = ((y * sy + dy) * src.width + (x * sx + dx)) * 4;
            rr += src.data[i]; gg += src.data[i + 1]; bb += src.data[i + 2];
          }
        out.data[o] = Math.round(rr / n);
        out.data[o + 1] = Math.round(gg / n);
        out.data[o + 2] = Math.round(bb / n);
      }
      out.data[o + 3] = Math.round((a / n) * 255);
    }
  }
  return out;
}

/** Full mip chain, largest first, down to 1x1. */
export function buildMipChain(src: Raster, opts: { gammaCorrect?: boolean; alphaWeighted?: boolean; maxLevels?: number } = {}): Raster[] {
  const levels = [src];
  const max = opts.maxLevels ?? 64;
  let cur = src;
  while ((cur.width > 1 || cur.height > 1) && levels.length < max) {
    cur = downsampleHalf(cur, opts);
    levels.push(cur);
  }
  return levels;
}

/** Bilinear resample (used for import and export resizing). Supports downscale via pre-box-filter. */
export function resizeRaster(src: Raster, width: number, height: number): Raster {
  if (width === src.width && height === src.height) return cloneRaster(src);
  let cur = src;
  // pre-reduce with box filter while more than 2x too large (prevents aliasing)
  while (cur.width >= width * 2 && cur.height >= height * 2) cur = downsampleHalf(cur);
  const out = createRaster(width, height);
  const sxr = cur.width / width;
  const syr = cur.height / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, (y + 0.5) * syr - 0.5);
    const y0 = Math.min(cur.height - 1, Math.floor(fy));
    const y1 = Math.min(cur.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, (x + 0.5) * sxr - 0.5);
      const x0 = Math.min(cur.width - 1, Math.floor(fx));
      const x1 = Math.min(cur.width - 1, x0 + 1);
      const tx = fx - x0;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        const a = cur.data[(y0 * cur.width + x0) * 4 + c];
        const b = cur.data[(y0 * cur.width + x1) * 4 + c];
        const cc = cur.data[(y1 * cur.width + x0) * 4 + c];
        const d = cur.data[(y1 * cur.width + x1) * 4 + c];
        out.data[o + c] = Math.round((a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty);
      }
    }
  }
  return out;
}

export function flipVertical(src: Raster): Raster {
  const out = createRaster(src.width, src.height);
  const row = src.width * 4;
  for (let y = 0; y < src.height; y++) {
    out.data.set(src.data.subarray(y * row, (y + 1) * row), (src.height - 1 - y) * row);
  }
  return out;
}

export function hasTransparency(r: Raster, threshold = 255): boolean {
  for (let i = 3; i < r.data.length; i += 4) if (r.data[i] < threshold) return true;
  return false;
}

export function hasPartialAlpha(r: Raster): boolean {
  for (let i = 3; i < r.data.length; i += 4) {
    const a = r.data[i];
    if (a !== 0 && a !== 255) return true;
  }
  return false;
}

/** Mean absolute error per channel between two rasters of equal size. */
export function rasterError(a: Raster, b: Raster): { rgb: number; alpha: number; maxRgb: number } {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Size mismatch');
  let rgb = 0, alpha = 0, maxRgb = 0;
  const n = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c]);
      rgb += d;
      if (d > maxRgb) maxRgb = d;
    }
    alpha += Math.abs(a.data[i + 3] - b.data[i + 3]);
  }
  return { rgb: rgb / (n * 3), alpha: alpha / n, maxRgb };
}

/**
 * Edge padding ("dilation"): grows coloured texels marked in `coverage` into
 * uncovered texels so mipmaps and bilinear filtering never pull in garbage
 * across UV seams. Iterates `passes` times (each pass grows one texel).
 */
export function dilate(src: Raster, coverage: Uint8Array, passes: number): Raster {
  const out = cloneRaster(src);
  const w = src.width, h = src.height;
  let cov = new Uint8Array(coverage);
  for (let p = 0; p < passes; p++) {
    const next = new Uint8Array(cov);
    let grew = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cov[i]) continue;
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w || (dx === 0 && dy === 0)) continue;
            const j = yy * w + xx;
            if (!cov[j]) continue;
            r += out.data[j * 4]; g += out.data[j * 4 + 1]; b += out.data[j * 4 + 2]; a += out.data[j * 4 + 3];
            n++;
          }
        }
        if (n) {
          out.data[i * 4] = r / n; out.data[i * 4 + 1] = g / n; out.data[i * 4 + 2] = b / n; out.data[i * 4 + 3] = a / n;
          next[i] = 1;
          grew++;
        }
      }
    }
    cov = next;
    if (!grew) break;
  }
  return out;
}

/** Swap R and B in place (RGBA <-> BGRA). */
export function swapRB(data: Uint8Array | Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const t = data[i];
    data[i] = data[i + 2];
    data[i + 2] = t;
  }
}
