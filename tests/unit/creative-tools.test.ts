import { describe, expect, it } from 'vitest';
import { borderColor, hasTransparency, limitSize, makeSeamless, opaqueBounds, removeBackground, seamReport, trimTransparent } from '../../src/shared/design/imageTools';
import { migrateWorkspace, viewFor } from '../../src/renderer/src/state/workspace';
import { DESIGN_PRESETS } from '../../src/shared/design/presets';
import { flattenPattern, generatePattern } from '../../src/shared/generate/generator';

type Buf = { width: number; height: number; data: Uint8ClampedArray };
function buffer(w: number, h: number, f: (x: number, y: number) => [number, number, number, number]): Buf {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
}
const alphaAt = (b: Buf, x: number, y: number) => b.data[(y * b.width + x) * 4 + 3];

/** A logo on a white sheet: orange disc, dark bar, and a white hole inside the disc. */
function logo(): Buf {
  return buffer(120, 80, (x, y) => {
    const d = (x - 40) ** 2 + (y - 40) ** 2;
    if (d < 6 ** 2) return [255, 255, 255, 255]; // hole: white but enclosed
    if (d < 25 ** 2) return [255, 122, 26, 255];
    if (x > 75 && x < 110 && y > 30 && y < 50) return [20, 20, 24, 255];
    return [255, 255, 255, 255];
  });
}

describe('logo clean-up', () => {
  it('removes the background colour connected to the border and keeps the artwork', () => {
    const src = logo();
    expect(hasTransparency(src)).toBe(false);
    expect(borderColor(src)).toEqual([255, 255, 255]);
    const r = removeBackground(src, { tolerance: 30, softness: 10 });
    expect(r.removed).toBeGreaterThan(120 * 80 * 0.5);
    expect(alphaAt(r.buffer, 0, 0)).toBe(0);
    expect(alphaAt(r.buffer, 119, 79)).toBe(0);
    expect(alphaAt(r.buffer, 40, 25)).toBe(255); // disc
    expect(alphaAt(r.buffer, 90, 40)).toBe(255); // bar
    // the enclosed white hole is not connected to the border, so it stays
    expect(alphaAt(r.buffer, 40, 40)).toBe(255);
    // "everywhere" removes it too
    const g = removeBackground(src, { tolerance: 30, softness: 10, global: true });
    expect(alphaAt(g.buffer, 40, 40)).toBe(0);
    expect(alphaAt(g.buffer, 40, 25)).toBe(255);
  });

  it('trims empty borders and limits the size', () => {
    const r = removeBackground(logo(), { tolerance: 30, softness: 0 }).buffer;
    const box = opaqueBounds(r)!;
    expect(box.x).toBeGreaterThanOrEqual(14);
    expect(box.x + box.w).toBeLessThanOrEqual(111);
    const t = trimTransparent(r, 2);
    expect(t.width).toBe(box.w + 4);
    expect(t.height).toBe(box.h + 4);
    const big = buffer(900, 300, () => [10, 20, 30, 255]);
    const small = limitSize(big, 256);
    expect(Math.max(small.width, small.height)).toBe(256);
    expect(small.width / small.height).toBeCloseTo(3, 1);
  });
});

describe('tile seams', () => {
  it('finds no seam in a pattern that repeats exactly', () => {
    const W = 128;
    const wave = buffer(W, W, (x, y) => {
      const v = 128 + 90 * Math.sin((2 * Math.PI * 3 * x) / W) * Math.cos((2 * Math.PI * 2 * y) / W);
      return [v, v * 0.8, 255 - v, 255];
    });
    const r = seamReport(wave);
    expect(r.verdict).toBe('seamless');
    expect(r.ratio).toBeLessThan(1.4);
  });

  it('does not mistake the hard edges of a blocky digital camo for a seam', () => {
    const W = 128, cell = 16;
    const pal = [[40, 50, 30], [90, 100, 60], [150, 140, 100], [20, 22, 18]];
    const digital = buffer(W, W, (x, y) => {
      const k = (Math.floor(x / cell) * 7 + Math.floor(y / cell) * 13 + ((Math.floor(x / cell) * Math.floor(y / cell)) % 3)) % 4;
      return [...pal[k], 255] as [number, number, number, number];
    });
    expect(seamReport(digital).verdict).toBe('seamless');
  });

  it('finds the seam of a photo-like gradient, and "blend the edges" removes it', () => {
    const W = 128;
    // a left-to-right ramp with soft noise: every row jumps from bright back to dark at the wrap
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 6;
    const ramp = buffer(W, W, (x, y) => {
      const v = 20 + (200 * x) / (W - 1) + rnd();
      return [v, 90 + (y % 16), 60, 255];
    });
    const before = seamReport(ramp);
    expect(before.verdict).toBe('visible');
    // the red channel drops by 200 at the wrap: 200 / 3 channels
    expect(before.horizontal).toBeGreaterThan(60);
    const fixed = { width: W, height: W, data: makeSeamless(ramp.data, W, W, 1) };
    const after = seamReport(fixed);
    expect(after.verdict).toBe('seamless');
    expect(after.horizontal).toBeLessThan(before.horizontal / 10);
    // the middle of the tile is untouched
    const mid = ((W / 2) * W + W / 2) * 4;
    expect(Array.from(fixed.data.subarray(mid, mid + 4))).toEqual(Array.from(ramp.data.subarray(mid, mid + 4)));
  });
});

describe('library designs as camo tiles', () => {
  it('every design repeats without a visible seam', () => {
    const seams: string[] = [];
    for (const p of DESIGN_PRESETS) {
      const r = generatePattern({ style: p.spec.base.style, seed: p.spec.base.seed, params: p.spec.base.params, palette: p.spec.base.palette, scale: p.spec.base.scale, space: 'tile', width: 128, height: 128 });
      const rep = seamReport(flattenPattern(r));
      if (rep.verdict !== 'seamless') seams.push(`${p.id}: ${rep.verdict} (${rep.ratio.toFixed(2)})`);
    }
    expect(seams).toEqual([]);
  });
});

describe('workspace modes', () => {
  it('maps the 0.1 workspaces to the new modes', () => {
    expect(migrateWorkspace('beginner')).toBe('quick');
    expect(migrateWorkspace('paint3d')).toBe('advanced');
    expect(migrateWorkspace('texture')).toBe('advanced');
    expect(migrateWorkspace('creative')).toBe('creative');
    expect(migrateWorkspace(undefined)).toBe('quick');
    expect(migrateWorkspace('something-else')).toBe('quick');
  });

  it('Quick Create shows the 3D weapon; Advanced Studio adds the flat texture', () => {
    expect(viewFor('quick', 'advanced', 'split')).toBe('3d');
    expect(viewFor('advanced', 'quick', '3d')).toBe('split');
    // a layout the user picked is kept
    expect(viewFor('advanced', 'creative', '3d')).toBe('3d');
    expect(viewFor('creative', 'advanced', '2d')).toBe('2d');
  });
});
