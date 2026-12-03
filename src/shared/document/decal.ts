/**
 * 2D decal rendering (logos, emblems, text images placed in texture space). The source image
 * is kept separately so position/scale/rotation/mirroring/tiling/tint/outline stay editable.
 * Projection from the 3D view is handled by mesh/surface.ts (projectDecal).
 */
import type { DecalSpec, Rect } from './model';
import { parseColor } from './model';
import type { PixelBuffer } from './composite';
import { distanceTransform } from './effects';

export function decalExtent(spec: DecalSpec): Rect {
  const w = spec.sourceSize[0] * spec.scale, h = spec.sourceSize[1] * spec.scale;
  const r = (spec.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const bw = w * c + h * s, bh = w * s + h * c;
  const pad = (spec.outline?.width ?? 0) + 2;
  return { x: Math.floor(spec.x - bw / 2 - pad), y: Math.floor(spec.y - bh / 2 - pad), w: Math.ceil(bw + pad * 2) + 1, h: Math.ceil(bh + pad * 2) + 1 };
}

export function renderDecal(spec: DecalSpec, source: PixelBuffer, W: number, H: number): { bounds: Rect; buffer: PixelBuffer } {
  const doc = { x: 0, y: 0, w: W, h: H };
  let rect = spec.repeat.enabled ? doc : decalExtent(spec);
  // clip to the document
  const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
  const x1 = Math.min(W, rect.x + rect.w), y1 = Math.min(H, rect.y + rect.h);
  if (x1 <= x0 || y1 <= y0) return { bounds: { x: 0, y: 0, w: 1, h: 1 }, buffer: { width: 1, height: 1, data: new Uint8ClampedArray(4) } };
  rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const out = new Uint8ClampedArray(rect.w * rect.h * 4);
  const sw = source.width, sh = source.height, sd = source.data;
  const scale = Math.max(1e-4, spec.scale);
  const rad = (-spec.rotation * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const tileW = sw * scale + (spec.repeat.enabled ? spec.repeat.spacingX : 0);
  const tileH = sh * scale + (spec.repeat.enabled ? spec.repeat.spacingY : 0);
  const tint = spec.tint ? parseColor(spec.tint) : null;
  const ta = spec.tintAmount;
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) {
      // document → decal local (unrotated, unscaled, centred)
      const dx = rect.x + x + 0.5 - spec.x, dy = rect.y + y + 0.5 - spec.y;
      let lx = dx * cos - dy * sin, ly = dx * sin + dy * cos;
      if (spec.repeat.enabled) {
        lx = ((((lx + tileW / 2) % tileW) + tileW) % tileW) - tileW / 2;
        ly = ((((ly + tileH / 2) % tileH) + tileH) % tileH) - tileH / 2;
      }
      let u = lx / scale + sw / 2, v = ly / scale + sh / 2;
      if (spec.mirrorX) u = sw - u;
      if (spec.mirrorY) v = sh - v;
      const fx = u - 0.5, fy = v - 0.5;
      if (fx < -1 || fy < -1 || fx > sw || fy > sh) continue;
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      let r = 0, g = 0, b = 0, a = 0;
      const tap = (sx: number, sy: number, w: number) => {
        if (sx < 0 || sy < 0 || sx >= sw || sy >= sh || w <= 0) return;
        const p = (sy * sw + sx) * 4;
        const pa = sd[p + 3] * w;
        r += sd[p] * pa; g += sd[p + 1] * pa; b += sd[p + 2] * pa; a += pa;
      };
      tap(ix, iy, (1 - tx) * (1 - ty)); tap(ix + 1, iy, tx * (1 - ty)); tap(ix, iy + 1, (1 - tx) * ty); tap(ix + 1, iy + 1, tx * ty);
      if (a <= 0) continue;
      r /= a; g /= a; b /= a;
      if (tint && ta > 0) {
        const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        r += (tint[0] * l - r) * ta; g += (tint[1] * l - g) * ta; b += (tint[2] * l - b) * ta;
      }
      const o = (y * rect.w + x) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  }
  if (spec.outline && spec.outline.width > 0) {
    const n = rect.w * rect.h;
    const d = distanceTransform(rect.w, rect.h, (i) => out[i * 4 + 3] >= 128);
    const [orr, og, ob] = parseColor(spec.outline.color);
    const wdt = spec.outline.width;
    for (let i = 0; i < n; i++) {
      const cov = Math.max(0, Math.min(1, wdt + 1 - d[i]));
      if (cov <= 0) continue;
      const p = i * 4;
      const fa = out[p + 3] / 255;
      // outline goes under the decal
      const oa = fa + cov * (1 - fa);
      if (oa <= 0) continue;
      out[p] = (out[p] * fa + orr * cov * (1 - fa)) / oa;
      out[p + 1] = (out[p + 1] * fa + og * cov * (1 - fa)) / oa;
      out[p + 2] = (out[p + 2] * fa + ob * cov * (1 - fa)) / oa;
      out[p + 3] = oa * 255;
    }
  }
  return { bounds: rect, buffer: { width: rect.w, height: rect.h, data: out } };
}
