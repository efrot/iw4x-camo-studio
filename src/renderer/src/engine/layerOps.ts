/**
 * Layer, selection and filter operations (all undoable through the session).
 */
import type { Adjustment, ChannelId, DocumentData, FillSpec, GroupLayer, Layer, LayerMask, PixelLayer, RasterLayer, Rect, ShapeSpec, TextLayer, TextSpec, ShapeLayer, DecalLayer, DecalSpec, AdjustmentLayer, FillLayer } from '@shared/document/model';
import { baseLayer, cloneStructure, findLayer, isPixelLayer, newId, walkLayers } from '@shared/document/model';
import { compositeStack, layerExtent, rasterizePixelLayer, type PixelBuffer } from '@shared/document/composite';
import { DEFAULT_ADJUSTMENTS, ADJUSTMENT_LABELS } from '@shared/document/adjustments';
import { renderDecal } from '@shared/document/decal';
import type { DocSession } from './session';
import { rasterizeShape, rasterizeText } from './text';
import { maskBounds } from './brush';

function locate(d: DocumentData, id: string): { layer: Layer; siblings: Layer[]; index: number; parent: GroupLayer | null; channel: ChannelId } | null {
  for (const ch of ['color', 'mask', 'specular', 'gloss'] as ChannelId[]) {
    const f = findLayer(d.stacks[ch] ?? [], id);
    if (f) return { ...f, channel: ch };
  }
  return null;
}

/** Deep-copies a layer (new ids, duplicated pixel buffers). */
function duplicateDeep(s: DocSession, l: Layer): Layer {
  const c = cloneStructure(l);
  const visit = (x: Layer) => {
    x.id = newId();
    if ('pixels' in x && typeof x.pixels === 'string') {
      const b = s.store.get(x.pixels);
      if (b) x.pixels = s.addBuffer({ width: b.width, height: b.height, data: new Uint8ClampedArray(b.data) });
    }
    if (x.mask) {
      const b = s.store.get(x.mask.pixels);
      if (b) x.mask.pixels = s.addBuffer({ width: b.width, height: b.height, data: new Uint8ClampedArray(b.data) });
    }
    if (x.type === 'group') x.children.forEach(visit);
  };
  visit(c);
  return c;
}

export function duplicateLayer(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const f = locate(s.doc, id);
  if (!f) return;
  const copy = duplicateDeep(s, f.layer);
  copy.name = `${f.layer.name} copy`;
  s.commit('Duplicate layer', (d) => {
    const g = locate(d, id)!;
    g.siblings.splice(g.index + 1, 0, copy);
  });
  s.setActiveLayer(copy.id);
}

export function deleteLayer(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  s.commit('Delete layer', (d) => {
    const g = locate(d, id);
    if (g) g.siblings.splice(g.index, 1);
  });
}

export function renameLayer(s: DocSession, id: string, name: string): void {
  s.updateLayer(id, { name: name.slice(0, 120) || 'Layer' }, 'Rename layer');
}

export function groupLayers(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const g: GroupLayer = { ...baseLayer('Group'), type: 'group', blend: 'pass-through', children: [], collapsed: false };
  s.commit('Group layer', (d) => {
    const f = locate(d, id);
    if (!f) return;
    const [l] = f.siblings.splice(f.index, 1, g);
    g.children.push(l);
  });
  s.setActiveLayer(g.id);
}

export function ungroup(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  s.commit('Ungroup', (d) => {
    const f = locate(d, id);
    if (!f || f.layer.type !== 'group') return;
    f.siblings.splice(f.index, 1, ...f.layer.children);
  });
}

/** Moves a layer relative to another one. */
export function moveLayer(s: DocSession, id: string, targetId: string | null, where: 'above' | 'below' | 'into'): void {
  if (id === targetId) return;
  s.commit('Reorder layers', (d) => {
    const f = locate(d, id);
    if (!f) return;
    // cannot move a group into itself
    if (f.layer.type === 'group' && targetId && findLayer(f.layer.children, targetId)) return;
    const [l] = f.siblings.splice(f.index, 1);
    if (!targetId) {
      (d.stacks[f.channel] ??= []).push(l);
      return;
    }
    const t = locate(d, targetId);
    if (!t) {
      f.siblings.splice(f.index, 0, l);
      return;
    }
    if (where === 'into' && t.layer.type === 'group') t.layer.children.push(l);
    else t.siblings.splice(where === 'above' ? t.index + 1 : t.index, 0, l);
  });
}

