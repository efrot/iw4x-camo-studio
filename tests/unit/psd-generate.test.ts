import { describe, expect, it } from 'vitest';
import { writePsdUint8Array } from 'ag-psd';
import { PixelStore, compositeStack } from '../../src/shared/document/composite';
import type { DocumentData, GroupLayer, RasterLayer } from '../../src/shared/document/model';
import { baseLayer } from '../../src/shared/document/model';
import { exportPsd, importPsd } from '../../src/shared/document/psd';
import { STYLES, defaultParams } from '../../src/shared/generate/styles';
import { generatePattern, patternToLayers, flattenPattern } from '../../src/shared/generate/generator';
import { bakeSurface, paintDab3D, projectDecal, transferTexture, TexelGrid, triangleIslands } from '../../src/shared/mesh/surface';
import { buildChannelMaps, buildMenuSwatch, checkTarget, defaultTarget, encodeIwiImage } from '../../src/shared/export/textures';
import { readIwi, IwiFormat } from '../../src/shared/formats/iwi';

function gradientBuffer(w: number, h: number, alpha = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([(x * 255) / (w - 1), (y * 255) / (h - 1), 90, alpha], (y * w + x) * 4);
  return { width: w, height: h, data };
}

function richDoc(s: PixelStore): DocumentData {
  s.set('bg', gradientBuffer(64, 64));
  s.set('dots', gradientBuffer(20, 20, 200));
  const mask = new Uint8ClampedArray(20 * 20 * 4);
  for (let i = 0; i < 400; i++) { const v = (i % 20) * 12; mask.set([v, v, v, 255], i * 4); }
  s.set('mask', { width: 20, height: 20, data: mask });
  s.set('mk', gradientBuffer(64, 64));
  const r = (id: string, pixels: string, x: number, y: number, w: number, h: number, extra: Partial<RasterLayer> = {}): RasterLayer => ({ ...baseLayer(id), id, type: 'raster', pixels, bounds: { x, y, w, h }, ...extra });
  const group: GroupLayer = {
    ...baseLayer('Details'), id: 'grp', type: 'group', collapsed: false, blend: 'pass-through',
    children: [
      r('d1', 'dots', 10, 12, 20, 20, { blend: 'multiply', opacity: 0.8, mask: { pixels: 'mask', bounds: { x: 10, y: 12, w: 20, h: 20 }, defaultValue: 0, enabled: true, linked: true } }),
      r('d2', 'dots', 30, 30, 20, 20, { blend: 'screen', clip: true }),
    ],
  };
  return {
    id: 'd', name: 'psdtest', kind: 'skin', width: 64, height: 64,
    stacks: {
      color: [r('bg', 'bg', 0, 0, 64, 64), group, { ...baseLayer('Hue'), id: 'adj', type: 'adjustment', adjustment: { kind: 'hueSaturation', hue: 40, saturation: -20, lightness: 0, colorize: false } }],
      mask: [r('mk', 'mk', 0, 0, 64, 64)],
    },
    target: { weaponId: null, weaponName: null, camoSlot: null, image: null, specularImage: null }, guides: [],
    meta: { author: '', description: '', createdAt: '', modifiedAt: '', tags: [] },
  };
}

