import { describe, expect, it } from 'vitest';
import { DESIGN_CATEGORIES, DESIGN_PRESETS, searchDesigns, similarDesigns } from '../../src/shared/design/presets';
import { STYLE_MAP } from '../../src/shared/generate/styles';
import { flattenPattern, generatePattern } from '../../src/shared/generate/generator';
import { colorDistance, contrastRatio, dominantColors, fitPalette, harmony, hexToRgb, isHexColor, luminance, rgbToHex } from '../../src/shared/design/color';
import { FINISHES, mapPaletteToStyle, renderFinish, sanitizeDesign } from '../../src/shared/design/spec';
import { DEFAULT_PREFS, designVariations, mixDesigns, randomizeDesign, recolorDesign } from '../../src/shared/design/designer';

describe('design library', () => {
  it('has at least 200 distinct presets in every category', () => {
    expect(DESIGN_PRESETS.length).toBeGreaterThanOrEqual(200);
    const ids = new Set(DESIGN_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(DESIGN_PRESETS.length);
    // no two presets share the same recipe (style + palette + params + scale + overlay + finishes)
    const recipes = new Set(DESIGN_PRESETS.map((p) => JSON.stringify([p.spec.base.style, p.spec.base.palette, p.spec.base.params, p.spec.base.scale, p.spec.overlay?.style, p.spec.finishes.map((f) => f.id)])));
    expect(recipes.size).toBe(DESIGN_PRESETS.length);
    for (const c of DESIGN_CATEGORIES) expect(DESIGN_PRESETS.filter((p) => p.category === c.id).length).toBeGreaterThanOrEqual(20);
  });

  it('every preset is valid and renders a visible, non-uniform pattern', () => {
    for (const p of DESIGN_PRESETS) {
      const st = STYLE_MAP.get(p.spec.base.style);
      expect(st, p.id).toBeTruthy();
      expect(p.spec.base.palette.length, p.id).toBe(st!.palette.length);
      expect(p.spec.base.palette.every(isHexColor), p.id).toBe(true);
      for (const k of Object.keys(p.spec.base.params)) expect(st!.params.some((d) => d.key === k), `${p.id} param ${k}`).toBe(true);
      expect(sanitizeDesign(JSON.parse(JSON.stringify(p.spec))), p.id).toEqual(p.spec);
      const r = generatePattern({ style: p.spec.base.style, seed: p.spec.base.seed, params: p.spec.base.params, palette: p.spec.base.palette, scale: p.spec.base.scale, space: 'tile', width: 96, height: 96 });
      const img = flattenPattern(r);
      const seen = new Set<string>();
      for (let i = 0; i < img.data.length; i += 4 * 2) seen.add(`${img.data[i] >> 3},${img.data[i + 1] >> 3},${img.data[i + 2] >> 3}`);
      expect(seen.size, `${p.id} renders more than one colour`).toBeGreaterThan(1);
    }
  });

  it('search and similar designs work', () => {
    expect(searchDesigns('tiger').length).toBeGreaterThan(5);
    expect(searchDesigns('gold marble').some((p) => p.id === 'black-gold-marble')).toBe(true);
    expect(searchDesigns('zzzz')).toHaveLength(0);
    const tiger = DESIGN_PRESETS.find((p) => p.id === 'red-tiger-inspired')!;
    const sim = similarDesigns(tiger);
    expect(sim.length).toBeGreaterThan(3);
    expect(sim.every((s) => s.id !== tiger.id)).toBe(true);
  });
});

describe('colour tools', () => {
  it('converts and measures colours', () => {
    expect(rgbToHex(hexToRgb('#ff7a1a'))).toBe('#ff7a1a');
    expect(rgbToHex(hexToRgb('#abc'))).toBe('#aabbcc');
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(colorDistance('#ff0000', '#ff0000')).toBe(0);
    expect(colorDistance('#000000', '#ffffff')).toBeGreaterThan(0.9);
  });

  it('builds readable harmonies of any size', () => {
    for (const kind of ['complementary', 'analogous', 'triadic', 'split', 'monochrome', 'tetradic'] as const) {
      const p = harmony('#3366cc', kind, 4);
      expect(p).toHaveLength(4);
      expect(p.every(isHexColor)).toBe(true);
      expect(luminance(p[3]) - luminance(p[0])).toBeGreaterThan(0.05);
    }
    expect(fitPalette(['#000000', '#ffffff'], 4)).toHaveLength(4);
    expect(fitPalette(['#111111', '#222222', '#333333', '#444444', '#555555'], 3)).toEqual(['#111111', '#333333', '#555555']);
  });

  it('maps colours into style slots by lightness', () => {
    // woodland's slots, light to dark: Base green, Brown, Dark green, Black
    const p = mapPaletteToStyle('woodland', ['#ffffff', '#000000', '#808080', '#404040']);
    expect(p[3]).toBe('#000000');
    expect(luminance(p[0])).toBeGreaterThan(luminance(p[1]));
  });

  it('finds the dominant colours of an image', () => {
    const W = 64, H = 64;
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const c = i % W < 40 ? [200, 30, 30] : [20, 20, 200];
      data.set([...c, 255], i * 4);
    }
    const d = dominantColors(data, 4);
    expect(d.length).toBe(2);
    expect(colorDistance(d[0].color, '#c81e1e')).toBeLessThan(0.02);
    expect(d[0].share).toBeCloseTo(40 / 64, 1);
    expect(colorDistance(d[1].color, '#1414c8')).toBeLessThan(0.02);
  });
});