export function stepLayer(s: DocSession, dir: 1 | -1, id = s.activeLayerId): void {
  if (!id) return;
  s.commit(dir > 0 ? 'Bring forward' : 'Send backward', (d) => {
    const f = locate(d, id);
    if (!f) return;
    const j = f.index + dir;
    if (j < 0 || j >= f.siblings.length) return;
    [f.siblings[f.index], f.siblings[j]] = [f.siblings[j], f.siblings[f.index]];
  });
}

/** Turns any pixel/fill/text/shape layer into a plain raster layer of its current look. */
export function rasterizeLayer(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const f = locate(s.doc, id);
  if (!f) return;
  const l = f.layer;
  const W = s.doc.width, H = s.doc.height;
  let buf: PixelBuffer, rect: Rect;
  if (isPixelLayer(l)) {
    const r = rasterizePixelLayer(l, s.store);
    buf = r.buffer;
    rect = r.rect;
  } else if (l.type === 'fill' || l.type === 'group') {
    const only = { ...cloneStructure(l), opacity: 1, blend: 'normal' as const, mask: undefined, clip: false, visible: true } as Layer;
    const out = compositeStack([only], s.store, W, H);
    buf = out;
    rect = { x: 0, y: 0, w: W, h: H };
  } else return;
  const pid = s.addBuffer(buf);
  s.commit(`Rasterize ${l.name}`, (d) => {
    const g = locate(d, id)!;
    const old = g.layer;
    const r: RasterLayer = { id: old.id, name: old.name, visible: old.visible, opacity: old.opacity, blend: old.blend === 'pass-through' ? 'normal' : old.blend, locked: false, clip: old.clip, mask: old.mask, effects: isPixelLayer(old) ? old.effects : undefined, role: old.role, type: 'raster', pixels: pid, bounds: rect };
    g.siblings[g.index] = r;
  });
}

/** Merge the layer into the one below it (result is a raster layer). */
export function mergeDown(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const f = locate(s.doc, id);
  if (!f || f.index === 0) return;
  const below = f.siblings[f.index - 1];
  const W = s.doc.width, H = s.doc.height;
  const pair = [cloneStructure(below), cloneStructure(f.layer)];
  pair[0].clip = false;
  const out = compositeStack(pair, s.store, W, H);
  const pid = s.addBuffer(out);
  s.commit('Merge down', (d) => {
    const g = locate(d, id)!;
    const b = g.siblings[g.index - 1];
    const r: RasterLayer = { ...baseLayer(b.name, { role: b.role }), id: b.id, clip: b.clip, type: 'raster', pixels: pid, bounds: { x: 0, y: 0, w: W, h: H } };
    g.siblings.splice(g.index - 1, 2, r);
  });
  s.setActiveLayer(below.id);
}

/** Flatten the current channel into one raster layer. */
export function flattenChannel(s: DocSession, ch: ChannelId = s.channel): void {
  const W = s.doc.width, H = s.doc.height;
  const out = compositeStack(s.doc.stacks[ch] ?? [], s.store, W, H);
  const pid = s.addBuffer(out);
  const l: RasterLayer = { ...baseLayer('Flattened'), type: 'raster', pixels: pid, bounds: { x: 0, y: 0, w: W, h: H } };
  s.commit('Flatten', (d) => {
    d.stacks[ch] = [l];
  });
  s.setActiveLayer(l.id);
}

// ------------------------------------------------------------------ new layers

export function addRasterLayer(s: DocSession, name = 'Layer'): void {
  s.insertLayers([s.newRasterLayer(name)], 'New layer');
}

export function addGroup(s: DocSession): void {
  const g: GroupLayer = { ...baseLayer('Group'), type: 'group', blend: 'pass-through', children: [], collapsed: false };
  s.insertLayers([g], 'New group');
}

export function addAdjustment(s: DocSession, kind: Adjustment['kind']): void {
  const l: AdjustmentLayer = { ...baseLayer(ADJUSTMENT_LABELS[kind]), type: 'adjustment', adjustment: cloneStructure(DEFAULT_ADJUSTMENTS[kind]) };
  s.insertLayers([l], `New ${ADJUSTMENT_LABELS[kind]}`);
}

