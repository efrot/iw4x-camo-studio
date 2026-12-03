/**
 * The 2D texture view: zoom/pan, checkerboard, the live composite of the current channel,
 * UV wireframe + component highlight overlays, seamless tile preview, selection outline, and
 * all 2D tools (paint, erase, clone, fill, gradient, pick, selections, move, text, shapes,
 * decals, component pick).
 */
import { useEffect, useRef, useState } from 'react';
import type { DocSession } from '../engine/session';
import { useApp, useTools, useView } from '../state/app';
import { bakeFor, islandMask, useModel, type ModelBinding } from '../state/model';
import { cloneDab, combineMasks, dab2D, floodRegion, fillMask, gradientFill, maskOutline, polygonMask, rectMask, strokeSegment } from '../engine/brush';
import { addShape, addText, beginMovePreview, defaultText, maskPaintTarget, selectionFromMask } from '../engine/layerOps';
import { addDecalLayer } from '../viewport/Viewport3D';
import { parseColor, toHex, type Rect } from '@shared/document/model';
import type { PixelBuffer } from '@shared/document/composite';
import { cx } from '../ui/kit';

interface ViewXf {
  zoom: number;
  x: number;
  y: number;
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number }
  | { kind: 'paint'; last: [number, number]; carry: number; buffer: PixelBuffer; erase: boolean; strokeMax: Float32Array | null; color: [number, number, number]; clone?: { src: Uint8ClampedArray; ox: number; oy: number } }
  | { kind: 'select'; tool: 'rect' | 'ellipse' | 'lasso'; start: [number, number]; cur: [number, number]; pts: [number, number][]; mode: 'replace' | 'add' | 'subtract' | 'intersect' }
  | { kind: 'gradient'; start: [number, number]; cur: [number, number] }
  | { kind: 'shape'; start: [number, number]; cur: [number, number] }
  | { kind: 'move'; start: [number, number]; mover: ReturnType<typeof beginMovePreview> };

function uvCanvasFor(b: ModelBinding, W: number, H: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(255,122,26,0.55)';
  ctx.lineWidth = Math.max(1, W / 1024);
  ctx.beginPath();
  for (const pi of b.docPrims) {
    const p = b.model.primitives[pi];
    const uv = p.uvs!, I = p.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], bb = I[t + 1], cc = I[t + 2];
      const ou = Math.floor(Math.min(uv[a * 2], uv[bb * 2], uv[cc * 2])), ov = Math.floor(Math.min(uv[a * 2 + 1], uv[bb * 2 + 1], uv[cc * 2 + 1]));
      ctx.moveTo((uv[a * 2] - ou) * W, (uv[a * 2 + 1] - ov) * H);
      ctx.lineTo((uv[bb * 2] - ou) * W, (uv[bb * 2 + 1] - ov) * H);
      ctx.lineTo((uv[cc * 2] - ou) * W, (uv[cc * 2 + 1] - ov) * H);
      ctx.closePath();
    }
  }
  ctx.stroke();
  return c;
}

function highlightCanvas(b: ModelBinding, W: number, H: number, islands: Set<number>, color: string): HTMLCanvasElement | null {
  if (!islands.size) return null;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const pi of b.docPrims) {
    const p = b.model.primitives[pi];
    const tri = b.triIslands.get(pi)!, base = b.islandBase.get(pi)!;
    const uv = p.uvs!, I = p.indices;
    for (let t = 0; t < tri.length; t++) {
      if (!islands.has(base + tri[t])) continue;
      const a = I[t * 3], bb = I[t * 3 + 1], cc = I[t * 3 + 2];
      const ou = Math.floor(Math.min(uv[a * 2], uv[bb * 2], uv[cc * 2])), ov = Math.floor(Math.min(uv[a * 2 + 1], uv[bb * 2 + 1], uv[cc * 2 + 1]));
      ctx.moveTo((uv[a * 2] - ou) * W, (uv[a * 2 + 1] - ov) * H);
      ctx.lineTo((uv[bb * 2] - ou) * W, (uv[bb * 2 + 1] - ov) * H);
      ctx.lineTo((uv[cc * 2] - ou) * W, (uv[cc * 2 + 1] - ov) * H);
      ctx.closePath();
    }
  }
  ctx.fill();
  return c;
}

