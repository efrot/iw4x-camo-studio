/**
 * Applying designs to documents. A design becomes one group ("Design: …") of ordinary layers:
 * the pattern (one layer per colour), an optional overlay pattern, finish layers and, for weapon
 * textures, a "keep weapon details" layer that carries the original shading. The recipe is kept on
 * the group (preserved.design) so the Quick Create and Creative tools can recolour, remix or
 * re-roll it later, while the Advanced Studio sees normal layers.
 */
import type { BlendMode, ChannelId, DocumentData, GroupLayer, Layer, LayerMask, RasterLayer } from '@shared/document/model';
import { baseLayer, findLayer, newId } from '@shared/document/model';
import type { PixelBuffer } from '@shared/document/composite';
import { flattenPattern, patternToLayers, type GenerateRequest, type GenerateResult } from '@shared/generate/generator';
import { STYLE_MAP } from '@shared/generate/styles';
import { cover, fbm } from '@shared/generate/noise';
import { FINISH_MAP, renderFinish, sanitizeDesign, type DesignSpec, type FinishSpec, type PatternSpec } from '@shared/design/spec';
import { hexToRgb } from '@shared/design/color';
import type { DocSession } from './session';
import { compute } from './compute';
import { useApp } from '../state/app';
import { bakeFor, useModel } from '../state/model';

export const DESIGN_ROLE_KEY = 'design';

/** Pattern units across the document for a spec (weapon textures get a finer pattern). */
function unitsFor(s: DocSession, p: PatternSpec): number {
  return s.doc.kind === 'camo' ? p.scale : Math.max(1, Math.round(p.scale * 2));
}

function requestFor(s: DocSession, p: PatternSpec, space: 'tile' | 'uv' | 'object'): GenerateRequest {
  return { style: p.style, seed: p.seed, params: p.params, palette: p.palette, scale: space === 'object' ? p.scale * 3 : unitsFor(s, p), space, width: s.doc.width, height: s.doc.height, supersample: 2 };
}

/** Camo tiles use seamless tile space; weapon textures follow the 3D surface when the model is loaded. */
function surfaceFor(s: DocSession): { space: 'tile' | 'uv' | 'object'; surface?: { width: number; height: number; positions: Float32Array; normals: Float32Array; valid: Uint8Array } } {
  if (s.doc.kind === 'camo') return { space: 'tile' };
  const { binding, bindingDoc } = useModel.getState();
  if (!binding || binding.generic || bindingDoc !== s.id) return { space: 'uv' };
  const bake = bakeFor(binding, s.doc.width, s.doc.height);
  s.bake = bake;
  return { space: 'object', surface: { width: bake.width, height: bake.height, positions: bake.positions, normals: bake.normals, valid: bake.valid } };
}

function lightness(r: GenerateResult): Float32Array {
  const flat = flattenPattern(r);
  const out = new Float32Array(r.width * r.height);
  for (let i = 0; i < out.length; i++) out[i] = (0.299 * flat.data[i * 4] + 0.587 * flat.data[i * 4 + 1] + 0.114 * flat.data[i * 4 + 2]) / 255;
  return out;
}

/** Soft noise mask that decides where an overlay pattern shows (0 = everywhere). */
function overlayMask(W: number, H: number, amount: number, seed: number, units: number): PixelBuffer {
  const data = new Uint8ClampedArray(W * H * 4);
  const px = Math.max(1, Math.round(units)), py = Math.max(1, Math.round((units * H) / W));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = amount <= 0 ? 1 : cover(fbm(((x + 0.5) / W) * px, ((y + 0.5) / H) * py, px, py, seed, 4), (amount - 0.5) * 0.8, 0.12);
      const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v * 255;
      data[i + 3] = 255;
    }
  return { width: W, height: H, data };
}