describe('PSD', () => {
  it('round-trips groups, masks, clipping, blend modes, adjustments and channel groups', () => {
    const s = new PixelStore();
    const doc = richDoc(s);
    const { bytes } = exportPsd(doc, s);
    const res = importPsd(bytes, { fileName: 'x.psd', kind: 'skin' });
    const color = res.doc.stacks.color!;
    expect(color.map((l) => l.type)).toEqual(['raster', 'group', 'adjustment']);
    const g = color[1] as GroupLayer;
    expect(g.blend).toBe('pass-through');
    expect(g.children.map((c) => c.blend)).toEqual(['multiply', 'screen']);
    expect(g.children[1].clip).toBe(true);
    expect(g.children[0].mask?.bounds).toEqual({ x: 10, y: 12, w: 20, h: 20 });
    expect(g.children[0].opacity).toBeCloseTo(0.8, 2);
    expect(color[2].type === 'adjustment' && color[2].adjustment).toMatchObject({ kind: 'hueSaturation', hue: 40, saturation: -20 });
    expect(res.doc.stacks.mask).toHaveLength(1);
    // our render of the imported file equals the composite we stored in it
    expect(res.report.fidelity.compared).toBe(true);
    expect(res.report.fidelity.matchingPixels).toBeGreaterThan(0.99);
    const store2 = new PixelStore();
    res.buffers.forEach((b, id) => store2.set(id, b));
    const a = compositeStack(doc.stacks.color!, s, 64, 64), b = compositeStack(color, store2, 64, 64);
    let maxDiff = 0;
    for (let i = 0; i < a.data.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a.data[i] - b.data[i]));
    expect(maxDiff).toBeLessThanOrEqual(2);
  });

  it('writes and reads PSB', () => {
    const s = new PixelStore();
    const { bytes } = exportPsd(richDoc(s), s, { psb: true });
    const res = importPsd(bytes, { fileName: 'x.psb', kind: 'skin' });
    expect(res.report.psb).toBe(true);
    expect(res.doc.stacks.color).toHaveLength(3);
  });

  it('reports unsupported features and keeps them for export', () => {
    const img = gradientBuffer(16, 16);
    const psd = writePsdUint8Array({
      width: 16, height: 16,
      children: [
        { name: 'base', left: 0, top: 0, right: 16, bottom: 16, imageData: img },
        { name: 'filter', adjustment: { type: 'photo filter', color: { r: 255, g: 128, b: 0 }, density: 25, preserveLuminosity: true } },
        { name: 'dissolve', left: 0, top: 0, right: 16, bottom: 16, imageData: img, blendMode: 'dissolve' },
        { name: 'bevelled', left: 0, top: 0, right: 16, bottom: 16, imageData: img, effects: { bevel: { enabled: true, size: { units: 'Pixels', value: 5 } } } },
      ],
    }, { noBackground: true });
    const res = importPsd(psd, { fileName: 'f.psd', kind: 'camo' });
    const statuses = res.report.issues.map((i) => `${i.feature}:${i.status}`);
    expect(statuses).toContain('Adjustment: photo filter:preserved');
    expect(statuses.some((s) => s.startsWith('Blend mode "dissolve"'))).toBe(true);
    expect(statuses).toContain('bevel:preserved');
    const store = new PixelStore();
    res.buffers.forEach((b, id) => store.set(id, b));
    const again = importPsd(exportPsd(res.doc, store).bytes, { fileName: 'g.psd', kind: 'camo' });
    expect(again.report.issues.map((i) => i.feature)).toContain('Adjustment: photo filter');
    expect(again.report.issues.map((i) => i.feature)).toContain('bevel');
  });
});

describe('procedural generator', () => {
  it('every style is periodic, bounded and deterministic', () => {
    const out1 = new Float32Array(8), out2 = new Float32Array(8);
    for (const st of STYLES) {
      const p = defaultParams(st);
      for (let t = 0; t < 40; t++) {
        const x = (t * 0.731) % 3, y = (t * 0.419) % 3;
        out1.fill(0); out2.fill(0);
        st.field(x, y, 3, 3, 1234, p, out1);
        st.field(x + 3, y, 3, 3, 1234, p, out2);
        for (let k = 1; k < st.palette.length; k++) {
          expect(out1[k], `${st.id} x-periodic`).toBeCloseTo(out2[k], 4);
          expect(out1[k]).toBeGreaterThanOrEqual(0);
          expect(out1[k]).toBeLessThanOrEqual(1.0001);
        }
        out2.fill(0);
        st.field(x, y + 3, 3, 3, 1234, p, out2);
        for (let k = 1; k < st.palette.length; k++) expect(out1[k], `${st.id} y-periodic`).toBeCloseTo(out2[k], 4);
      }
    }
  });

  it('produces editable per-colour layers', () => {
    const req = { style: 'woodland', seed: 7, params: {}, palette: [], scale: 2, space: 'tile' as const, width: 32, height: 32 };
    const r = generatePattern(req);
    const again = generatePattern(req);
    expect(Array.from(r.coverage[2])).toEqual(Array.from(again.coverage[2]));
    const { group, buffers } = patternToLayers(r, req);
    expect(group.children.length).toBeGreaterThanOrEqual(2);
    expect(buffers.size).toBe(group.children.length);
    expect(flattenPattern(r).data[3]).toBe(255);
  });
});