export function Canvas2D({ session }: { session: DocSession }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const xf = useRef<ViewXf>({ zoom: 1, x: 0, y: 0 });
  const docCanvas = useRef<HTMLCanvasElement | null>(null);
  const maskCanvas = useRef<HTMLCanvasElement | null>(null);
  const uvCanvas = useRef<HTMLCanvasElement | null>(null);
  const hlCanvas = useRef<HTMLCanvasElement | null>(null);
  const hoverCanvas = useRef<HTMLCanvasElement | null>(null);
  const ants = useRef<number[]>([]);
  const drag = useRef<Drag | null>(null);
  const needs = useRef(true);
  const pointer = useRef<{ x: number; y: number; inside: boolean }>({ x: 0, y: 0, inside: false });
  const space = useRef(false);
  const fitted = useRef<string | null>(null);
  const [zoomLabel, setZoomLabel] = useState('100%');
  const [info, setInfo] = useState('');
  const tool = useTools((s) => s.tool);
  const view = useView();
  const binding = useModel((s) => s.binding);
  const toast = useApp((s) => s.toast);

  const W = session.doc.width, H = session.doc.height;
  const isCamo = session.doc.kind === 'camo';

  const redraw = () => (needs.current = true);

  // doc canvas from the channel composite
  const refreshDoc = (rect: Rect | null) => {
    let c = docCanvas.current;
    if (!c || c.width !== W || c.height !== H) {
      c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      docCanvas.current = c;
      rect = null;
    }
    const data = session.composite(session.channel);
    const r = rect ?? { x: 0, y: 0, w: W, h: H };
    const img = new ImageData(r.w, r.h);
    for (let y = 0; y < r.h; y++) img.data.set(data.subarray(((r.y + y) * W + r.x) * 4, ((r.y + y) * W + r.x + r.w) * 4), y * r.w * 4);
    c.getContext('2d')!.putImageData(img, r.x, r.y);
    if (useView.getState().maskOverlay && session.doc.kind === 'skin' && session.channel === 'color') refreshMask(rect);
    redraw();
  };

  const refreshMask = (rect: Rect | null) => {
    let c = maskCanvas.current;
    if (!c || c.width !== W || c.height !== H) {
      c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      maskCanvas.current = c;
      rect = null;
    }
    const m = session.doc.stacks.mask?.length ? session.composite('mask') : null;
    const r = rect ?? { x: 0, y: 0, w: W, h: H };
    const img = new ImageData(r.w, r.h);
    for (let y = 0; y < r.h; y++)
      for (let x = 0; x < r.w; x++) {
        const i = ((r.y + y) * W + r.x + x) * 4, o = (y * r.w + x) * 4;
        const v = m ? ((0.299 * m[i] + 0.587 * m[i + 1] + 0.114 * m[i + 2]) * m[i + 3]) / 255 : 0;
        img.data[o] = 255; img.data[o + 1] = 122; img.data[o + 2] = 26; img.data[o + 3] = v * 0.45;
      }
    c.getContext('2d')!.putImageData(img, r.x, r.y);
  };

  const fit = () => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const cw = wrap.clientWidth, ch = wrap.clientHeight;
    const z = Math.min((cw - 40) / W, (ch - 40) / H);
    const zoom = Math.max(0.02, isFinite(z) && z > 0 ? z : 1);
    xf.current = { zoom, x: (cw - W * zoom) / 2, y: (ch - H * zoom) / 2 };
    setZoomLabel(`${Math.round(zoom * 100)}%`);
    redraw();
  };

  useEffect(() => {
    refreshDoc(null);
    if (fitted.current !== session.id) {
      fitted.current = session.id;
      requestAnimationFrame(fit);
    }
    const unsub = session.subscribe((e, rect) => {
      if (e === 'pixels') refreshDoc(rect ?? null);
      else if (e === 'structure' || e === 'meta') {
        refreshDoc(null);
      } else if (e === 'selection') {
        ants.current = session.selection ? maskOutline(session.selection.mask, W, H) : [];
        redraw();
      }
    });
    ants.current = session.selection ? maskOutline(session.selection.mask, W, H) : [];
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, W, H]);

  // UV + highlight overlays
  useEffect(() => {
    uvCanvas.current = binding && !isCamo ? uvCanvasFor(binding, W, H) : null;
    redraw();
  }, [binding, W, H, isCamo]);

  useEffect(() => {
    if (!binding || isCamo) {
      hlCanvas.current = null;
      hoverCanvas.current = null;
      redraw();
      return;
    }
    const sel = new Set<number>([...(view.selectedComponent ? binding.components.get(view.selectedComponent) ?? [] : []), ...view.highlightIslands]);
    hlCanvas.current = highlightCanvas(binding, W, H, sel, 'rgba(255,122,26,0.35)');
    const hov = new Set<number>(view.hoverComponent && view.hoverComponent !== view.selectedComponent ? binding.components.get(view.hoverComponent) ?? [] : []);
    hoverCanvas.current = highlightCanvas(binding, W, H, hov, 'rgba(255,255,255,0.18)');
    redraw();
  }, [binding, view.selectedComponent, view.hoverComponent, view.highlightIslands, W, H, isCamo]);

  useEffect(() => {
    if (view.maskOverlay) refreshMask(null);
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.showUv, view.tilePreview, view.maskOverlay, tool]);

  // render loop
  useEffect(() => {
    let raf = 0;
    let antPhase = 0;
    let lastAnt = 0;
    const checker = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const g = c.getContext('2d')!;
      g.fillStyle = '#2a2c31';
      g.fillRect(0, 0, 16, 16);
      g.fillStyle = '#34363c';
      g.fillRect(0, 0, 8, 8);
      g.fillRect(8, 8, 8, 8);
      return c;
    })();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (ants.current.length && now - lastAnt > 140) {
        lastAnt = now;
        antPhase = (antPhase + 1) % 8;
        needs.current = true;
      }
      if (!needs.current) return;
      needs.current = false;
      const cv = canvasRef.current, wrap = wrapRef.current;
      if (!cv || !wrap) return;
      const dpr = window.devicePixelRatio || 1;
      const cw = wrap.clientWidth, ch = wrap.clientHeight;
      if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) {
        cv.width = Math.round(cw * dpr);
        cv.height = Math.round(ch * dpr);
      }
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#16181b';
      ctx.fillRect(0, 0, cv.width, cv.height);
      const { zoom, x, y } = xf.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const v = useView.getState();
      const tile = v.tilePreview && isCamo;
      // checker under the document
      ctx.save();
      ctx.fillStyle = ctx.createPattern(checker, 'repeat')!;
      if (tile) ctx.fillRect(x - W * zoom, y - H * zoom, W * zoom * 3, H * zoom * 3);
      else ctx.fillRect(x, y, W * zoom, H * zoom);
      ctx.restore();
      ctx.imageSmoothingEnabled = zoom < 2;
      ctx.imageSmoothingQuality = 'high';
      if (docCanvas.current) {
        if (tile)
          for (let ty = -1; ty <= 1; ty++)
            for (let tx = -1; tx <= 1; tx++) ctx.drawImage(docCanvas.current, x + tx * W * zoom, y + ty * H * zoom, W * zoom, H * zoom);
        else ctx.drawImage(docCanvas.current, x, y, W * zoom, H * zoom);
      }
      if (tile) {
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(x - W * zoom, y - H * zoom, W * zoom * 3, H * zoom);
        ctx.fillRect(x - W * zoom, y + H * zoom, W * zoom * 3, H * zoom);
        ctx.fillRect(x - W * zoom, y, W * zoom, H * zoom);
        ctx.fillRect(x + W * zoom, y, W * zoom, H * zoom);
      }
      if (v.maskOverlay && maskCanvas.current && !isCamo && session.channel === 'color') ctx.drawImage(maskCanvas.current, x, y, W * zoom, H * zoom);
      ctx.imageSmoothingEnabled = true;
      if (hoverCanvas.current) ctx.drawImage(hoverCanvas.current, x, y, W * zoom, H * zoom);
      if (hlCanvas.current) ctx.drawImage(hlCanvas.current, x, y, W * zoom, H * zoom);
      if (v.showUv && uvCanvas.current) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(uvCanvas.current, x, y, W * zoom, H * zoom);
        ctx.globalAlpha = 1;
      }
      // document frame
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(W * zoom), Math.round(H * zoom));
      // pixel grid when zoomed in a lot
      if (zoom >= 12) {
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        const x0 = Math.max(0, Math.floor(-x / zoom)), x1 = Math.min(W, Math.ceil((cw - x) / zoom));
        const y0 = Math.max(0, Math.floor(-y / zoom)), y1 = Math.min(H, Math.ceil((ch - y) / zoom));
        for (let i = x0; i <= x1; i++) { ctx.moveTo(x + i * zoom + 0.5, y + y0 * zoom); ctx.lineTo(x + i * zoom + 0.5, y + y1 * zoom); }
        for (let j = y0; j <= y1; j++) { ctx.moveTo(x + x0 * zoom, y + j * zoom + 0.5); ctx.lineTo(x + x1 * zoom, y + j * zoom + 0.5); }
        ctx.stroke();
      }
      // marching ants
      const segs = ants.current;
      if (segs.length) {
        ctx.beginPath();
        for (let i = 0; i < segs.length; i += 4) {
          ctx.moveTo(x + segs[i] * zoom, y + segs[i + 1] * zoom);
          ctx.lineTo(x + segs[i + 2] * zoom, y + segs[i + 3] * zoom);
        }
        ctx.strokeStyle = '#000';
        ctx.setLineDash([]);
        ctx.stroke();
        ctx.strokeStyle = '#fff';
        ctx.setLineDash([4, 4]);
        ctx.lineDashOffset = antPhase;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // tool previews
      const d = drag.current;
      const toScreen = (p: [number, number]): [number, number] => [x + p[0] * zoom, y + p[1] * zoom];
      ctx.strokeStyle = '#ff7a1a';
      ctx.lineWidth = 1.5;
      if (d?.kind === 'select') {
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        if (d.tool === 'lasso') {
          d.pts.forEach((p, i) => (i ? ctx.lineTo(...toScreen(p)) : ctx.moveTo(...toScreen(p))));
          ctx.closePath();
        } else {
          const [ax, ay] = toScreen(d.start), [bx, by] = toScreen(d.cur);
          if (d.tool === 'ellipse') ctx.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2, 0, 0, Math.PI * 2);
          else ctx.rect(ax, ay, bx - ax, by - ay);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (d?.kind === 'gradient' || d?.kind === 'shape') {
        const [ax, ay] = toScreen(d.start), [bx, by] = toScreen(d.cur);
        ctx.beginPath();
        if (d.kind === 'gradient') {
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
        } else {
          const k = useTools.getState().shapeKind;
          if (k === 'ellipse') ctx.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2, 0, 0, Math.PI * 2);
          else if (k === 'line') { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); }
          else ctx.rect(ax, ay, bx - ax, by - ay);
        }
        ctx.stroke();
      }
      // brush cursor
      const t = useTools.getState();
      if (pointer.current.inside && ['brush', 'eraser', 'clone'].includes(t.tool) && !(drag.current?.kind === 'pan')) {
        const r = Math.max(1, (t.size / 2) * zoom);
        ctx.beginPath();
        ctx.arc(pointer.current.x, pointer.current.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 1;
        ctx.stroke();
        if (t.tool === 'clone' && t.cloneSource) {
          const [sx, sy] = toScreen(t.cloneSource);
          ctx.beginPath();
          ctx.moveTo(sx - 6, sy); ctx.lineTo(sx + 6, sy); ctx.moveTo(sx, sy - 6); ctx.lineTo(sx, sy + 6);
          ctx.strokeStyle = '#ff7a1a';
          ctx.stroke();
        }
      }
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => redraw());
    if (wrapRef.current) ro.observe(wrapRef.current);
    const kd = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) space.current = true;
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code === 'Space') space.current = false;
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    const fitHandler = () => fit();
    window.addEventListener('iw4cs:fit', fitHandler);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('iw4cs:fit', fitHandler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, W, H, isCamo]);

  const docPoint = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvasRef.current!.getBoundingClientRect();
    const { zoom, x, y } = xf.current;
    return [(e.clientX - r.left - x) / zoom, (e.clientY - r.top - y) / zoom];
  };

  const selFn = () => {
    const sel = session.selection;
    return sel ? (i: number) => sel.mask[i] / 255 : null;
  };

  const paintColor = (): [number, number, number] => {
    const t = useTools.getState();
    const [r, g, b] = parseColor(t.primary);
    if (t.maskEdit || session.channel === 'mask' || session.channel === 'gloss') {
      const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      return [l, l, l];
    }
    return [r, g, b];
  };

  const beginPaint = (label: string): { buffer: PixelBuffer } | null => {
    const t = useTools.getState();
    if (t.maskEdit) {
      const m = maskPaintTarget(session);
      if (!m) {
        toast('warn', 'This layer has no mask', 'Add a layer mask first (Layers panel → mask button).');
        return null;
      }
      session.beginStroke(session.activeLayerId!, m.bufferId, `${label} (mask)`);
      return { buffer: m.buffer };
    }
    const target = session.paintTarget();
    if (!target) {
      toast('warn', 'Select an unlocked pixel layer', 'Groups, adjustment and fill layers cannot be painted on. Create a new layer (Ctrl+Shift+N).');
      return null;
    }
    session.beginStroke(target.layer.id, target.layer.pixels, label);
    return { buffer: target.buffer };
  };

  const dabAt = (d: Extract<Drag, { kind: 'paint' }>, x: number, y: number, pressure: number) => {
    const t = useTools.getState();
    const radius = Math.max(0.5, (t.size / 2) * pressure);
    const opts = { x, y, radius, hardness: t.hardness, flow: t.flow, wrap: isCamo, sel: selFn(), strokeMax: d.strokeMax, opacity: t.opacity };
    const one = (px: number) => {
      const r = d.clone ? cloneDab(d.buffer, d.clone.src, d.clone.ox, d.clone.oy, { ...opts, x: px }) : dab2D(d.buffer, { ...opts, x: px, color: d.color, erase: d.erase && !t.maskEdit });
      session.strokeChanged(r);
    };
    one(x);
    if (t.symmetryX) one(W - x);
  };

  const pickAt = (p: [number, number]) => {
    const x = Math.floor(p[0]), y = Math.floor(p[1]);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const c = session.composite(session.channel);
    const i = (y * W + x) * 4;
    useTools.getState().set({ primary: toHex(c[i], c[i + 1], c[i + 2]) });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const cv = canvasRef.current!;
    cv.setPointerCapture(e.pointerId);
    const p = docPoint(e);
    const t = useTools.getState();
    if (e.button === 1 || e.button === 2 || space.current) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: xf.current.x, oy: xf.current.y };
      return;
    }
    if (e.button !== 0) return;
    const selMode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : t.selectMode;
    switch (t.tool) {
      case 'brush':
      case 'eraser': {
        if (e.altKey && t.tool === 'brush') return pickAt(p);
        const b = beginPaint(t.tool === 'eraser' ? 'Erase' : 'Brush');
        if (!b) return;
        const d: Drag = { kind: 'paint', last: p, carry: 0, buffer: b.buffer, erase: t.tool === 'eraser', strokeMax: t.opacity < 1 ? new Float32Array(W * H) : null, color: t.tool === 'eraser' && t.maskEdit ? [0, 0, 0] : paintColor() };
        drag.current = d;
        dabAt(d, p[0], p[1], e.pointerType === 'pen' && t.pressure ? Math.max(0.05, e.pressure) : 1);
        return;
      }
      case 'clone': {
        if (e.altKey) {
          t.set({ cloneSource: p });
          toast('info', 'Clone source set', 'Now paint where the copy should go.');
          return;
        }
        if (!t.cloneSource) {
          toast('info', 'Alt+click to set the clone source first');
          return;
        }
        const b = beginPaint('Clone');
        if (!b) return;
        const d: Drag = { kind: 'paint', last: p, carry: 0, buffer: b.buffer, erase: false, strokeMax: t.opacity < 1 ? new Float32Array(W * H) : null, color: [0, 0, 0], clone: { src: new Uint8ClampedArray(b.buffer.data), ox: Math.round(t.cloneSource[0] - p[0]), oy: Math.round(t.cloneSource[1] - p[1]) } };
        drag.current = d;
        dabAt(d, p[0], p[1], 1);
        return;
      }
      case 'picker':
        return pickAt(p);
      case 'fill': {
        const x = Math.floor(p[0]), y = Math.floor(p[1]);
        if (x < 0 || y < 0 || x >= W || y >= H) return;
        const b = beginPaint('Fill');
        if (!b) return;
        const sample = t.sampleAll ? session.composite(session.channel) : b.buffer.data;
        const region = floodRegion(sample, W, H, x, y, t.tolerance, t.contiguous);
        session.strokeChanged(fillMask(b.buffer, region, paintColor(), t.opacity, selFn()));
        session.endStroke();
        return;
      }
      case 'gradient':
        drag.current = { kind: 'gradient', start: p, cur: p };
        return;
      case 'select-rect':
      case 'select-ellipse':
      case 'lasso':
        drag.current = { kind: 'select', tool: t.tool === 'select-rect' ? 'rect' : t.tool === 'select-ellipse' ? 'ellipse' : 'lasso', start: p, cur: p, pts: [p], mode: selMode };
        return;
      case 'wand': {
        const x = Math.floor(p[0]), y = Math.floor(p[1]);
        if (x < 0 || y < 0 || x >= W || y >= H) return;
        const region = floodRegion(session.composite(session.channel), W, H, x, y, t.tolerance, t.contiguous);
        selectionFromMask(session, combineMasks(session.selection?.mask ?? null, region, selMode));
        return;
      }
      case 'move': {
        if (!session.activeLayerId) return;
        const mover = beginMovePreview(session, session.activeLayerId);
        if (!mover) {
          toast('warn', 'The active layer is locked or cannot be moved');
          return;
        }
        drag.current = { kind: 'move', start: p, mover };
        return;
      }
      case 'text':
        addText(session, defaultText(session, Math.round(p[0]), Math.round(p[1]), t.primary, t.font, t.fontSize, t.fontWeight));
        toast('info', 'Text layer added', 'Edit the text, font and outline in the Properties panel.');
        return;
      case 'shape':
        drag.current = { kind: 'shape', start: p, cur: p };
        return;
      case 'decal':
        if (!t.decalImage) {
          toast('info', 'Choose a decal first', 'Pick or import an image in the Decals panel.');
          return;
        }
        addDecalLayer(session, t.decalImage, t.decalName, p[0], p[1], t.decalSize / t.decalImage.width, t.decalRotation, t.decalMirror);
        return;
      case 'component': {
        if (!binding || isCamo) return;
        const bake = bakeFor(binding, W, H);
        session.bake = bake;
        const x = Math.floor(p[0]), y = Math.floor(p[1]);
        if (x < 0 || y < 0 || x >= W || y >= H) return;
        const isl = bake.island[y * W + x];
        const v = useView.getState();
        if (isl < 0) {
          v.set({ selectedComponent: null, highlightIslands: [] });
          return;
        }
        if (e.ctrlKey) {
          // single UV island
          v.set({ highlightIslands: e.shiftKey ? [...v.highlightIslands, isl] : [isl], selectedComponent: null });
          return;
        }
        v.set({ selectedComponent: binding.islandLabels[isl] ?? null, highlightIslands: [] });
        return;
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top, inside: true };
    const p = docPoint(e);
    const d = drag.current;
    if (!d) {
      const x = Math.floor(p[0]), y = Math.floor(p[1]);
      if (x >= 0 && y >= 0 && x < W && y < H) {
        const c = session.composite(session.channel);
        const i = (y * W + x) * 4;
        let comp = '';
        if (binding && !isCamo && session.bake) {
          const isl = session.bake.island[y * W + x];
          if (isl >= 0) comp = ` · ${binding.islandLabels[isl] ?? ''}`;
        }
        setInfo(`${x}, ${y} · ${toHex(c[i], c[i + 1], c[i + 2])} α${c[i + 3]}${comp}`);
      } else setInfo('');
      redraw();
      return;
    }
    switch (d.kind) {
      case 'pan':
        xf.current = { ...xf.current, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy };
        break;
      case 'paint': {
        const t = useTools.getState();
        const pressure = e.pointerType === 'pen' && t.pressure ? Math.max(0.05, e.pressure) : 1;
        const spacing = Math.max(0.5, t.size * t.spacing * pressure);
        const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [e.nativeEvent];
        for (const ce of events) {
          const q = docPoint(ce);
          d.carry = strokeSegment(d.last, q, spacing, d.carry, (x, y) => dabAt(d, x, y, pressure));
          d.last = q;
        }
        break;
      }
      case 'select':
        d.cur = p;
        if (d.tool === 'lasso') d.pts.push(p);
        break;
      case 'gradient':
      case 'shape':
        d.cur = e.shiftKey && d.kind === 'shape' ? [d.start[0] + Math.sign(p[0] - d.start[0]) * Math.max(Math.abs(p[0] - d.start[0]), Math.abs(p[1] - d.start[1])), d.start[1] + Math.sign(p[1] - d.start[1]) * Math.max(Math.abs(p[0] - d.start[0]), Math.abs(p[1] - d.start[1]))] : p;
        break;
      case 'move':
        d.mover?.update(p[0] - d.start[0], p[1] - d.start[1]);
        break;
    }
    redraw();
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const t = useTools.getState();
    switch (d.kind) {
      case 'paint':
        session.endStroke();
        break;
      case 'select': {
        const m = d.tool === 'lasso' ? polygonMask(W, H, d.pts) : rectMask(W, H, d.start[0], d.start[1], d.cur[0], d.cur[1], d.tool === 'ellipse');
        const tiny = d.tool !== 'lasso' && Math.abs(d.cur[0] - d.start[0]) < 1 && Math.abs(d.cur[1] - d.start[1]) < 1;
        if (tiny && d.mode === 'replace') session.setSelection(null);
        else selectionFromMask(session, combineMasks(session.selection?.mask ?? null, m, d.mode));
        break;
      }
      case 'gradient': {
        if (Math.hypot(d.cur[0] - d.start[0], d.cur[1] - d.start[1]) < 1) break;
        const b = beginPaint('Gradient');
        if (!b) break;
        const c0 = parseColor(t.primary), c1 = parseColor(t.secondary);
        session.strokeChanged(gradientFill(b.buffer, d.start[0], d.start[1], d.cur[0], d.cur[1], c0, c1, t.gradientRadial, t.opacity, selFn()));
        session.endStroke();
        break;
      }
      case 'shape': {
        const x0 = Math.min(d.start[0], d.cur[0]), y0 = Math.min(d.start[1], d.cur[1]);
        let w = Math.abs(d.cur[0] - d.start[0]), h = Math.abs(d.cur[1] - d.start[1]);
        if (w < 2 && h < 2) { w = 128; h = 128; }
        const line = t.shapeKind === 'line';
        addShape(session, {
          kind: t.shapeKind,
          x: line ? Math.min(d.start[0], d.cur[0]) : x0,
          y: line ? Math.min(d.start[1], d.cur[1]) : y0,
          w: line ? d.cur[0] - d.start[0] : w,
          h: line ? d.cur[1] - d.start[1] : h,
          rotation: 0,
          fill: t.shapeFill && !line ? t.primary : null,
          stroke: !t.shapeFill || line ? t.primary : null,
          strokeWidth: t.shapeStrokeWidth,
          sides: t.shapeKind === 'star' ? 5 : 6,
          radius: 0,
        });
        break;
      }
      case 'move':
        d.mover?.finish(true);
        break;
    }
    redraw();
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const { zoom, x, y } = xf.current;
    const nz = Math.max(0.02, Math.min(64, zoom * Math.exp(-e.deltaY * 0.0015)));
    xf.current = { zoom: nz, x: mx - ((mx - x) / zoom) * nz, y: my - ((my - y) / zoom) * nz };
    setZoomLabel(`${Math.round(nz * 100)}%`);
    redraw();
  };

  const cursorClass = space.current || drag.current?.kind === 'pan' ? 'cursor-grab' : ['brush', 'eraser', 'clone'].includes(tool) ? 'cursor-none' : tool === 'move' ? 'cursor-move' : ['picker', 'fill', 'wand', 'select-rect', 'select-ellipse', 'lasso', 'gradient', 'shape', 'component', 'decal'].includes(tool) ? 'cursor-crosshair' : tool === 'text' ? 'cursor-text' : '';

  return (
    <div className="relative h-full w-full overflow-hidden" data-testid="canvas-2d">
      <div ref={wrapRef} className="absolute inset-0">
        <canvas
          ref={canvasRef}
          className={cx('block h-full w-full touch-none', cursorClass)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => { pointer.current.inside = false; redraw(); }}
          onWheel={onWheel}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
      <div className="pointer-events-none absolute bottom-2 left-2 flex gap-2 text-[11px]">
        <span className="rounded bg-black/55 px-2 py-0.5 text-mute">{W}×{H} · {session.channel}{useTools.getState().maskEdit ? ' (layer mask)' : ''}</span>
        <span className="rounded bg-black/55 px-2 py-0.5 text-mute" data-testid="zoom-label">{zoomLabel}</span>
        {info && <span className="rounded bg-black/55 px-2 py-0.5 text-mute">{info}</span>}
      </div>
      <div className="absolute right-2 top-2 flex gap-1 rounded-md border border-line bg-panel/90 p-1 text-[11px] backdrop-blur">
        <button className="rounded px-2 py-1 text-mute hover:bg-panel3 hover:text-fg" onClick={fit} title="Fit to view (F)">Fit</button>
        <button className="rounded px-2 py-1 text-mute hover:bg-panel3 hover:text-fg" onClick={() => { const wrap = wrapRef.current!; xf.current = { zoom: 1, x: (wrap.clientWidth - W) / 2, y: (wrap.clientHeight - H) / 2 }; setZoomLabel('100%'); redraw(); }} title="Actual pixels">1:1</button>
        {isCamo ? (
          <button className={cx('rounded px-2 py-1', view.tilePreview ? 'bg-accent text-black' : 'text-mute hover:bg-panel3 hover:text-fg')} onClick={() => view.set({ tilePreview: !view.tilePreview })} title="Show the tile repeated 3×3 to check seams">Tile 3×3</button>
        ) : (
          <>
            <button className={cx('rounded px-2 py-1', view.showUv ? 'bg-accent text-black' : 'text-mute hover:bg-panel3 hover:text-fg')} onClick={() => view.set({ showUv: !view.showUv })} title="UV wireframe of the weapon">UV</button>
            {session.doc.stacks.mask?.length ? (
              <button className={cx('rounded px-2 py-1', view.maskOverlay ? 'bg-accent text-black' : 'text-mute hover:bg-panel3 hover:text-fg')} onClick={() => view.set({ maskOverlay: !view.maskOverlay })} title="Tint where the camo mask lets the camo show">Mask</button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