/** High-pass of the original texture's lightness: overlaying it keeps panel lines, wear and shading. */
export function detailLayerBuffer(orig: PixelBuffer, W: number, H: number): PixelBuffer {
  const L = new Float32Array(W * H);
  const sx = orig.width / W, sy = orig.height / H;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (Math.min(orig.height - 1, Math.floor(y * sy)) * orig.width + Math.min(orig.width - 1, Math.floor(x * sx))) * 4;
      L[y * W + x] = 0.299 * orig.data[i] + 0.587 * orig.data[i + 1] + 0.114 * orig.data[i + 2];
    }
  const r = Math.max(2, Math.round(W / 128));
  const tmp = new Float32Array(W * H), blur = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += L[y * W + Math.max(0, Math.min(W - 1, x))];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = acc / (2 * r + 1);
      acc += L[y * W + Math.min(W - 1, x + r + 1)] - L[y * W + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.max(0, Math.min(H - 1, y)) * W + x];
    for (let y = 0; y < H; y++) {
      blur[y * W + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  const data = new Uint8ClampedArray(W * H * 4);
  // also darken where the original is very dark (keeps cavities and the black parts readable)
  for (let i = 0; i < W * H; i++) {
    const v = 128 + (L[i] - blur[i]) * 1.6 - Math.max(0, 60 - L[i]) * 0.9;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { width: W, height: H, data };
}

export interface BuiltDesign {
  color: GroupLayer;
  specular: GroupLayer | null;
  buffers: Map<string, PixelBuffer>;
}

/** Builds the layers of a design (generation runs in worker threads). */
export async function buildDesign(s: DocSession, spec: DesignSpec): Promise<BuiltDesign> {
  const W = s.doc.width, H = s.doc.height;
  const { space, surface } = surfaceFor(s);
  const buffers = new Map<string, PixelBuffer>();
  const children: Layer[] = [];
  const baseReq = requestFor(s, spec.base, space);
  const baseRes = await compute.generate(baseReq, surface);
  const base = patternToLayers(baseRes, baseReq, `Pattern: ${STYLE_MAP.get(spec.base.style)?.label ?? spec.base.style}`);
  base.buffers.forEach((b, k) => buffers.set(k, b));
  base.group.preserved = { ...(base.group.preserved ?? {}), designPart: 'base' };
  children.push(base.group);

  if (spec.overlay) {
    const ov = spec.overlay;
    const req = requestFor(s, ov, space);
    const res = await compute.generate(req, surface);
    const g = patternToLayers(res, req, `Overlay: ${STYLE_MAP.get(ov.style)?.label ?? ov.style}`);
    g.buffers.forEach((b, k) => buffers.set(k, b));
    // the overlay's base colour would hide everything below; drop it so only the shapes mix in
    const shapes = g.group.children.slice(1);
    const group: GroupLayer = { ...g.group, children: shapes.length ? shapes : g.group.children, blend: ov.blend, opacity: ov.amount, preserved: { ...(g.group.preserved ?? {}), designPart: 'overlay' } };
    if (ov.mask > 0) {
      const id = newId('b');
      buffers.set(id, overlayMask(W, H, ov.mask, ov.seed + 99, unitsFor(s, ov)));
      const mask: LayerMask = { pixels: id, bounds: { x: 0, y: 0, w: W, h: H }, defaultValue: 255, enabled: true, linked: true };
      group.mask = mask;
    }
    children.push(group);
  }

  const height = spec.finishes.some((f) => f.id === 'emboss') ? lightness(baseRes) : null;
  const specChildren: Layer[] = [];
  for (const f of spec.finishes) {
    const def = FINISH_MAP.get(f.id);
    if (!def) continue;
    if (def.support === 'specular' && s.doc.kind === 'camo') continue;
    const buf = renderFinish(f, W, H, { units: Math.max(2, Math.round(unitsFor(s, spec.base) * 1.5)), height });
    const id = newId('b');
    buffers.set(id, buf);
    const layer: RasterLayer = { ...baseLayer(`Finish: ${def.label}`, { role: 'generated', blend: def.blend, preserved: { designPart: 'finish', finish: f } }), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H } };
    (def.channel === 'specular' ? specChildren : children).push(layer);
  }

  if (s.doc.kind === 'skin' && s.original.color) {
    const id = newId('b');
    buffers.set(id, detailLayerBuffer(s.original.color, W, H));
    children.push({ ...baseLayer('Keep weapon details (shading from the original)', { role: 'generated', blend: 'overlay', opacity: 0.85, preserved: { designPart: 'details' } }), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H } } as RasterLayer);
  }

  const color: GroupLayer = { ...baseLayer(`Design: ${spec.name}`, { role: 'generated', blend: 'pass-through', preserved: { [DESIGN_ROLE_KEY]: spec } }), type: 'group', children, collapsed: true };
  const specular: GroupLayer | null = specChildren.length && s.doc.kind === 'skin'
    ? { ...baseLayer(`Design finish: ${spec.name}`, { role: 'generated', blend: 'pass-through', preserved: { designFinish: true } }), type: 'group', children: specChildren, collapsed: true }
    : null;
  return { color, specular, buffers };
}