export function addFill(s: DocSession, fill: FillSpec, name = fill.kind === 'solid' ? 'Color fill' : 'Gradient fill'): void {
  const l: FillLayer = { ...baseLayer(name), type: 'fill', fill };
  s.insertLayers([l], 'New fill layer');
}

export function defaultText(s: DocSession, x: number, y: number, color: string, font: string, size: number, weight: number): TextSpec {
  return { text: 'TEXT', font, size, weight, italic: false, color, align: 'center', letterSpacing: 0, x, y, rotation: 0 };
}

export function addText(s: DocSession, spec: TextSpec): void {
  const r = rasterizeText(spec, s.doc.width, s.doc.height);
  const pid = s.addBuffer(r.buffer);
  const l: TextLayer = { ...baseLayer(spec.text.split('\n')[0].slice(0, 40) || 'Text'), type: 'text', text: spec, pixels: pid, bounds: r.bounds };
  s.insertLayers([l], 'Add text');
}

export function addShape(s: DocSession, spec: ShapeSpec): void {
  const r = rasterizeShape(spec, s.doc.width, s.doc.height);
  const pid = s.addBuffer(r.buffer);
  const names: Record<ShapeSpec['kind'], string> = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', polygon: 'Polygon', star: 'Star' };
  const l: ShapeLayer = { ...baseLayer(names[spec.kind]), type: 'shape', shape: spec, pixels: pid, bounds: r.bounds };
  s.insertLayers([l], `Add ${names[spec.kind].toLowerCase()}`);
}

