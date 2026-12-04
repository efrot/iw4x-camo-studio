import { beforeAll, describe, expect, it, vi } from 'vitest';

// design.ts reaches the app state, which reads the preload bridge when it loads; nothing here calls it.
vi.hoisted(() => {
  const g = globalThis as unknown as { window?: unknown };
  g.window ??= { studio: {} };
});
import { DocSession } from '../../src/renderer/src/engine/session';
import { commitLayerPreview, previewLayer } from '../../src/renderer/src/engine/layerOps';
import { endPreview, previewDoc } from '../../src/renderer/src/engine/design';
import { compositeStack, type PixelBuffer } from '../../src/shared/document/composite';
import { baseLayer, findLayer, type ChannelId, type DocumentData, type GroupLayer, type Layer, type RasterLayer } from '../../src/shared/document/model';

// The session composites on animation frames; nothing runs them here, flush() does the work.
beforeAll(() => {
  const g = globalThis as unknown as { requestAnimationFrame: (cb: () => void) => number; cancelAnimationFrame: (id: number) => void };
  g.requestAnimationFrame = () => 1;
  g.cancelAnimationFrame = () => undefined;
});

const W = 64, H = 64;
const CHANNELS: ChannelId[] = ['color', 'mask'];

function pattern(w: number, h: number, seed: number): PixelBuffer {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = (x * 7 + seed * 31) & 255;
      data[i + 1] = (y * 5 + seed * 17) & 255;
      data[i + 2] = ((x ^ y) * 3 + seed) & 255;
      data[i + 3] = (x + y + seed) % 5 === 0 ? 0 : 200 + ((x * y + seed) % 56);
    }
  return { width: w, height: h, data };
}

function session(): DocSession {
  const buffers = new Map<string, PixelBuffer>();
  const raster = (id: string, x: number, y: number, w: number, h: number, extra: Partial<RasterLayer> = {}): RasterLayer => {
    buffers.set(`b-${id}`, pattern(w, h, id.length * 13 + x));
    return { ...baseLayer(id), id, type: 'raster', pixels: `b-${id}`, bounds: { x, y, w, h }, ...extra };
  };
  buffers.set('b-mask', pattern(24, 24, 3));
  const group: GroupLayer = {
    ...baseLayer('Group'), id: 'grp', type: 'group', blend: 'pass-through', collapsed: false,
    children: [
      raster('base', 4, 4, 40, 40, { blend: 'multiply', opacity: 0.8, mask: { pixels: 'b-mask', bounds: { x: 10, y: 10, w: 24, h: 24 }, defaultValue: 255, enabled: true, linked: true } }),
      raster('clipped', 0, 0, 64, 64, { clip: true, blend: 'screen' }),
    ],
  };
  const doc: DocumentData = {
    id: 'd', name: 'inval', kind: 'skin', width: W, height: H,
    stacks: {
      color: [raster('bg', 0, 0, 64, 64), group, raster('offset', 20, 28, 30, 20, { opacity: 0.7 }), { ...baseLayer('Hue'), id: 'adj', type: 'adjustment', adjustment: { kind: 'hueSaturation', hue: 30, saturation: 0, lightness: 0, colorize: false } }],
      mask: [raster('mk', 0, 0, 64, 64)],
    },
    target: { weaponId: null, weaponName: null, camoSlot: null, image: null, specularImage: null }, guides: [],
    meta: { author: '', description: '', createdAt: '', modifiedAt: '', tags: [] },
  };
  const s = new DocSession(doc, buffers);
  s.flush();
  return s;
}

/** The incremental composite must always equal compositing everything from scratch. */
function expectUpToDate(s: DocSession): void {
  s.flush();
  for (const ch of CHANNELS) {
    const fresh = compositeStack(s.doc.stacks[ch] ?? [], s.store, W, H).data;
    expect(Array.from(s.composite(ch)), ch).toEqual(Array.from(fresh));
  }
}

const layerOf = (s: DocSession, id: string): Layer => findLayer(s.doc.stacks.color ?? [], id)!.layer;

