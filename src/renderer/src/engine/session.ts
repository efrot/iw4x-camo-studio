/**
 * An open document: structure + pixel buffers + undo history + composite caches.
 *
 * All edits go through `commit` (structural changes, snapshotted for undo) or strokes
 * (in-place pixel edits recorded as patches). Compositing is incremental: edits mark dirty
 * rectangles per channel, and `flush()` (run once per animation frame) re-composites only
 * those regions into cached full-size buffers that the 2D canvas and the 3D preview share.
 */
import type { ChannelId, DocumentData, Layer, PixelLayer, Rect, RasterLayer } from '@shared/document/model';
import { cloneStructure, findLayer, isPixelLayer, newId, rectIntersect, rectUnion, walkLayers, baseLayer } from '@shared/document/model';
import { PixelStore, compositeStack, rasterizePixelLayer, type PixelBuffer } from '@shared/document/composite';
import { History, applyPatches, entryBytes, makePatch, type PixelPatch } from '@shared/document/history';
import { documentBufferIds } from '@shared/document/project';
import { effectsActive } from '@shared/document/effects';
import type { SurfaceBake } from '@shared/mesh/surface';

export type SessionEvent = 'structure' | 'pixels' | 'selection' | 'meta' | 'history';

export interface Selection {
  /** 0..255 per document pixel */
  mask: Uint8Array;
  bounds: Rect;
}

const ALL_CHANNELS: ChannelId[] = ['color', 'mask', 'specular', 'gloss'];

const isUntransformed = (l: RasterLayer): boolean => !l.transform || (l.transform.tx === 0 && l.transform.ty === 0 && l.transform.sx === 1 && l.transform.sy === 1 && l.transform.rotation === 0);

export class DocSession {
  doc: DocumentData;
  readonly store = new PixelStore();
  readonly history = new History();
  filePath: string | null = null;
  dirty = false;
  version = 0;
  activeLayerId: string | null = null;
  channel: ChannelId = 'color';
  selection: Selection | null = null;
  /** baked surface of the model this document is shown on (set by the 3D view) */
  bake: SurfaceBake | null = null;
  /** the unmodified game texture(s) for comparison views */
  original: { color: PixelBuffer | null; spec: PixelBuffer | null } = { color: null, spec: null };
  /** last autosave time */
  autosavedAt = 0;
  /** where the doc came from (PSD report etc.) for the UI */
  importNotes: string[] = [];

  private listeners = new Set<(e: SessionEvent, rect?: Rect | null) => void>();
  private caches = new Map<ChannelId, Uint8ClampedArray>();
  private dirtyRects = new Map<ChannelId, Rect | null>();
  /** RGBA for the 3D preview: rgb = colour channel, alpha = mask (skins) */
  previewColor: Uint8ClampedArray;
  previewSpec: Uint8ClampedArray | null = null;
  private stroke: { layerId: string; bufferId: string; snapshot: Uint8ClampedArray; rect: Rect | null; label: string } | null = null;
  private raf = 0;

  constructor(doc: DocumentData, buffers: Map<string, PixelBuffer>) {
    this.doc = doc;
    buffers.forEach((b, id) => this.store.set(id, b));
    this.previewColor = new Uint8ClampedArray(doc.width * doc.height * 4);
    for (const ch of ALL_CHANNELS) this.dirtyRects.set(ch, this.full);
    const first = this.stack('color');
    this.activeLayerId = first.length ? first[first.length - 1].id : null;
  }

  get id(): string {
    return this.doc.id;
  }
  get full(): Rect {
    return { x: 0, y: 0, w: this.doc.width, h: this.doc.height };
  }
  get title(): string {
    return this.doc.name + (this.dirty ? ' •' : '');
  }

  subscribe(fn: (e: SessionEvent, rect?: Rect | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(e: SessionEvent, rect?: Rect | null): void {
    this.version++;
    for (const l of [...this.listeners]) l(e, rect);
  }

  stack(ch: ChannelId = this.channel): Layer[] {
    return this.doc.stacks[ch] ?? [];
  }

  get activeLayer(): Layer | null {
    if (!this.activeLayerId) return null;
    return findLayer(this.stack(), this.activeLayerId)?.layer ?? null;
  }

  setChannel(ch: ChannelId): void {
    this.channel = ch;
    const s = this.stack(ch);
    if (!this.activeLayerId || !findLayer(s, this.activeLayerId)) this.activeLayerId = s.length ? s[s.length - 1].id : null;
    this.emit('meta');
  }

  setActiveLayer(id: string | null): void {
    this.activeLayerId = id;
    this.emit('meta');
  }

  // ------------------------------------------------------------ compositing

  invalidate(rect: Rect | null = null, channel: ChannelId | 'all' = this.channel): void {
    const chans = channel === 'all' ? ALL_CHANNELS : [channel];
    for (const ch of chans) {
      const cur = this.dirtyRects.get(ch);
      const r = rect ?? this.full;
      this.dirtyRects.set(ch, cur === undefined ? r : rectUnion(cur, r));
    }
    this.schedule();
  }

  /** regions composited but not yet announced with a 'pixels' event */
  private unannounced: Rect | null = null;

  private schedule(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.compositeDirty();
      const r = this.unannounced;
      this.unannounced = null;
      if (r) this.emit('pixels', r);
    });
  }