/** The design group of a channel stack (top-level), if any. */
export function findDesign(s: DocSession): { layer: GroupLayer; spec: DesignSpec } | null {
  for (const l of s.doc.stacks.color ?? []) {
    if (l.type === 'group' && l.preserved && DESIGN_ROLE_KEY in l.preserved) {
      const spec = sanitizeDesign(l.preserved[DESIGN_ROLE_KEY]);
      if (spec) return { layer: l, spec };
    }
  }
  return null;
}

function findDesignFinish(d: DocumentData): number {
  return (d.stacks.specular ?? []).findIndex((l) => l.type === 'group' && !!l.preserved?.designFinish);
}

let applying: Promise<unknown> = Promise.resolve();

/**
 * Applies a design as one undo step: replaces the current design group (keeping its place and
 * visibility) or inserts a new one under the Paint layer.
 */
export function applyDesign(s: DocSession, spec: DesignSpec, label = `Design: ${spec.name}`): Promise<string> {
  // serialise: rapid clicks apply in order instead of racing
  const run = applying.then(async () => {
    const built = await buildDesign(s, spec);
    built.buffers.forEach((b, k) => s.store.set(k, b));
    const existing = findDesign(s);
    s.commit(label, (d) => {
      const stack = (d.stacks.color ??= []);
      const i = existing ? stack.findIndex((l) => l.id === existing.layer.id) : -1;
      if (i >= 0) {
        const old = stack[i];
        stack[i] = { ...built.color, id: old.id, visible: old.visible, opacity: old.opacity, collapsed: (old as GroupLayer).collapsed };
      } else {
        // above the original texture / background, below paint, decals and text
        let at = stack.findIndex((l) => l.role === 'paint' || l.role === 'decal' || l.type === 'text');
        if (at < 0) at = stack.length;
        stack.splice(at, 0, built.color);
      }
      const si = findDesignFinish(d);
      if (built.specular && d.stacks.specular) {
        if (si >= 0) d.stacks.specular[si] = built.specular;
        else d.stacks.specular.push(built.specular);
      } else if (si >= 0) d.stacks.specular!.splice(si, 1);
    }, { channel: 'all' });
    if (spec.presetId) {
      const app = useApp.getState();
      const recent = [spec.presetId, ...app.settings.recentDesigns.filter((x) => x !== spec.presetId)].slice(0, 24);
      void app.updateSettings({ recentDesigns: recent });
    }
    return existing?.layer.id ?? built.color.id;
  });
  applying = run.catch(() => undefined);
  return run;
}

/** Removes the design group (undoable). */
export function removeDesign(s: DocSession): void {
  const cur = findDesign(s);
  if (!cur) return;
  s.commit('Remove design', (d) => {
    d.stacks.color = (d.stacks.color ?? []).filter((l) => l.id !== cur.layer.id);
    const si = findDesignFinish(d);
    if (si >= 0) d.stacks.specular!.splice(si, 1);
  }, { channel: 'all' });
}

/**
 * Fast recolour of one palette entry: rewrites the colour of the matching pattern layer(s)
 * without regenerating (alpha = pattern shape is kept), as one undo step.
 */