/** Two separate quads side by side in UV space, forming one continuous strip in 3D. */
function quadStrip() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0]);
  const normals = new Float32Array(24).map((_, i) => (i % 3 === 2 ? 1 : 0));
  // second quad is placed on the right half of the texture but flipped horizontally in UV
  const uvs = new Float32Array([0, 1, 0.45, 1, 0.45, 0, 0, 0, 1, 1, 0.55, 1, 0.55, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return { positions, normals, uvs, indices };
}

describe('surface baking and 3D tools', () => {
  it('bakes positions, islands and paints across a UV seam', () => {
    const prim = quadStrip();
    expect(triangleIslands(prim).count).toBe(2);
    const bake = bakeSurface([prim], 64, 32, 2);
    expect(bake.islandCount).toBe(2);
    const covered = bake.valid.reduce((n, v) => n + (v === 1 ? 1 : 0), 0);
    expect(covered).toBeGreaterThan(64 * 32 * 0.85);
    const grid = new TexelGrid(bake, 0.1);
    const buf = { width: 64, height: 32, data: new Uint8ClampedArray(64 * 32 * 4) };
    // a dab at the 3D seam (x=1) must paint both islands: left quad near u=0.45, right quad near u=1.0
    paintDab3D(grid, buf, { center: [1, 0.5, 0], radius: 0.2, hardness: 1, flow: 1, color: [255, 0, 0], viewDir: [0, 0, 1] });
    const alphaAt = (x: number, y: number) => buf.data[(y * 64 + x) * 4 + 3];
    expect(alphaAt(27, 16)).toBe(255);
    expect(alphaAt(62, 16)).toBe(255);
    expect(alphaAt(40, 16)).toBe(0);
    expect(alphaAt(5, 16)).toBe(0);
    // facing test: dab seen from behind paints nothing
    const buf2 = { width: 64, height: 32, data: new Uint8ClampedArray(64 * 32 * 4) };
    expect(paintDab3D(grid, buf2, { center: [1, 0.5, 0], radius: 0.2, hardness: 1, flow: 1, color: [255, 0, 0], viewDir: [0, 0, -1] })).toBeNull();
  });

  it('projects decals continuously over islands and transfers textures between models', () => {
    const bake = bakeSurface([quadStrip()], 64, 32, 2);
    const img = { width: 2, height: 2, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255]) };
    const out = projectDecal(bake, img, { origin: [1, 0.5, 0], right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1], halfWidth: 0.5, halfHeight: 0.4, depth: 1 });
    const at = (x: number, y: number) => Array.from(out.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
    expect(at(25, 10)[3]).toBe(255); // left island (x≈0.9 in 3D) gets the left (red) half of the decal
    expect(at(25, 10)[0]).toBeGreaterThan(at(25, 10)[1]);
    expect(at(62, 10)[3]).toBe(255); // right island (x≈1.05) continues with the right (green) half
    expect(at(62, 10)[1]).toBeGreaterThan(at(62, 10)[0]);
    expect(at(40, 10)[3]).toBe(0);
    const tex = { width: 64, height: 32, data: new Uint8ClampedArray(64 * 32 * 4) };
    for (let i = 0; i < 64 * 32; i++) tex.data.set([i % 64 * 4, 0, 0, 255], i * 4);
    const t = transferTexture({ bake }, tex, { bake }, 'whole');
    expect(t.buffer.data[(16 * 64 + 10) * 4]).toBe(tex.data[(16 * 64 + 10) * 4]);
  });
});

describe('texture export', () => {
  it('builds colour maps with the mask in alpha and encodes IWI', () => {
    const s = new PixelStore();
    const doc = richDoc(s);
    const maps = buildChannelMaps(doc, s);
    expect(maps.hasMask).toBe(true);
    expect(maps.color.data[3]).toBe(Math.round(0.299 * 0 + 0.587 * 0 + 0.114 * 90));
    const t = defaultTarget(doc, 'weapon_test_col', null, true);
    expect(t.format).toBe('DXT5');
    expect(checkTarget(t, maps.color, { hasMask: true }).errors).toEqual([]);
    const iwi = readIwi(encodeIwiImage(maps.color, t));
    expect(iwi.header.format).toBe(IwiFormat.DXT5);
    expect(iwi.header.width).toBe(64);
    expect(checkTarget({ ...t, width: 100, height: 64 }, maps.color).errors.join()).toMatch(/power-of-two/);
    expect(checkTarget({ ...t, name: 'Bad Name' }, maps.color).errors.join()).toMatch(/invalid/);
    const sw = buildMenuSwatch(maps.color);
    expect([sw.width, sw.height]).toEqual([408, 152]);
  });
});
