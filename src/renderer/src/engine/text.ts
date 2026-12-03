/**
 * Rasterisation of live text and vector shape layers (re-run whenever their settings change,
 * so they stay editable; the cached pixels are what the compositor and exporters use).
 */
import type { PixelBuffer } from '@shared/document/composite';
import type { Rect, ShapeSpec, TextSpec } from '@shared/document/model';
import { rectIntersect } from '@shared/document/model';

function canvas(w: number, h: number): OffscreenCanvasRenderingContext2D {
  const c = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  return c.getContext('2d', { willReadFrequently: true })!;
}

function crop(ctx: OffscreenCanvasRenderingContext2D, origin: { x: number; y: number }, W: number, H: number): { bounds: Rect; buffer: PixelBuffer } {
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const full = { x: origin.x, y: origin.y, w: cw, h: ch };
  const vis = rectIntersect(full, { x: 0, y: 0, w: W, h: H }) ?? { x: 0, y: 0, w: 1, h: 1 };
  const img = ctx.getImageData(vis.x - origin.x, vis.y - origin.y, vis.w, vis.h);
  return { bounds: vis, buffer: { width: vis.w, height: vis.h, data: img.data } };
}

export function fontString(t: Pick<TextSpec, 'italic' | 'weight' | 'size' | 'font'>): string {
  const family = /[^\w\s-]/.test(t.font) ? 'sans-serif' : `"${t.font}", "Segoe UI", sans-serif`;
  return `${t.italic ? 'italic ' : ''}${Math.round(t.weight)} ${Math.max(1, t.size)}px ${family}`;
}

/** Text layer pixels. (x, y) is the anchor (left/centre/right by `align`, at the first baseline's top). */
export function rasterizeText(t: TextSpec, W: number, H: number): { bounds: Rect; buffer: PixelBuffer } {
  const lines = t.text.split('\n');
  const probe = canvas(4, 4);
  probe.font = fontString(t);
  (probe as unknown as { letterSpacing: string }).letterSpacing = `${t.letterSpacing}px`;
  const lineH = t.size * 1.2;
  const widths = lines.map((l) => probe.measureText(l).width);
  const bw = Math.max(1, ...widths);
  const bh = lineH * lines.length;
  const pad = Math.ceil((t.outlineWidth ?? 0) + t.size * 0.3 + 2);
  // rotated bounding box around the anchor
  const ax = t.align === 'center' ? bw / 2 : t.align === 'right' ? bw : 0;
  const corners = [[-ax - pad, -pad], [bw - ax + pad, -pad], [-ax - pad, bh + pad], [bw - ax + pad, bh + pad]];
  const rad = (t.rotation * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of corners) {
    const rx = x * cs - y * sn, ry = x * sn + y * cs;
    minX = Math.min(minX, rx); maxX = Math.max(maxX, rx); minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
  }
  const ox = Math.floor(t.x + minX), oy = Math.floor(t.y + minY);
  const cw = Math.min(8192, Math.ceil(maxX - minX) + 2), ch = Math.min(8192, Math.ceil(maxY - minY) + 2);
  const ctx = canvas(cw, ch);
  ctx.translate(t.x - ox, t.y - oy);
  ctx.rotate(rad);
  ctx.font = fontString(t);
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${t.letterSpacing}px`;
  ctx.textBaseline = 'top';
  ctx.textAlign = t.align === 'center' ? 'center' : t.align === 'right' ? 'right' : 'left';
  ctx.lineJoin = 'round';
  lines.forEach((l, i) => {
    if (t.outlineColor && (t.outlineWidth ?? 0) > 0) {
      ctx.strokeStyle = t.outlineColor;
      ctx.lineWidth = (t.outlineWidth ?? 0) * 2;
      ctx.strokeText(l, 0, i * lineH);
    }
    ctx.fillStyle = t.color;
    ctx.fillText(l, 0, i * lineH);
  });
  return crop(ctx, { x: ox, y: oy }, W, H);
}

function shapePath(ctx: OffscreenCanvasRenderingContext2D, s: ShapeSpec): void {
  const w = s.w, h = s.h;
  ctx.beginPath();
  switch (s.kind) {
    case 'rect':
      if (s.radius > 0) ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(s.radius, Math.abs(w) / 2, Math.abs(h) / 2));
      else ctx.rect(-w / 2, -h / 2, w, h);
      break;
    case 'ellipse':
      ctx.ellipse(0, 0, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2);
      break;
    case 'line':
      ctx.moveTo(-w / 2, -h / 2);
      ctx.lineTo(w / 2, h / 2);
      break;
    case 'polygon':
    case 'star': {
      const n = Math.max(3, Math.round(s.sides));
      const pts = s.kind === 'star' ? n * 2 : n;
      for (let i = 0; i < pts; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / pts;
        const r = s.kind === 'star' && i % 2 ? 0.45 : 1;
        const x = Math.cos(a) * (w / 2) * r, y = Math.sin(a) * (h / 2) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
  }
}

/** Shape layer pixels. (x, y, w, h) is the unrotated box; rotation is around its centre. */
export function rasterizeShape(s: ShapeSpec, W: number, H: number): { bounds: Rect; buffer: PixelBuffer } {
  const pad = Math.ceil(s.strokeWidth + 2);
  const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
  const half = Math.hypot(s.w, s.h) / 2 + pad;
  const ox = Math.floor(cx - half), oy = Math.floor(cy - half);
  const size = Math.min(8192, Math.ceil(half * 2) + 2);
  const ctx = canvas(size, size);
  ctx.translate(cx - ox, cy - oy);
  ctx.rotate((s.rotation * Math.PI) / 180);
  shapePath(ctx, s);
  if (s.fill && s.kind !== 'line') {
    ctx.fillStyle = s.fill;
    ctx.fill();
  }
  if (s.stroke && s.strokeWidth > 0) {
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  return crop(ctx, { x: ox, y: oy }, W, H);
}

/** Lists fonts the user has installed (Local Font Access), falling back to common Windows fonts. */
export async function listFonts(): Promise<string[]> {
  const common = ['Segoe UI', 'Arial', 'Arial Black', 'Bahnschrift', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
  try {
    const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
    if (!q) return common;
    const fonts = await q();
    const fams = [...new Set(fonts.map((f) => f.family))].sort();
    return fams.length ? fams : common;
  } catch {
    return common;
  }
}