export function recolorDesignSlot(s: DocSession, part: 'base' | 'overlay', index: number, color: string, opts: { preview?: boolean } = {}): void {
  const cur = findDesign(s);
  if (!cur) return;
  const pat = part === 'base' ? cur.spec.base : cur.spec.overlay;
  if (!pat || index < 0 || index >= pat.palette.length) return;
  const old = pat.palette[index].toLowerCase();
  const group = cur.layer.children.find((c) => c.type === 'group' && c.preserved?.designPart === part) as GroupLayer | undefined;
  if (!group) return;
  const [nr, ng, nb] = hexToRgb(color);
  const swaps: { id: string; pixels: string }[] = [];
  const style = STYLE_MAP.get(pat.style);
  for (const child of group.children) {
    if (child.type !== 'raster') continue;
    const k = style?.layerNames.indexOf(child.name) ?? -1;
    const buf = s.store.get(child.pixels);
    if (!buf) continue;
    // identify by layer name (style layer names are unique), fall back to the stored colour
    let match = k === index;
    if (k < 0) {
      let i = 3;
      while (i < buf.data.length && buf.data[i] === 0) i += 4;
      const rgb = i < buf.data.length ? `#${[buf.data[i - 3], buf.data[i - 2], buf.data[i - 1]].map((v) => v.toString(16).padStart(2, '0')).join('')}` : '';
      match = rgb === old;
    }
    if (!match) continue;
    const data = new Uint8ClampedArray(buf.data);
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      data[i] = nr; data[i + 1] = ng; data[i + 2] = nb;
    }
    const id = newId('b');
    s.store.set(id, { width: buf.width, height: buf.height, data });
    swaps.push({ id: child.id, pixels: id });
  }
  const nextSpec: DesignSpec = structuredClone(cur.spec);
  (part === 'base' ? nextSpec.base : nextSpec.overlay!).palette[index] = color;
  nextSpec.presetId = undefined;
  const mutate = (d: DocumentData) => {
    const g = findLayer(d.stacks.color ?? [], cur.layer.id);
    if (!g) return;
    g.layer.preserved = { ...(g.layer.preserved ?? {}), [DESIGN_ROLE_KEY]: nextSpec };
    for (const sw of swaps) {
      const f = findLayer(d.stacks.color ?? [], sw.id);
      if (f && f.layer.type === 'raster') f.layer.pixels = sw.pixels;
    }
  };
  if (opts.preview) {
    previewDoc(s, mutate);
  } else {
    endPreview(s);
    s.commit('Change design colour', mutate, { channel: 'color' as ChannelId });
  }
}

const previewBase = new WeakMap<DocSession, DocumentData>();

/** Live change while a colour picker or slider is dragged (no undo step until endPreview + commit). */
export function previewDoc(s: DocSession, fn: (d: DocumentData) => void): void {
  const base = previewBase.get(s) ?? s.doc;
  previewBase.set(s, base);
  const live = structuredClone(base);
  fn(live);
  s.doc = live;
  s.invalidate(null, 'all');
  s.emit('structure');
}

export function endPreview(s: DocSession): void {
  const base = previewBase.get(s);
  if (base) {
    s.doc = base;
    previewBase.delete(s);
    // the editor still shows the preview; a commit after this only redraws what differs from base
    s.invalidate(null, 'all');
  }
}

/** Sets the overlay amount / blend live (cheap: no regeneration). */
export function setOverlayLook(s: DocSession, patch: { amount?: number; blend?: BlendMode }, commit: boolean): void {
  const cur = findDesign(s);
  if (!cur?.spec.overlay) return;
  const next = structuredClone(cur.spec);
  Object.assign(next.overlay!, patch);
  const mutate = (d: DocumentData) => {
    const g = findLayer(d.stacks.color ?? [], cur.layer.id);
    if (!g || g.layer.type !== 'group') return;
    g.layer.preserved = { ...(g.layer.preserved ?? {}), [DESIGN_ROLE_KEY]: next };
    const ov = g.layer.children.find((c) => c.preserved?.designPart === 'overlay');
    if (ov) {
      if (patch.amount !== undefined) ov.opacity = patch.amount;
      if (patch.blend) ov.blend = patch.blend;
    }
  };
  if (commit) {
    endPreview(s);
    s.commit('Change mix', mutate);
  } else previewDoc(s, mutate);
}

/** Sets a finish layer's strength live by opacity; committing re-renders it at the new amount. */
export async function setFinish(s: DocSession, f: FinishSpec | null, id: FinishSpec['id']): Promise<void> {
  const cur = findDesign(s);
  if (!cur) return;
  const next = structuredClone(cur.spec);
  next.finishes = next.finishes.filter((x) => x.id !== id);
  if (f) next.finishes.push(f);
  endPreview(s);
  await applyDesign(s, next, f ? `Finish: ${FINISH_MAP.get(id)?.label}` : `Remove ${FINISH_MAP.get(id)?.label}`);
}

// ---------------------------------------------------------------- thumbnails

const thumbs = new Map<string, string>();
const waiting = new Map<string, Promise<string>>();
const queue: (() => void)[] = [];
let running = 0;
const MAX_PARALLEL = 3;

function pump(): void {
  while (running < MAX_PARALLEL && queue.length) {
    running++;
    queue.shift()!();
  }
}