  /**
   * Composite all dirty regions now. Returns the union of updated rects. Listeners still get a
   * 'pixels' event on the next frame, so a synchronous flush (e.g. the 2D view reading the
   * composite) never hides a change from the 3D view.
   */
  flush(): Rect | null {
    const u = this.compositeDirty();
    if (u) this.schedule();
    return u;
  }

  private compositeDirty(): Rect | null {
    let union: Rect | null = null;
    const W = this.doc.width, H = this.doc.height;
    for (const [ch, rect] of this.dirtyRects) {
      if (!rect) continue;
      const r = rectIntersect(rect, this.full);
      this.dirtyRects.set(ch, null);
      if (!r) continue;
      let cache = this.caches.get(ch);
      if (!cache) {
        cache = new Uint8ClampedArray(W * H * 4);
        this.caches.set(ch, cache);
      }
      const out = compositeStack(this.stack(ch), this.store, W, H, { region: r });
      for (let y = 0; y < r.h; y++) cache.set(out.data.subarray(y * r.w * 4, (y + 1) * r.w * 4), ((r.y + y) * W + r.x) * 4);
      this.updatePreview(ch, r);
      union = rectUnion(union, r);
    }
    if (union) this.unannounced = rectUnion(this.unannounced, union);
    return union;
  }

  /** Full-size straight RGBA composite of a channel (up to date after flush). */
  composite(ch: ChannelId = this.channel): Uint8ClampedArray {
    if (!this.caches.has(ch) || this.dirtyRects.get(ch)) this.flush();
    return this.caches.get(ch)!;
  }