/** Pixel layer from an image, centred (scaled down to fit if larger than the document). */
export function addImageLayer(s: DocSession, img: PixelBuffer, name: string, opts: { fit?: 'contain' | 'cover' | 'none'; role?: Layer['role']; channel?: ChannelId } = {}): string {
  const W = s.doc.width, H = s.doc.height;
  const fit = opts.fit ?? 'contain';
  let sc = 1;
  if (fit === 'contain' && (img.width > W || img.height > H)) sc = Math.min(W / img.width, H / img.height);
  if (fit === 'cover') sc = Math.max(W / img.width, H / img.height);
  const pid = s.addBuffer({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
  const bx = Math.round((W - img.width) / 2), by = Math.round((H - img.height) / 2);
  const l: RasterLayer = {
    ...baseLayer(name.slice(0, 80), { role: opts.role }),
    type: 'raster',
    pixels: pid,
    bounds: { x: bx, y: by, w: img.width, h: img.height },
    transform: sc !== 1 ? { tx: 0, ty: 0, sx: sc, sy: sc, rotation: 0 } : undefined,
  };
  s.insertLayers([l], `Place ${name}`, opts.channel ?? s.channel);
  return l.id;
}

// ------------------------------------------------------------------ live layer re-rendering

export function updateText(s: DocSession, id: string, patch: Partial<TextSpec>, label = 'Edit text'): void {
  const f = locate(s.doc, id);
  if (!f || f.layer.type !== 'text') return;
  const old = f.layer.text;
  const spec = { ...old, ...patch };
  const r = rasterizeText(spec, s.doc.width, s.doc.height);
  const pid = s.addBuffer(r.buffer);
  s.updateLayer(id, (l) => {
    const t = l as TextLayer;
    t.text = spec;
    t.pixels = pid;
    t.bounds = r.bounds;
    if (patch.text !== undefined && (t.name === 'Text' || t.name === old.text.split('\n')[0].slice(0, 40))) t.name = spec.text.split('\n')[0].slice(0, 40) || 'Text';
  }, label);
}

export function updateShape(s: DocSession, id: string, patch: Partial<ShapeSpec>, label = 'Edit shape'): void {
  const f = locate(s.doc, id);
  if (!f || f.layer.type !== 'shape') return;
  const spec = { ...f.layer.shape, ...patch };
  const r = rasterizeShape(spec, s.doc.width, s.doc.height);
  const pid = s.addBuffer(r.buffer);
  s.updateLayer(id, (l) => {
    const t = l as ShapeLayer;
    t.shape = spec;
    t.pixels = pid;
    t.bounds = r.bounds;
  }, label);
}

export function updateDecal(s: DocSession, id: string, patch: Partial<DecalSpec>, label = 'Edit decal'): void {
  const f = locate(s.doc, id);
  if (!f || f.layer.type !== 'decal') return;
  const spec = { ...f.layer.decal, ...patch };
  const src = s.store.get(spec.source);
  if (!src) return;
  const r = renderDecal(spec, src, s.doc.width, s.doc.height);
  const pid = s.addBuffer(r.buffer);
  s.updateLayer(id, (l) => {
    const t = l as DecalLayer;
    t.decal = spec;
    t.pixels = pid;
    t.bounds = r.bounds;
  }, label);
}

/** Commit a translation of a layer by (dx, dy) document pixels. */
export function translateLayer(s: DocSession, id: string, dx: number, dy: number): void {
  const f = locate(s.doc, id);
  if (!f || (!dx && !dy)) return;
  const l = f.layer;
  if (l.type === 'text') return updateText(s, id, { x: l.text.x + dx, y: l.text.y + dy }, 'Move text');
  if (l.type === 'shape') return updateShape(s, id, { x: l.shape.x + dx, y: l.shape.y + dy }, 'Move shape');
  if (l.type === 'decal') return updateDecal(s, id, { x: l.decal.x + dx, y: l.decal.y + dy }, 'Move decal');
  s.commit('Move layer', (d) => {
    const g = locate(d, id);
    if (!g) return;
    const shift = (x: Layer) => {
      if (isPixelLayer(x)) {
        x.bounds = { ...x.bounds, x: x.bounds.x + Math.round(dx), y: x.bounds.y + Math.round(dy) };
        if (x.mask && x.mask.linked) x.mask.bounds = { ...x.mask.bounds, x: x.mask.bounds.x + Math.round(dx), y: x.mask.bounds.y + Math.round(dy) };
      }
      if (x.type === 'group') x.children.forEach(shift);
    };
    shift(g.layer);
  });
}

/** Live (non-undoable) preview of a move: returns a function to finish (commit) or cancel. */
export function beginMovePreview(s: DocSession, id: string): { update(dx: number, dy: number): void; finish(commit: boolean): void } | null {
  const base = s.doc;
  const f = locate(base, id);
  if (!f || f.layer.locked) return null;
  let last = { dx: 0, dy: 0 };
  return {
    update(dx, dy) {
      last = { dx: Math.round(dx), dy: Math.round(dy) };
      const live = cloneStructure(base);
      const g = locate(live, id)!;
      const shift = (x: Layer) => {
        if (isPixelLayer(x)) {
          x.bounds = { ...x.bounds, x: x.bounds.x + last.dx, y: x.bounds.y + last.dy };
          if (x.mask && x.mask.linked) x.mask.bounds = { ...x.mask.bounds, x: x.mask.bounds.x + last.dx, y: x.mask.bounds.y + last.dy };
        }
        if (x.type === 'group') x.children.forEach(shift);
      };
      shift(g.layer);
      s.doc = live;
      s.invalidate(null, f.channel);
    },
    finish(commit) {
      s.doc = base;
      if (commit && (last.dx || last.dy)) translateLayer(s, id, last.dx, last.dy);
      else s.invalidate(null, f.channel);
    },
  };
}

// ------------------------------------------------------------------ masks

export function addMask(s: DocSession, id = s.activeLayerId, from: 'reveal' | 'hide' | 'selection' = 'reveal'): void {
  if (!id) return;
  const W = s.doc.width, H = s.doc.height;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const v = from === 'reveal' ? 255 : from === 'hide' ? 0 : s.selection ? s.selection.mask[i] : 255;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const pid = s.addBuffer({ width: W, height: H, data });
  const mask: LayerMask = { pixels: pid, bounds: { x: 0, y: 0, w: W, h: H }, defaultValue: from === 'hide' ? 0 : 255, enabled: true, linked: true };
  s.updateLayer(id, { mask }, 'Add layer mask');
}

export function deleteMask(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  s.updateLayer(id, (l) => { delete l.mask; }, 'Delete layer mask');
}

export function toggleMask(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  s.updateLayer(id, (l) => { if (l.mask) l.mask.enabled = !l.mask.enabled; }, 'Toggle layer mask');
}

export function invertMask(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const f = locate(s.doc, id);
  const m = f?.layer.mask;
  if (!m) return;
  const b = s.store.get(m.pixels);
  if (!b) return;
  const data = new Uint8ClampedArray(b.data);
  for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = 255 - data[i]; }
  const pid = s.addBuffer({ width: b.width, height: b.height, data });
  s.updateLayer(id, (l) => { if (l.mask) { l.mask.pixels = pid; l.mask.defaultValue = 255 - l.mask.defaultValue; } }, 'Invert layer mask');
}

/** Bake the mask into the layer's pixels. */
export function applyMask(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const f = locate(s.doc, id);
  if (!f || !f.layer.mask || !isPixelLayer(f.layer)) return;
  const l = f.layer;
  const masked = cloneStructure(l) as PixelLayer;
  masked.effects = undefined;
  const W = s.doc.width, H = s.doc.height;
  const solo = { ...masked, opacity: 1, blend: 'normal' as const, clip: false, visible: true };
  const out = compositeStack([solo], s.store, W, H);
  const pid = s.addBuffer(out);
  s.commit('Apply layer mask', (d) => {
    const g = locate(d, id)!;
    const o = g.layer as PixelLayer;
    const r: RasterLayer = { id: o.id, name: o.name, visible: o.visible, opacity: o.opacity, blend: o.blend, locked: o.locked, clip: o.clip, effects: o.effects, role: o.role, type: 'raster', pixels: pid, bounds: { x: 0, y: 0, w: W, h: H } };
    g.siblings[g.index] = r;
  });
}

/** Full-document mask buffer for painting on a layer's mask (creates/expands it if needed). */
export function maskPaintTarget(s: DocSession, id = s.activeLayerId): { bufferId: string; buffer: PixelBuffer } | null {
  if (!id) return null;
  const f = locate(s.doc, id);
  const m = f?.layer.mask;
  if (!f || !m) return null;
  const W = s.doc.width, H = s.doc.height;
  const b = s.store.get(m.pixels);
  if (b && m.bounds.x === 0 && m.bounds.y === 0 && b.width === W && b.height === H) return { bufferId: m.pixels, buffer: b };
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const sx = x - m.bounds.x, sy = y - m.bounds.y;
      const v = b && sx >= 0 && sy >= 0 && sx < b.width && sy < b.height ? b.data[(sy * b.width + sx) * 4] : m.defaultValue;
      const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  const pid = s.addBuffer({ width: W, height: H, data });
  s.updateLayer(id, (l) => { if (l.mask) { l.mask.pixels = pid; l.mask.bounds = { x: 0, y: 0, w: W, h: H }; } }, 'Prepare mask for painting');
  return { bufferId: pid, buffer: s.store.get(pid)! };
}

// ------------------------------------------------------------------ selection helpers

export function selectAll(s: DocSession): void {
  const n = s.doc.width * s.doc.height;
  s.setSelection({ mask: new Uint8Array(n).fill(255), bounds: s.full });
}

export function deselect(s: DocSession): void {
  s.setSelection(null);
}

export function invertSelection(s: DocSession): void {
  if (!s.selection) return selectAll(s);
  const m = s.selection.mask.map((v) => 255 - v);
  const b = maskBounds(m, s.doc.width, s.doc.height);
  s.setSelection(b ? { mask: m, bounds: b } : null);
}

export function selectionFromMask(s: DocSession, m: Uint8Array): void {
  const b = maskBounds(m, s.doc.width, s.doc.height);
  s.setSelection(b ? { mask: m, bounds: b } : null);
}

/** Selection from the active layer's alpha. */
export function selectLayerAlpha(s: DocSession, id = s.activeLayerId): void {
  if (!id) return;
  const f = locate(s.doc, id);
  if (!f) return;
  const W = s.doc.width, H = s.doc.height;
  const solo = { ...cloneStructure(f.layer), opacity: 1, blend: 'normal' as const, clip: false, visible: true } as Layer;
  const out = compositeStack([solo], s.store, W, H);
  const m = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) m[i] = out.data[i * 4 + 3];
  selectionFromMask(s, m);
}