describe('finishes', () => {
  it('render bounded, seamless layers that change with the amount', () => {
    for (const f of FINISHES) {
      const height = new Float32Array(32 * 32).map((_, i) => ((i % 32) > 16 ? 1 : 0));
      const lo = renderFinish({ id: f.id, amount: 0.1, seed: 5 }, 32, 32, { units: 2, height });
      const hi = renderFinish({ id: f.id, amount: 0.9, seed: 5 }, 32, 32, { units: 2, height });
      const sum = (b: { data: Uint8ClampedArray }) => b.data.reduce((s, v, i) => (i % 4 === 3 ? s + v : s), 0);
      expect(sum(hi), f.id).toBeGreaterThan(0);
      if (f.id !== 'matte') expect(sum(hi), `${f.id} grows with amount`).toBeGreaterThanOrEqual(sum(lo));
      // deterministic
      expect(renderFinish({ id: f.id, amount: 0.9, seed: 5 }, 32, 32, { units: 2, height }).data).toEqual(hi.data);
    }
  });
});

describe('smart designer and randomiser', () => {
  it('produces eight different, reproducible, valid designs', () => {
    const a = designVariations({ ...DEFAULT_PREFS, primary: '#7b2cbf', mood: 'dark', family: 'luxury' }, 8, 42);
    const b = designVariations({ ...DEFAULT_PREFS, primary: '#7b2cbf', mood: 'dark', family: 'luxury' }, 8, 42);
    expect(a).toHaveLength(8);
    expect(a).toEqual(b);
    expect(new Set(a.map((x) => x.base.style)).size).toBeGreaterThanOrEqual(4);
    for (const s of a) expect(sanitizeDesign(JSON.parse(JSON.stringify(s)))).not.toBeNull();
    const other = designVariations({ ...DEFAULT_PREFS, primary: '#7b2cbf', mood: 'dark', family: 'luxury' }, 8, 43);
    expect(other).not.toEqual(a);
  });

  it('wear and surface preferences add finishes', () => {
    const v = designVariations({ ...DEFAULT_PREFS, wear: 0.8, surface: 'matte' }, 4, 1);
    for (const s of v) {
      expect(s.finishes.some((f) => ['worn', 'scratched'].includes(f.id))).toBe(true);
      expect(s.finishes.some((f) => f.id === 'matte')).toBe(true);
    }
  });

  it('randomising respects locks and levels', () => {
    const start = DESIGN_PRESETS[0].spec;
    const colorsOnly = randomizeDesign(start, 'colors', 'balanced', {}, 9);
    expect(colorsOnly.base.style).toBe(start.base.style);
    expect(colorsOnly.base.seed).toBe(start.base.seed);
    expect(colorsOnly.base.palette).not.toEqual(start.base.palette);
    const locked = randomizeDesign(start, 'colors', 'chaotic', { colorIndices: [0, 2] }, 9);
    expect(locked.base.palette[0]).toBe(start.base.palette[0]);
    expect(locked.base.palette[2]).toBe(start.base.palette[2]);
    const patternLocked = randomizeDesign(start, 'all', 'chaotic', { pattern: true }, 9);
    expect(patternLocked.base.style).toBe(start.base.style);
    expect(patternLocked.base.seed).toBe(start.base.seed);
    const subtle = randomizeDesign(start, 'pattern', 'subtle', {}, 3);
    expect(subtle.base.style).toBe(start.base.style);
    expect(randomizeDesign(start, 'all', 'creative', {}, 77)).toEqual(randomizeDesign(start, 'all', 'creative', {}, 77));
    expect(randomizeDesign(null, 'all', 'balanced', {}, 5).base.style).toBeTruthy();
  });

  it('mixes and recolours designs', () => {
    const [a, b] = [DESIGN_PRESETS[10].spec, DESIGN_PRESETS[60].spec];
    const m = mixDesigns(a, b, { amount: 0.5, blend: 'overlay', mask: 0.3 });
    expect(m.base).toEqual(a.base);
    expect(m.overlay?.style).toBe(b.base.style);
    expect(m.overlay?.blend).toBe('overlay');
    const purple = recolorDesign(a, ['#1a0b2e', '#3c096c', '#7b2cbf', '#e0aaff']);
    expect(purple.base.style).toBe(a.base.style);
    expect(purple.base.palette).toContain('#7b2cbf');
  });

  it('rejects malformed design data', () => {
    expect(sanitizeDesign(null)).toBeNull();
    expect(sanitizeDesign({ base: { style: 'nope' } })).toBeNull();
    const s = sanitizeDesign({ base: { style: 'tiger', seed: -5, params: { stripes: 3, evil: 'x', ['__proto__']: 1 }, palette: ['#fff', 'red', '#123456'], scale: 999 }, finishes: [{ id: 'rust', amount: 7 }, { id: 'bogus' }] });
    expect(s?.base.scale).toBe(64);
    expect(s?.base.palette).toEqual(['#123456']);
    expect(s?.finishes).toEqual([{ id: 'rust', amount: 1, seed: 1 }]);
    expect(Object.keys(s!.base.params)).toEqual(['stripes']);
  });
});
