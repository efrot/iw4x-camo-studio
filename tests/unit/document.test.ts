import { describe, expect, it } from 'vitest';
import { PixelStore, compositeStack, soloSet, pickLayerAt } from '../../src/shared/document/composite';
import type { DocumentData, Layer, RasterLayer, GroupLayer } from '../../src/shared/document/model';
import { baseLayer } from '../../src/shared/document/model';
import { History, applyPatches, makePatch } from '../../src/shared/document/history';
import { loadPack, loadProject, migrateManifest, registerMigration, saveProject, savePack, PROJECT_VERSION } from '../../src/shared/document/project';
import { buildZip, zipJson } from '../../src/shared/formats/zip';
import { encodePng } from '../../src/shared/formats/png';
import { writeIwi, IwiFormat } from '../../src/shared/formats/iwi';
import { renderDecal } from '../../src/shared/document/decal';
import { curveLut } from '../../src/shared/document/adjustments';

function solid(store: PixelStore, id: string, w: number, h: number, rgba: [number, number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  store.set(id, { width: w, height: h, data });
}

function raster(id: string, pixels: string, x: number, y: number, w: number, h: number, extra: Partial<RasterLayer> = {}): RasterLayer {
  return { ...baseLayer(id), id, type: 'raster', pixels, bounds: { x, y, w, h }, ...extra };
}

const px = (b: { width: number; data: Uint8ClampedArray }, x: number, y: number) => Array.from(b.data.slice((y * b.width + x) * 4, (y * b.width + x) * 4 + 4));

describe('compositor', () => {
  it('normal, multiply and opacity follow the W3C formulas', () => {
    const s = new PixelStore();
    solid(s, 'a', 4, 4, [200, 100, 50, 255]);
    solid(s, 'b', 4, 4, [128, 255, 0, 255]);
    const layers: Layer[] = [raster('A', 'a', 0, 0, 4, 4), raster('B', 'b', 0, 0, 4, 4, { blend: 'multiply' })];
    const out = compositeStack(layers, s, 4, 4);
    expect(px(out, 1, 1)).toEqual([Math.round((200 * 128) / 255), 100, 0, 255]);
    const half = compositeStack([layers[0], { ...layers[1], blend: 'normal', opacity: 0.5 } as Layer], s, 4, 4);
    [164, 177.5, 25, 255].forEach((v, i) => expect(Math.abs(px(half, 0, 0)[i] - v)).toBeLessThanOrEqual(1));
  });

  it('clipping masks use the base layer coverage and hide with the base', () => {
    const s = new PixelStore();
    solid(s, 'base', 2, 2, [255, 255, 255, 255]);
    solid(s, 'top', 4, 4, [255, 0, 0, 255]);
    const base = raster('base', 'base', 1, 1, 2, 2);
    const clipped = raster('clip', 'top', 0, 0, 4, 4, { clip: true });
    const out = compositeStack([base, clipped], s, 4, 4);
    expect(px(out, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(out, 1, 1)).toEqual([255, 0, 0, 255]);
    const hidden = compositeStack([{ ...base, visible: false }, clipped], s, 4, 4);
    expect(px(hidden, 1, 1)[3]).toBe(0);
    expect(px(hidden, 0, 0)[3]).toBe(0);
  });

  it('layer masks, fill layers and adjustment layers', () => {
    const s = new PixelStore();
    solid(s, 'm', 2, 4, [255, 255, 255, 255]); // mask: left half visible
    const fill: Layer = { ...baseLayer('fill'), type: 'fill', fill: { kind: 'solid', color: '#204080' }, mask: { pixels: 'm', bounds: { x: 0, y: 0, w: 2, h: 4 }, defaultValue: 0, enabled: true, linked: true } };
    let out = compositeStack([fill], s, 4, 4);
    expect(px(out, 0, 0)).toEqual([0x20, 0x40, 0x80, 255]);
    expect(px(out, 3, 0)[3]).toBe(0);
    const inv: Layer = { ...baseLayer('inv'), type: 'adjustment', adjustment: { kind: 'invert' } };
    out = compositeStack([fill, inv], s, 4, 4);
    expect(px(out, 0, 0)).toEqual([255 - 0x20, 255 - 0x40, 255 - 0x80, 255]);
    expect(px(out, 3, 3)[3]).toBe(0); // adjustments never add alpha
  });

  it('isolated groups differ from pass-through groups', () => {
    const s = new PixelStore();
    solid(s, 'bg', 2, 2, [100, 100, 100, 255]);
    solid(s, 'g', 2, 2, [200, 200, 200, 255]);
    const bg = raster('bg', 'bg', 0, 0, 2, 2);
    const child = raster('c', 'g', 0, 0, 2, 2, { blend: 'multiply' });
    const pass: GroupLayer = { ...baseLayer('grp'), type: 'group', blend: 'pass-through', children: [child], collapsed: false };
    const iso: GroupLayer = { ...pass, blend: 'normal' };
    const a = compositeStack([bg, pass], s, 2, 2);
    const b = compositeStack([bg, iso], s, 2, 2);
    expect(px(a, 0, 0)[0]).toBe(Math.round((100 * 200) / 255)); // multiplies with the backdrop
    expect(px(b, 0, 0)[0]).toBe(200); // multiply against transparent inside the group
  });

  it('transforms, effects and region rendering are consistent', () => {
    const s = new PixelStore();
    solid(s, 'sq', 8, 8, [255, 255, 255, 255]);
    const l = raster('sq', 'sq', 12, 12, 8, 8, {
      transform: { tx: 4, ty: 0, sx: 1, sy: 1, rotation: 0 },
      effects: { stroke: { enabled: true, size: 3, color: '#ff0000', opacity: 1, position: 'outside' } },
    });
    const full = compositeStack([l], s, 32, 32);
    expect(px(full, 16, 15)).toEqual([255, 255, 255, 255]); // moved right by 4
    expect(px(full, 13, 15)).toEqual([255, 0, 0, 255]); // outside stroke, 3px
    expect(px(full, 12, 15)[3]).toBe(0);
    const region = compositeStack([l], s, 32, 32, { region: { x: 10, y: 10, w: 10, h: 10 } });
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) expect(px(region, x, y)).toEqual(px(full, x + 10, y + 10));
  });

  it('solo sets and picking', () => {
    const s = new PixelStore();
    solid(s, 'a', 2, 2, [1, 2, 3, 255]);
    const a = raster('a', 'a', 0, 0, 2, 2);
    const g: GroupLayer = { ...baseLayer('g'), id: 'g', type: 'group', children: [a], collapsed: false };
    expect([...soloSet([g], 'a')].sort()).toEqual(['a', 'g']);
    expect(pickLayerAt([g], s, 1, 1)?.id).toBe('a');
    expect(pickLayerAt([g], s, 3, 3)).toBeNull();
  });

  it('curves pass through their control points', () => {
    const lut = curveLut([[0, 0], [64, 128], [255, 255]]);
    expect(lut[64]).toBe(128);
    expect(lut[0]).toBe(0);
    expect(lut[255]).toBe(255);
  });
});

describe('history', () => {
  it('records pixel patches and undoes/redoes them', () => {
    const s = new PixelStore();
    solid(s, 'p', 16, 16, [0, 0, 0, 255]);
    const buf = s.get('p')!;
    const snap = new Uint8ClampedArray(buf.data);
    buf.data.set([255, 0, 0, 255], (5 * 16 + 7) * 4);
    const patch = makePatch('p', snap, buf)!;
    expect(patch.rect).toEqual({ x: 7, y: 5, w: 1, h: 1 });
    const doc = { stacks: {} } as DocumentData;
    const h = new History(3);
    h.push({ label: 'paint', time: 0, before: doc, after: doc, patches: [patch], bytes: 10 });
    const e = h.undo()!;
    applyPatches(s, e.patches, 'before');
    expect(px(buf, 7, 5)).toEqual([0, 0, 0, 255]);
    applyPatches(s, h.redo()!.patches, 'after');
    expect(px(buf, 7, 5)).toEqual([255, 0, 0, 255]);
    for (let i = 0; i < 5; i++) h.push({ label: `x${i}`, time: 0, before: doc, after: doc, patches: [], bytes: 1 });
    expect(h.list().labels.length).toBe(3);
  });
});

function sampleDoc(s: PixelStore): DocumentData {
  solid(s, 'b1', 4, 4, [10, 20, 30, 255]);
  solid(s, 'b2', 2, 2, [255, 255, 255, 128]);
  return {
    id: 'doc1', name: 'Test', kind: 'skin', width: 4, height: 4,
    stacks: {
      color: [raster('l1', 'b1', 0, 0, 4, 4), { ...baseLayer('grp'), id: 'g1', type: 'group', collapsed: false, children: [raster('l2', 'b2', 1, 1, 2, 2, { blend: 'screen', opacity: 0.7 })] }],
      mask: [raster('m1', 'b2', 0, 0, 2, 2)],
    },
    target: { weaponId: 'cheytac', weaponName: 'Intervention', camoSlot: null, image: 'weapon_cheytac_new_col', specularImage: null },
    guides: [], meta: { author: 'me', description: '', createdAt: '2026-01-01T00:00:00Z', modifiedAt: '2026-01-01T00:00:00Z', tags: ['t'] },
  };
}

describe('project files', () => {
  it('round-trips structure and pixels', () => {
    const s = new PixelStore();
    const doc = sampleDoc(s);
    const bytes = saveProject(doc, s, { app: 'test' });
    const loaded = loadProject(bytes);
    expect(loaded.warnings).toEqual([]);
    expect(loaded.doc).toEqual(doc);
    expect(Array.from(loaded.buffers.get('b2')!.data)).toEqual(Array.from(s.get('b2')!.data));
  });

  it('rejects newer versions and drops unsafe or unknown content', () => {
    const s = new PixelStore();
    const doc = sampleDoc(s);
    const manifest = JSON.parse(new TextDecoder().decode(zipJson({ format: 'iw4camo', version: PROJECT_VERSION, app: 'x', savedAt: '', document: doc, buffers: { b1: { file: 'buffers/b1.png', width: 4, height: 4 } } })));
    (manifest.document.stacks.color as unknown[]).push({ type: 'script', id: 'evil', name: 'evil', code: 'alert(1)' });
    const png = encodePng({ width: 4, height: 4, data: s.get('b1')!.data });
    const evil = buildZipUnsafe({ 'project.json': zipJson(manifest), 'buffers/b1.png': png, '../../escape.txt': new Uint8Array([1]) });
    const loaded = loadProject(evil);
    expect(loaded.warnings.some((w) => /escape/.test(w))).toBe(true);
    expect(loaded.warnings.some((w) => /Unknown layer type/.test(w))).toBe(true);
    expect(loaded.doc.stacks.color!.find((l) => l.id === 'g1')).toBeDefined();
    // l2 referenced missing buffer b2 → skipped with a warning
    expect(loaded.warnings.some((w) => /missing pixel data/.test(w))).toBe(true);
    const newer = buildZip({ 'project.json': zipJson({ ...manifest, version: PROJECT_VERSION + 5 }) });
    expect(() => loadProject(newer)).toThrow(/newer/);
  });

  it('runs registered migrations in order', () => {
    registerMigration(0, (m) => ({ ...m, document: { ...(m.document as object), migrated: true } }));
    const { manifest, from } = migrateManifest({ format: 'iw4camo', version: 0, document: {} });
    expect(from).toBe(0);
    expect(manifest.version).toBe(PROJECT_VERSION);
    expect((manifest.document as { migrated?: boolean }).migrated).toBe(true);
  });

  it('packs projects, previews and game images', () => {
    const s = new PixelStore();
    const project = saveProject(sampleDoc(s), s, { app: 'test' });
    const iwi = writeIwi({ width: 8, height: 8, data: new Uint8ClampedArray(256).fill(200) }, { format: IwiFormat.DXT1 });
    const pack = savePack({ name: 'Pack', author: 'a', description: 'd', app: 't', items: [{ name: 'My camo', kind: 'skin', weaponName: 'Intervention', target: 'weapon_cheytac_new_col', project }], images: [{ name: 'weapon_camo_red_tiger.iwi', bytes: iwi }] });
    const loaded = loadPack(pack);
    expect(loaded.items).toHaveLength(1);
    expect(loaded.items[0].item.file).toBe('camos/My_camo.iw4camo');
    expect(loaded.images[0].name).toBe('weapon_camo_red_tiger.iwi');
    expect(() => savePack({ name: 'x', author: '', description: '', app: '', items: [], images: [{ name: '../x.iwi', bytes: iwi }] })).toThrow();
  });
});

describe('decals', () => {
  it('renders scaled, rotated and mirrored decals', () => {
    const src = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
    const base = { source: 's', sourceSize: [2, 1] as [number, number], x: 16, y: 16, scale: 4, rotation: 0, mirrorX: false, mirrorY: false, repeat: { enabled: false, spacingX: 0, spacingY: 0 }, tintAmount: 0 };
    const r = renderDecal(base, src, 32, 32);
    const at = (res: typeof r, x: number, y: number) => px(res.buffer, x - res.bounds.x, y - res.bounds.y);
    // 8×4 decal centred at 16,16 → x 12..20; left half red, right half blue (bilinear in between)
    expect(at(r, 13, 15)[0]).toBeGreaterThan(200);
    expect(at(r, 13, 15)[3]).toBeGreaterThan(180);
    expect(at(r, 18, 15)[2]).toBeGreaterThan(200);
    expect(at(r, 9, 16)[3]).toBe(0);
    const m = renderDecal({ ...base, mirrorX: true }, src, 32, 32);
    expect(at(m, 13, 15)[2]).toBeGreaterThan(200);
    const rot = renderDecal({ ...base, rotation: 90 }, src, 32, 32);
    expect(rot.bounds.h).toBeGreaterThan(rot.bounds.w);
  });
});

/** Writes a ZIP without path sanitising (to simulate a malicious file). */
function buildZipUnsafe(entries: Record<string, Uint8Array>): Uint8Array {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { zipSync } = require('fflate') as typeof import('fflate');
  return zipSync(entries);
}