/** Delete selected pixels from the active pixel layer (or clear it entirely). */
export function clearPixels(s: DocSession): void {
  const t = s.paintTarget();
  if (!t) return;
  s.beginStroke(t.layer.id, t.layer.pixels, 'Clear');
  const D = t.buffer.data;
  for (let i = 0; i < D.length / 4; i++) D[i * 4 + 3] = D[i * 4 + 3] * (1 - s.selAt(i));
  s.strokeChanged(s.selection?.bounds ?? s.full);
  s.endStroke();
}

export function fillSelection(s: DocSession, color: [number, number, number]): void {
  const t = s.paintTarget();
  if (!t) return;
  s.beginStroke(t.layer.id, t.layer.pixels, 'Fill');
  const D = t.buffer.data;
  for (let i = 0; i < D.length / 4; i++) {
    const a = s.selAt(i);
    if (a <= 0) continue;
    const p = i * 4;
    const da = D[p + 3] / 255;
    const oa = a + da * (1 - a);
    for (let k = 0; k < 3; k++) D[p + k] = (color[k] * a + D[p + k] * da * (1 - a)) / oa;
    D[p + 3] = oa * 255;
  }
  s.strokeChanged(s.selection?.bounds ?? s.full);
  s.endStroke();
}

// ------------------------------------------------------------------ filters (destructive, on the active pixel layer)