describe('recompositing only what an edit changed', () => {
  it('skips edits that cannot change pixels', () => {
    const s = session();
    s.updateLayer('offset', { name: 'Renamed' }, 'Rename layer');
    expect(s.flush()).toBeNull();
    s.updateLayer('grp', { collapsed: true }, 'Collapse');
    expect(s.flush()).toBeNull();
    s.updateLayer('bg', { locked: true }, 'Lock');
    expect(s.flush()).toBeNull();
    // a new empty layer adds nothing to the picture
    s.setActiveLayer('offset');
    s.insertLayers([s.newRasterLayer('Empty')], 'New layer');
    expect(s.flush()).toBeNull();
    // and undoing those steps changes nothing either
    s.undo();
    s.undo();
    expect(s.flush()).toBeNull();
    expectUpToDate(s);
  });

  it('a stroke, its undo and redo touch only the painted area and stay correct', () => {
    const s = session();
    s.setActiveLayer('offset');
    const empty = s.newRasterLayer('Paint');
    s.insertLayers([empty], 'New layer');
    const buf = s.store.get(empty.pixels)!;
    s.beginStroke(empty.id, empty.pixels, 'Brush');
    for (let y = 30; y < 38; y++) for (let x = 12; x < 22; x++) buf.data.set([255, 0, 0, 255], (y * W + x) * 4);
    s.strokeChanged({ x: 12, y: 30, w: 10, h: 8 });
    s.endStroke();
    expectUpToDate(s);
    s.undo();
    const r = s.flush();
    expect(r).not.toBeNull();
    expect(r!.w * r!.h).toBeLessThan(W * H / 4);
    expectUpToDate(s);
    s.redo();
    expectUpToDate(s);
    // the layer has paint now, so removing it must recomposite
    s.undo();
    s.undo();
    expectUpToDate(s);
  });

  it('a filter on an offset layer, undone and redone, lands in the right place', () => {
    const s = session();
    const l = layerOf(s, 'offset') as RasterLayer;
    const before = s.store.get(l.pixels)!;
    const inverted = new Uint8ClampedArray(before.data);
    for (let i = 0; i < 10 * 4; i += 4) { inverted[i] = 255 - inverted[i]; inverted[i + 3] = 255; }
    s.replacePixels(l.pixels, inverted, 'Invert');
    expectUpToDate(s);
    s.undo();
    const r = s.flush()!;
    // the patch is in the layer's own pixels; the change is drawn at the layer's position
    expect(r.x).toBeGreaterThanOrEqual(20);
    expect(r.y).toBeGreaterThanOrEqual(28);
    expectUpToDate(s);
    s.redo();
    expectUpToDate(s);
  });

  it('a mask edit is placed by the mask bounds', () => {
    const s = session();
    const m = s.store.get('b-mask')!;
    const next = new Uint8ClampedArray(m.data);
    for (let i = 0; i < 24 * 4 * 3; i += 4) next[i] = 0;
    s.replacePixels('b-mask', next, 'Mask');
    expectUpToDate(s);
    s.undo();
    expectUpToDate(s);
    s.redo();
    expectUpToDate(s);
  });

  it('visibility, order, clipping and effects changes recomposite correctly', () => {
    const s = session();
    s.updateLayer('grp', { visible: false }, 'Hide');
    expectUpToDate(s);
    s.updateLayer('grp', { visible: true }, 'Show');
    expectUpToDate(s);
    s.commit('Move up', (d) => {
      const st = d.stacks.color!;
      const i = st.findIndex((l) => l.id === 'offset');
      [st[i - 1], st[i]] = [st[i], st[i - 1]];
    });
    expectUpToDate(s);
    // an empty layer between a clipping base and its clipped layer changes what is clipped
    s.commit('Insert under clipped', (d) => {
      const g = findLayer(d.stacks.color!, 'grp')!.layer as GroupLayer;
      const e = s.newRasterLayer('Empty');
      g.children.splice(1, 0, e);
    });
    expectUpToDate(s);
    s.undo();
    expectUpToDate(s);
    // with a layer effect in the stack, a pixel patch redoes the whole picture
    s.updateLayer('offset', { effects: { dropShadow: { enabled: true, color: '#000000', opacity: 0.8, distance: 6, angle: 120, size: 4 } } }, 'Shadow');
    expectUpToDate(s);
    const bg = layerOf(s, 'bg') as RasterLayer;
    const d2 = new Uint8ClampedArray(s.store.get(bg.pixels)!.data);
    d2.fill(90, 0, 64 * 4);
    s.replacePixels(bg.pixels, d2, 'Edit background');
    s.undo();
    expect(s.flush()).toEqual({ x: 0, y: 0, w: W, h: H });
    expectUpToDate(s);
    // the mask channel is left alone by colour edits
    s.updateLayer('offset', { opacity: 0.3 }, 'Opacity');
    expectUpToDate(s);
  });

  it('a slider preview that ends on the starting value leaves no preview picture behind', () => {
    const s = session();
    previewLayer(s, 'offset', (l) => { l.opacity = 0.1; });
    expectUpToDate(s);
    // the final value equals the value before the drag: nothing to record, but the picture must
    // go back from the preview to the original
    commitLayerPreview(s, 'offset', (l) => { l.opacity = 0.7; }, 'Opacity');
    expectUpToDate(s);
    previewDoc(s, (d) => { (findLayer(d.stacks.color!, 'grp')!.layer as GroupLayer).visible = false; });
    expectUpToDate(s);
    endPreview(s);
    expectUpToDate(s);
  });
});