  private updatePreview(ch: ChannelId, r: Rect): void {
    const W = this.doc.width;
    const col = this.caches.get('color');
    const hasMask = this.doc.kind === 'skin' && !!this.doc.stacks.mask?.length;
    if ((ch === 'color' || ch === 'mask') && col) {
      const mask = hasMask ? this.caches.get('mask') : null;
      const bg = this.doc.kind === 'camo' ? 128 : 0;
      const P = this.previewColor;
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++) {
          const i = (y * W + x) * 4;
          const a = col[i + 3] / 255;
          P[i] = col[i] * a + bg * (1 - a);
          P[i + 1] = col[i + 1] * a + bg * (1 - a);
          P[i + 2] = col[i + 2] * a + bg * (1 - a);
          if (mask) {
            const ma = mask[i + 3] / 255;
            P[i + 3] = (0.299 * mask[i] + 0.587 * mask[i + 1] + 0.114 * mask[i + 2]) * ma;
          } else P[i + 3] = 255;
        }
    }
    if ((ch === 'specular' || ch === 'gloss') && (this.doc.stacks.specular?.length || this.doc.stacks.gloss?.length)) {
      if (!this.previewSpec) this.previewSpec = new Uint8ClampedArray(this.doc.width * this.doc.height * 4);
      const sp = this.caches.get('specular'), gl = this.caches.get('gloss');
      const S = this.previewSpec;
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++) {
          const i = (y * W + x) * 4;
          if (sp) {
            const a = sp[i + 3] / 255;
            S[i] = sp[i] * a; S[i + 1] = sp[i + 1] * a; S[i + 2] = sp[i + 2] * a;
          }
          S[i + 3] = gl && this.doc.stacks.gloss?.length ? (0.299 * gl[i] + 0.587 * gl[i + 1] + 0.114 * gl[i + 2]) * (gl[i + 3] / 255) + 128 * (1 - gl[i + 3] / 255) : 255;
        }
    }
  }

  // ------------------------------------------------------------ structural edits

  /** Apply a structural change with undo support. `fn` mutates a deep copy of the document. */
  commit(label: string, fn: (d: DocumentData) => void, opts: { patches?: PixelPatch[]; invalidate?: Rect | null; channel?: ChannelId | 'all' } = {}): void {
    const before = this.doc;
    const after = cloneStructure(before);
    fn(after);
    after.meta.modifiedAt = new Date().toISOString();
    this.doc = after;
    this.history.push({ label, time: Date.now(), before, after, patches: opts.patches ?? [], bytes: entryBytes(opts.patches ?? []) });
    this.dirty = true;
    if (this.activeLayerId && !findLayer(this.stack(), this.activeLayerId)) {
      const s = this.stack();
      this.activeLayerId = s.length ? s[s.length - 1].id : null;
    }
    // an explicit region or channel is respected; otherwise only what visibly changed is redone
    if (opts.invalidate !== undefined || opts.channel !== undefined) this.invalidate(opts.invalidate ?? null, opts.channel ?? 'all');
    else this.invalidateChanges(before, after, opts.patches ?? []);
    this.emit('structure');
    this.emit('history');
  }

  // ------------------------------------------------------------ what an edit changed

  /**
   * Buffers made empty by newRasterLayer. They are only skipped while a scan confirms they are
   * still fully transparent, so a missed write can never hide a change.
   */
  private maybeBlank = new Set<string>();

  private isBlank(id: string, memo: Map<string, boolean>): boolean {
    if (!this.maybeBlank.has(id)) return false;
    const known = memo.get(id);
    if (known !== undefined) return known;
    const b = this.store.get(id);
    let blank = !!b;
    if (b) for (let i = 3; i < b.data.length; i += 4) if (b.data[i]) { blank = false; break; }
    if (!blank) this.maybeBlank.delete(id);
    memo.set(id, blank);
    return blank;
  }

  /**
   * What a stack renders from: the layer tree without names, ids, lock, collapsed state or
   * recipes, and without empty layers (unless one is the base of a clipping mask). Pixel
   * content is covered by the buffer ids, which change whenever pixels change outside strokes and
   * patches. Equal keys mean an edit cannot change the composite.
   */
  private renderKey(layers: Layer[], memo: Map<string, boolean>): string {
    const strip = (list: Layer[]): unknown[] => {
      const out: unknown[] = [];
      list.forEach((l, i) => {
        if (l.type === 'raster' && !l.mask && !effectsActive(l.effects) && !list[i + 1]?.clip && this.isBlank(l.pixels, memo)) return;
        const { id: _id, name: _name, locked: _locked, preserved: _preserved, role: _role, ...rest } = l;
        if (l.type === 'group') out.push({ ...rest, collapsed: undefined, children: strip(l.children) });
        else out.push(rest);
      });
      return out;
    };
    // the 3D preview also depends on whether a channel has layers at all (e.g. the camo mask)
    return `${layers.length ? 'layers' : 'none'}:${JSON.stringify(strip(layers))}`;
  }

  /**
   * Document region that a pixel patch can affect in one channel: the patched rectangle moved to
   * where its untransformed raster or mask sits; the whole document when the buffer is used in any
   * other way or the stack has layer effects (they reach beyond the changed pixels); null when the
   * channel does not use the buffer.
   */
  private patchRegion(layers: Layer[], p: PixelPatch): Rect | null {
    const json = JSON.stringify(layers);
    if (!json.includes(`"${p.id}"`)) return null;
    let region: Rect | null = null, mapped = 0, effects = false;
    walkLayers(layers, (l) => {
      if (effectsActive(l.effects)) effects = true;
      if (l.type === 'raster' && l.pixels === p.id && isUntransformed(l)) {
        region = rectUnion(region, { x: l.bounds.x + p.rect.x, y: l.bounds.y + p.rect.y, w: p.rect.w, h: p.rect.h });
        mapped++;
      }
      if (l.mask?.pixels === p.id) {
        region = rectUnion(region, { x: l.mask.bounds.x + p.rect.x, y: l.mask.bounds.y + p.rect.y, w: p.rect.w, h: p.rect.h });
        mapped++;
      }
    });
    // every use of the buffer must have been mapped, else redo everything
    const uses = json.split(`"${p.id}"`).length - 1;
    if (effects || mapped !== uses || !region) return this.full;
    return region;
  }

  /** Invalidate only the channels and regions that an edit from `before` to `after` changed. */
  private invalidateChanges(before: DocumentData, after: DocumentData, patches: PixelPatch[]): void {
    const memo = new Map<string, boolean>();
    const resized = before.width !== after.width || before.height !== after.height;
    for (const ch of ALL_CHANNELS) {
      const a = before.stacks[ch] ?? [], b = after.stacks[ch] ?? [];
      if (resized || this.renderKey(a, memo) !== this.renderKey(b, memo)) {
        this.invalidate(null, ch);
        continue;
      }
      for (const p of patches) {
        const r = this.patchRegion(b, p);
        if (r) this.invalidate(r, ch);
      }
    }
  }

  /** Change a layer's properties (undoable). */
  updateLayer(id: string, patch: Partial<Layer> | ((l: Layer) => void), label = 'Change layer'): void {
    this.commit(label, (d) => {
      for (const ch of ALL_CHANNELS) {
        const f = findLayer(d.stacks[ch] ?? [], id);
        if (f) {
          if (typeof patch === 'function') patch(f.layer);
          else Object.assign(f.layer, patch);
          return;
        }
      }
    });
  }

  addBuffer(buf: PixelBuffer): string {
    const id = newId('b');
    this.store.set(id, buf);
    return id;
  }