export type FilterId = 'blur' | 'sharpen' | 'noise' | 'offset' | 'seamless' | 'flipH' | 'flipV' | 'desaturate' | 'invert' | 'rotate180';

export const FILTER_LABELS: Record<FilterId, string> = {
  blur: 'Blur', sharpen: 'Sharpen', noise: 'Add noise', offset: 'Offset by half (check tile seams)', seamless: 'Make seamless (blend edges)',
  flipH: 'Flip horizontal', flipV: 'Flip vertical', desaturate: 'Desaturate', invert: 'Invert colours', rotate180: 'Rotate 180°',
};

function boxBlur(src: Uint8ClampedArray, W: number, H: number, r: number, wrap: boolean): Uint8ClampedArray {
  const tmp = new Float32Array(W * H * 4), out = new Uint8ClampedArray(W * H * 4);
  const ix = (x: number, n: number) => (wrap ? ((x % n) + n) % n : Math.max(0, Math.min(n - 1, x)));
  // premultiplied to avoid dark fringes
  const pm = new Float32Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const a = src[i * 4 + 3] / 255;
    pm[i * 4] = src[i * 4] * a; pm[i * 4 + 1] = src[i * 4 + 1] * a; pm[i * 4 + 2] = src[i * 4 + 2] * a; pm[i * 4 + 3] = src[i * 4 + 3];
  }
  const n = 2 * r + 1;
  for (let y = 0; y < H; y++)
    for (let k = 0; k < 4; k++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += pm[(y * W + ix(x, W)) * 4 + k];
      for (let x = 0; x < W; x++) {
        tmp[(y * W + x) * 4 + k] = acc / n;
        acc += pm[(y * W + ix(x + r + 1, W)) * 4 + k] - pm[(y * W + ix(x - r, W)) * 4 + k];
      }
    }
  for (let x = 0; x < W; x++)
    for (let k = 0; k < 4; k++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[(ix(y, H) * W + x) * 4 + k];
      for (let y = 0; y < H; y++) {
        pm[(y * W + x) * 4 + k] = acc / n;
        acc += tmp[(ix(y + r + 1, H) * W + x) * 4 + k] - tmp[(ix(y - r, H) * W + x) * 4 + k];
      }
    }
  for (let i = 0; i < W * H; i++) {
    const a = pm[i * 4 + 3];
    out[i * 4 + 3] = a;
    if (a > 0) for (let k = 0; k < 3; k++) out[i * 4 + k] = pm[i * 4 + k] / (a / 255);
  }
  return out;
}