export function toDataUrl(buf: PixelBuffer): string {
  const c = document.createElement('canvas');
  c.width = buf.width;
  c.height = buf.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height), 0, 0);
  return c.toDataURL();
}

/** Composites a small flat preview of a design (pattern + overlay) in a worker; cached and queued. */
export function designThumb(spec: DesignSpec, size = 96): Promise<string> {
  const key = `${size}|${JSON.stringify([spec.base, spec.overlay])}`;
  const hit = thumbs.get(key);
  if (hit) return Promise.resolve(hit);
  const w = waiting.get(key);
  if (w) return w;
  const p = new Promise<string>((resolve, reject) => {
    queue.push(() => {
      const gen = (pt: PatternSpec) => compute.generate({ style: pt.style, seed: pt.seed, params: pt.params, palette: pt.palette, scale: pt.scale, space: 'tile', width: size, height: size, supersample: 1 });
      Promise.all([gen(spec.base), spec.overlay ? gen(spec.overlay) : Promise.resolve(null)])
        .then(([a, b]) => {
          const flat = flattenPattern(a);
          if (b && spec.overlay) {
            const o = flattenPattern({ ...b, coverage: b.coverage.map((c, i) => (i === 0 ? new Float32Array(c.length) : c)) });
            const k = spec.overlay.amount;
            for (let i = 0; i < flat.data.length; i += 4) {
              const al = (o.data[i + 3] / 255) * k;
              for (let c = 0; c < 3; c++) flat.data[i + c] = flat.data[i + c] * (1 - al) + o.data[i + c] * al;
            }
          }
          const url = toDataUrl(flat);
          thumbs.set(key, url);
          resolve(url);
        })
        .catch(reject)
        .finally(() => {
          running--;
          waiting.delete(key);
          pump();
        });
    });
    pump();
  });
  waiting.set(key, p);
  return p;
}

// ---------------------------------------------------------------- finishes without a design

/** A finish layer added on top of a texture that has no design (e.g. an imported PSD or the original skin). */
export function looseFinish(s: DocSession, id: FinishSpec['id']): RasterLayer | null {
  for (const l of s.doc.stacks.color ?? []) {
    const f = l.preserved?.looseFinish as FinishSpec | undefined;
    if (l.type === 'raster' && f?.id === id) return l;
  }
  return null;
}

/** Adds, re-renders or removes a stand-alone (baked, colour) finish layer at the top of the stack. */
export function setLooseFinish(s: DocSession, f: FinishSpec | null, id: FinishSpec['id']): void {
  const def = FINISH_MAP.get(id);
  if (!def || def.channel !== 'color') return;
  const cur = looseFinish(s, id);
  const W = s.doc.width, H = s.doc.height;
  if (!f) {
    if (!cur) return;
    s.commit(`Remove ${def.label}`, (d) => {
      const strip = (list: Layer[]): Layer[] => list.filter((l) => l.id !== cur.id).map((l) => (l.type === 'group' ? { ...l, children: strip(l.children) } : l));
      d.stacks.color = strip(d.stacks.color ?? []);
    }, { channel: 'color' });
    return;
  }
  const units = s.doc.kind === 'camo' ? 4 : Math.max(4, Math.round(W / 128));
  const buf = renderFinish(f, W, H, { units });
  const pid = s.addBuffer(buf);
  if (cur) {
    s.updateLayer(cur.id, (l) => { if (l.type === 'raster') l.pixels = pid; l.preserved = { ...(l.preserved ?? {}), looseFinish: f }; }, `${def.label} amount`);
    return;
  }
  const layer: RasterLayer = { ...baseLayer(`Finish: ${def.label}`, { role: 'generated', blend: def.blend, preserved: { looseFinish: f } }), type: 'raster', pixels: pid, bounds: { x: 0, y: 0, w: W, h: H } };
  s.commit(`Finish: ${def.label}`, (d) => { d.stacks.color = [...(d.stacks.color ?? []), layer]; }, { channel: 'color' });
}

/** Opacity of the "Keep weapon details" layer of a skin design (0 = flat design, 1 = strong shading). */
export function detailsLayer(s: DocSession): RasterLayer | null {
  const d = findDesign(s);
  const l = d?.layer.children.find((c) => c.preserved?.designPart === 'details');
  return l?.type === 'raster' ? l : null;
}