/**
   * Insert layers above the active layer (or at top) in the current channel. With underPaint
   * (generated patterns) they go below an active Paint layer, so existing paint stays visible,
   * and next to a group rather than inside it.
   */
  insertLayers(layers: Layer[], label: string, channel: ChannelId = this.channel, opts: { underPaint?: boolean } = {}): void {
    this.commit(label, (d) => {
      const stack = (d.stacks[channel] ??= []);
      const act = this.activeLayerId ? findLayer(stack, this.activeLayerId) : null;
      if (opts.underPaint) {
        if (act) act.siblings.splice(act.layer.role === 'paint' ? act.index : act.index + 1, 0, ...layers);
        else {
          const pi = stack.findIndex((l) => l.role === 'paint');
          stack.splice(pi >= 0 ? pi : stack.length, 0, ...layers);
        }
      } else if (act && act.layer.type !== 'group') act.siblings.splice(act.index + 1, 0, ...layers);
      else if (act && act.layer.type === 'group') act.layer.children.push(...layers);
      else stack.push(...layers);
    });
    if (channel === this.channel) this.activeLayerId = layers[layers.length - 1]?.id ?? this.activeLayerId;
    this.emit('meta');
  }

  newRasterLayer(name = 'Layer', fill?: [number, number, number, number]): RasterLayer {
    const W = this.doc.width, H = this.doc.height;
    const data = new Uint8ClampedArray(W * H * 4);
    if (fill) for (let i = 0; i < W * H; i++) data.set(fill, i * 4);
    const id = this.addBuffer({ width: W, height: H, data });
    if (!fill || fill[3] === 0) this.maybeBlank.add(id);
    return { ...baseLayer(name, { role: 'paint' }), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H } };
  }

  // ------------------------------------------------------------ strokes (in-place pixel edits)

  /**
   * Prepare a layer for painting: it must be an untransformed raster covering the document.
   * Converts (undoably) when needed. Returns the buffer to paint into, or null if not paintable.
   */
  paintTarget(layerId: string | null = this.activeLayerId): { layer: RasterLayer; buffer: PixelBuffer } | null {
    if (!layerId) return null;
    const found = findLayer(this.stack(), layerId);
    if (!found) return null;
    const l = found.layer;
    if (l.locked || !isPixelLayer(l)) return null;
    const W = this.doc.width, H = this.doc.height;
    const buf = this.store.get(l.pixels);
    const fullSize = l.type === 'raster' && l.bounds.x === 0 && l.bounds.y === 0 && buf?.width === W && buf?.height === H && !(l.transform && (l.transform.tx || l.transform.ty || l.transform.sx !== 1 || l.transform.sy !== 1 || l.transform.rotation));
    if (!fullSize) {
      // rasterise into a full-canvas buffer (keeps the layer id, mask and effects)
      const { rect, buffer } = rasterizePixelLayer(l as PixelLayer, this.store);
      const data = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < buffer.height; y++) {
        const dy = rect.y + y;
        if (dy < 0 || dy >= H) continue;
        for (let x = 0; x < buffer.width; x++) {
          const dx = rect.x + x;
          if (dx < 0 || dx >= W) continue;
          data.set(buffer.data.subarray((y * buffer.width + x) * 4, (y * buffer.width + x) * 4 + 4), (dy * W + dx) * 4);
        }
      }
      const id = this.addBuffer({ width: W, height: H, data });
      this.commit(l.type === 'raster' ? 'Prepare layer for painting' : `Rasterize ${l.type} layer`, (d) => {
        const f = findLayer(d.stacks[this.channel] ?? [], layerId)!;
        const old = f.layer as PixelLayer;
        const replacement: RasterLayer = {
          id: old.id, name: old.name, visible: old.visible, opacity: old.opacity, blend: old.blend, locked: old.locked, clip: old.clip,
          mask: old.mask, effects: old.effects, role: old.role, preserved: old.type === 'raster' ? old.preserved : undefined,
          type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H },
        };
        f.siblings[f.index] = replacement;
      });
    }
    const l2 = findLayer(this.stack(), layerId)!.layer as RasterLayer;
    return { layer: l2, buffer: this.store.get(l2.pixels)! };
  }

  beginStroke(layerId: string, bufferId: string, label: string): void {
    const buf = this.store.get(bufferId);
    if (!buf) return;
    this.stroke = { layerId, bufferId, snapshot: new Uint8ClampedArray(buf.data), rect: null, label };
  }

  /** Report pixels changed during a stroke (doc coords). */
  strokeChanged(rect: Rect | null): void {
    if (!rect) return;
    if (this.stroke) this.stroke.rect = rectUnion(this.stroke.rect, rect);
    this.invalidate(rect, this.channel);
  }

  endStroke(): void {
    const s = this.stroke;
    this.stroke = null;
    if (!s) return;
    const buf = this.store.get(s.bufferId);
    if (!buf) return;
    const patch = makePatch(s.bufferId, s.snapshot, buf, s.rect);
    if (!patch) return;
    this.history.push({ label: s.label, time: Date.now(), before: this.doc, after: this.doc, patches: [patch], bytes: entryBytes([patch]) });
    this.maybeBlank.delete(s.bufferId);
    this.dirty = true;
    this.emit('history');
  }

  get inStroke(): boolean {
    return !!this.stroke;
  }

  /** Replace a buffer's pixels wholesale (filters); undoable as a patch. */
  replacePixels(bufferId: string, data: Uint8ClampedArray, label: string): void {
    const buf = this.store.get(bufferId);
    if (!buf || buf.data.length !== data.length) return;
    const snap = new Uint8ClampedArray(buf.data);
    buf.data.set(data);
    const patch = makePatch(bufferId, snap, buf);
    if (!patch) return;
    this.history.push({ label, time: Date.now(), before: this.doc, after: this.doc, patches: [patch], bytes: entryBytes([patch]) });
    this.dirty = true;
    this.invalidate(null, 'all');
    this.emit('history');
  }

  // ------------------------------------------------------------ undo / redo

  undo(): void {
    if (this.stroke) return;
    const e = this.history.undo();
    if (!e) return;
    applyPatches(this.store, e.patches, 'before');
    const prev = this.doc;
    this.doc = e.before;
    this.afterHistoryMove(prev, e.patches);
  }

  redo(): void {
    if (this.stroke) return;
    const e = this.history.redo();
    if (!e) return;
    applyPatches(this.store, e.patches, 'after');
    const prev = this.doc;
    this.doc = e.after;
    this.afterHistoryMove(prev, e.patches);
  }

  /** Jump to a history position (number of applied entries). */
  jumpTo(n: number): void {
    let cur = this.history.list().current;
    while (cur > n && this.history.canUndo) { this.undo(); cur--; }
    while (cur < n && this.history.canRedo) { this.redo(); cur++; }
  }

  private afterHistoryMove(prev: DocumentData, patches: PixelPatch[]): void {
    this.dirty = true;
    if (this.activeLayerId && !findLayer(this.stack(), this.activeLayerId)) {
      const s = this.stack();
      this.activeLayerId = s.length ? s[s.length - 1].id : null;
    }
    this.invalidateChanges(prev, this.doc, patches);
    this.emit('structure');
    this.emit('history');
  }

  /** Free pixel buffers no longer reachable from the document or its history. */
  collectGarbage(): number {
    const keep = documentBufferIds(this.doc);
    this.history.referencedBuffers().forEach((id) => keep.add(id));
    if (this.stroke) keep.add(this.stroke.bufferId);
    return this.store.collect(keep);
  }

  // ------------------------------------------------------------ selection

  setSelection(sel: Selection | null): void {
    this.selection = sel;
    this.emit('selection');
  }

  /** Selection value 0..1 at a pixel (1 everywhere when nothing is selected). */
  selAt(i: number): number {
    return this.selection ? this.selection.mask[i] / 255 : 1;
  }

  layerCount(): number {
    let n = 0;
    for (const ch of ALL_CHANNELS) walkLayers(this.doc.stacks[ch] ?? [], () => n++);
    return n;
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.listeners.clear();
  }
}