export function applyFilter(s: DocSession, id: FilterId, amount = 1): boolean {
  const t = s.paintTarget();
  if (!t) return false;
  const W = t.buffer.width, H = t.buffer.height;
  const src = t.buffer.data;
  const wrap = s.doc.kind === 'camo';
  let out: Uint8ClampedArray = new Uint8ClampedArray(src);
  switch (id) {
    case 'blur': {
      const r = Math.max(1, Math.round(amount));
      out = boxBlur(boxBlur(src, W, H, r, wrap), W, H, r, wrap);
      break;
    }
    case 'sharpen': {
      const b = boxBlur(src, W, H, 1, wrap);
      for (let i = 0; i < out.length; i++) if ((i & 3) !== 3) out[i] = src[i] + (src[i] - b[i]) * amount;
      break;
    }
    case 'noise':
      for (let i = 0; i < out.length; i += 4) {
        const n = (Math.random() - 0.5) * 60 * amount;
        out[i] = src[i] + n; out[i + 1] = src[i + 1] + n; out[i + 2] = src[i + 2] + n;
      }
      break;
    case 'offset':
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const sx = (x + (W >> 1)) % W, sy = (y + (H >> 1)) % H;
          out.set(src.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * W + x) * 4);
        }
      break;
    case 'seamless': {
      // cross-fade with the half-offset copy near the edges
      const band = Math.max(4, Math.round(Math.min(W, H) * 0.12 * amount));
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const ex = Math.min(x, W - 1 - x), ey = Math.min(y, H - 1 - y);
          const w = Math.max(0, 1 - Math.min(ex, ey) / band);
          if (w <= 0) continue;
          const sx = (x + (W >> 1)) % W, sy = (y + (H >> 1)) % H;
          const o = (y * W + x) * 4, q = (sy * W + sx) * 4;
          const ww = w * w * (3 - 2 * w) * 0.5;
          for (let k = 0; k < 4; k++) out[o + k] = src[o + k] * (1 - ww) + src[q + k] * ww;
        }
      break;
    }
    case 'flipH':
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out.set(src.subarray((y * W + (W - 1 - x)) * 4, (y * W + (W - 1 - x)) * 4 + 4), (y * W + x) * 4);
      break;
    case 'flipV':
      for (let y = 0; y < H; y++) out.set(src.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
      break;
    case 'rotate180':
      for (let i = 0; i < W * H; i++) out.set(src.subarray((W * H - 1 - i) * 4, (W * H - i) * 4), i * 4);
      break;
    case 'desaturate':
      for (let i = 0; i < out.length; i += 4) out[i] = out[i + 1] = out[i + 2] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
      break;
    case 'invert':
      for (let i = 0; i < out.length; i += 4) { out[i] = 255 - src[i]; out[i + 1] = 255 - src[i + 1]; out[i + 2] = 255 - src[i + 2]; }
      break;
  }
  // respect the selection
  if (s.selection) for (let i = 0; i < W * H; i++) {
    const a = s.selAt(i);
    if (a >= 1) continue;
    for (let k = 0; k < 4; k++) out[i * 4 + k] = src[i * 4 + k] + (out[i * 4 + k] - src[i * 4 + k]) * a;
  }
  s.replacePixels(t.layer.pixels, out, FILTER_LABELS[id]);
  return true;
}

// ------------------------------------------------------------------ misc

export function layerExtentOf(s: DocSession, id: string): Rect | null {
  const f = locate(s.doc, id);
  return f ? layerExtent(f.layer, s.store, s.doc.width, s.doc.height) : null;
}

export function allLayers(s: DocSession): Layer[] {
  const out: Layer[] = [];
  for (const ch of ['color', 'mask', 'specular', 'gloss'] as ChannelId[]) walkLayers(s.doc.stacks[ch] ?? [], (l) => out.push(l));
  return out;
}

/** Create a channel stack (mask/specular/gloss) with a starting layer. */
export function ensureChannel(s: DocSession, ch: ChannelId, init?: PixelBuffer, name?: string): void {
  if (s.doc.stacks[ch]?.length) return;
  const W = s.doc.width, H = s.doc.height;
  const fillV = ch === 'mask' ? 255 : ch === 'gloss' ? 128 : 90;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i & 3) === 3 ? 255 : fillV;
  const buf = init ?? { width: W, height: H, data };
  const pid = s.addBuffer(buf);
  const l: RasterLayer = { ...baseLayer(name ?? (ch === 'mask' ? 'Camo mask' : ch === 'specular' ? 'Specular' : 'Gloss'), { role: init ? 'original' : undefined }), type: 'raster', pixels: pid, bounds: { x: 0, y: 0, w: W, h: H } };
  s.commit(`Add ${ch} channel`, (d) => {
    d.stacks[ch] = [l];
  });
}

export { locate };

// ------------------------------------------------------------------ live previews (slider drags)

const previewBase = new WeakMap<DocSession, DocumentData>();

/** Shows a layer change immediately without recording history (call commitLayerPreview to finish). */
export function previewLayer(s: DocSession, id: string, fn: (l: Layer) => void): void {
  const base = previewBase.get(s) ?? s.doc;
  previewBase.set(s, base);
  const live = cloneStructure(base);
  const f = locate(live, id);
  if (!f) return;
  fn(f.layer);
  s.doc = live;
  s.invalidate(null, f.channel);
  s.emit('meta');
}

/** Ends a preview and records the final change as one undo step. */
export function commitLayerPreview(s: DocSession, id: string, fn: (l: Layer) => void, label: string): void {
  const base = previewBase.get(s);
  if (base) {
    s.doc = base;
    previewBase.delete(s);
  }
  s.updateLayer(id, fn, label);
}
