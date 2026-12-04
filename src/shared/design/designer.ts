/**
 * Smart Camo Designer, "Surprise me" randomiser and design mixer.
 *
 * This is a rule-based recommender, not machine learning: it combines the procedural styles with
 * colour-harmony rules, curated palettes and per-style traits (family, visual complexity). Every
 * result is a DesignSpec with explicit seeds, so the same input always gives the same designs and
 * every result stays fully editable.
 */
import { STYLE_MAP, defaultParams } from '../generate/styles';
import { rng } from '../generate/noise';
import { PALETTES, colorDistance, harmony, hexToRgb, hsl, luminance, rgbToHsl, sortByLightness, type Harmony } from './color';
import { FINISH_MAP, mapPaletteToStyle, type DesignSpec, type FinishId, type FinishSpec, type PatternSpec } from './spec';
import { DESIGN_PRESETS } from './presets';
import type { BlendMode } from '../document/model';

export type StyleFamily = 'military' | 'geometric' | 'organic' | 'luxury' | 'abstract' | 'street' | 'space';

/** Hand-assigned traits: which families a style belongs to and how busy it looks (0 calm … 1 busy). */
export const STYLE_TRAITS: Record<string, { families: StyleFamily[]; complexity: number }> = {
  woodland: { families: ['military', 'organic'], complexity: 0.5 },
  desert: { families: ['military'], complexity: 0.35 },
  urban: { families: ['military'], complexity: 0.5 },
  digital: { families: ['military', 'geometric'], complexity: 0.6 },
  tiger: { families: ['military', 'organic', 'street'], complexity: 0.5 },
  splinter: { families: ['military', 'geometric'], complexity: 0.6 },
  multicam: { families: ['military', 'organic'], complexity: 0.55 },
  flecktarn: { families: ['military'], complexity: 0.7 },
  hex: { families: ['geometric', 'abstract'], complexity: 0.45 },
  cells: { families: ['geometric', 'organic'], complexity: 0.4 },
  carbon: { families: ['luxury'], complexity: 0.35 },
  damascus: { families: ['luxury', 'abstract'], complexity: 0.6 },
  marble: { families: ['luxury', 'organic'], complexity: 0.4 },
  topo: { families: ['abstract', 'organic'], complexity: 0.55 },
  scales: { families: ['organic', 'luxury'], complexity: 0.55 },
  leopard: { families: ['organic', 'street'], complexity: 0.5 },
  zebra: { families: ['organic', 'street'], complexity: 0.45 },
  circuit: { families: ['abstract', 'geometric'], complexity: 0.7 },
  nebula: { families: ['space', 'abstract'], complexity: 0.6 },
  brush: { families: ['street', 'abstract'], complexity: 0.5 },
  glitch: { families: ['abstract', 'street'], complexity: 0.65 },
  stripes: { families: ['geometric', 'street'], complexity: 0.2 },
  chevron: { families: ['geometric', 'street'], complexity: 0.35 },
  checker: { families: ['geometric', 'luxury', 'street'], complexity: 0.3 },
  seigaiha: { families: ['geometric', 'street', 'luxury'], complexity: 0.5 },
  halftone: { families: ['street', 'abstract'], complexity: 0.55 },
  cracks: { families: ['organic', 'abstract'], complexity: 0.5 },
  lightning: { families: ['abstract', 'space'], complexity: 0.5 },
  clouds: { families: ['organic', 'space'], complexity: 0.35 },
  watercolor: { families: ['abstract', 'organic'], complexity: 0.4 },
  splatter: { families: ['street', 'abstract'], complexity: 0.5 },
  brushed: { families: ['luxury'], complexity: 0.2 },
  forged: { families: ['luxury'], complexity: 0.5 },
  iridescent: { families: ['abstract', 'space', 'luxury'], complexity: 0.4 },
  lowpoly: { families: ['geometric', 'abstract'], complexity: 0.45 },
  waves: { families: ['organic', 'street'], complexity: 0.45 },
  crystals: { families: ['organic', 'geometric'], complexity: 0.55 },
  leaves: { families: ['organic'], complexity: 0.6 },
  drips: { families: ['street'], complexity: 0.5 },
  grunge: { families: ['street', 'abstract'], complexity: 0.6 },
  stickers: { families: ['street'], complexity: 0.8 },
  stars: { families: ['geometric', 'space', 'street'], complexity: 0.45 },
  fade: { families: ['abstract', 'street'], complexity: 0.1 },
  plaid: { families: ['geometric', 'street'], complexity: 0.4 },
  terrazzo: { families: ['luxury'], complexity: 0.55 },
  deco: { families: ['luxury', 'geometric'], complexity: 0.55 },
  koi: { families: ['street', 'organic'], complexity: 0.6 },
};

export type Mood = 'bold' | 'calm' | 'dark' | 'bright' | 'playful' | 'elegant';
export type SurfaceLook = 'any' | 'matte' | 'metallic' | 'glossy';

export interface DesignerPrefs {
  primary: string;
  secondary?: string | null;
  family: StyleFamily | 'any';
  mood: Mood;
  /** 0 simple … 1 complex */
  complexity: number;
  /** 0 big shapes … 1 fine detail */
  detail: number;
  /** 0 clean … 1 heavily worn */
  wear: number;
  surface: SurfaceLook;
  /** 0 clean and orderly … 1 chaotic */
  chaos: number;
}

export const DEFAULT_PREFS: DesignerPrefs = { primary: '#ff7a1a', secondary: '#16181b', family: 'any', mood: 'bold', complexity: 0.5, detail: 0.5, wear: 0, surface: 'any', chaos: 0.3 };

const MOOD_HARMONY: Record<Mood, Harmony[]> = {
  bold: ['complementary', 'split', 'triadic'],
  calm: ['analogous', 'monochrome'],
  dark: ['monochrome', 'analogous', 'complementary'],
  bright: ['triadic', 'tetradic', 'analogous'],
  playful: ['tetradic', 'triadic', 'split'],
  elegant: ['monochrome', 'complementary'],
};

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length) % list.length];

/** Adjusts a palette to a mood: lightness range and saturation. */
function moodPalette(p: string[], mood: Mood): string[] {
  return sortByLightness(p.map((c, i) => {
    const [h, s, l] = rgbToHsl(hexToRgb(c));
    switch (mood) {
      case 'dark': return hsl(h, s * 0.85, Math.min(l, 0.08 + i * 0.12));
      case 'bright': return hsl(h, Math.min(1, s * 1.15 + 0.1), Math.max(l, 0.35 + i * 0.12));
      case 'calm': return hsl(h, s * 0.6, 0.25 + (l - 0.25) * 0.7);
      case 'elegant': return hsl(h, s * 0.75, l);
      case 'playful': return hsl(h, Math.min(1, s + 0.2), 0.3 + l * 0.6);
      default: return c;
    }
  }));
}

/** A palette with enough lightness spread that pattern layers stay readable. */
function ensureContrast(p: string[]): string[] {
  const s = sortByLightness(p);
  if (luminance(s[s.length - 1]) - luminance(s[0]) >= 0.12) return p;
  return p.map((c, i) => {
    const [h, sat] = rgbToHsl(hexToRgb(c));
    return hsl(h, sat, 0.12 + (0.7 * i) / Math.max(1, p.length - 1));
  });
}

function paletteFor(prefs: DesignerPrefs, n: number, r: () => number, variant: number): string[] {
  const kinds = MOOD_HARMONY[prefs.mood];
  const kind = kinds[variant % kinds.length];
  let p = harmony(prefs.primary, kind, n);
  if (prefs.secondary) {
    // the secondary colour replaces the harmony colour closest to it
    let bi = 0, bd = Infinity;
    p.forEach((c, i) => { const d = colorDistance(c, prefs.secondary!); if (d < bd && colorDistance(c, prefs.primary) > 0.05) { bd = d; bi = i; } });
    p[bi] = prefs.secondary;
  }
  if (prefs.mood === 'elegant') p[p.length - 1] = r() < 0.5 ? '#d4af37' : '#f2efe9';
  if (prefs.mood === 'dark' || prefs.mood === 'elegant') p[0] = r() < 0.5 ? '#0b0b0c' : '#15161a';
  return ensureContrast(moodPalette(p, prefs.mood));
}

function jitterParams(style: string, base: Record<string, number>, amount: number, r: () => number): Record<string, number> {
  const st = STYLE_MAP.get(style);
  if (!st) return { ...base };
  const out: Record<string, number> = { ...defaultParams(st), ...base };
  for (const def of st.params) {
    const span = def.max - def.min;
    let v = out[def.key] + (r() * 2 - 1) * span * amount * 0.5;
    v = Math.max(def.min, Math.min(def.max, v));
    out[def.key] = def.step >= 1 ? Math.round(v) : Math.round(v * 100) / 100;
  }
  return out;
}

/** Applies the "detail" and "chaos" preferences to a style's parameters. */
function shapeParams(style: string, prefs: DesignerPrefs, r: () => number): Record<string, number> {
  const st = STYLE_MAP.get(style)!;
  const p = jitterParams(style, {}, 0.25 + prefs.chaos * 0.5, r);
  for (const def of st.params) {
    const k = def.key;
    if (/density|amount|cover|dirt|clouds/.test(k)) p[k] = Math.max(def.min, Math.min(def.max, def.min + (def.max - def.min) * (0.3 + prefs.complexity * 0.5)));
    if (/detail|warp|turb|jitter/.test(k)) p[k] = Math.max(def.min, Math.min(def.max, def.min + (def.max - def.min) * (0.2 + prefs.chaos * 0.7)));
  }
  return p;
}

function finishesFor(prefs: DesignerPrefs, r: () => number, seed: number): FinishSpec[] {
  const out: FinishSpec[] = [];
  if (prefs.wear > 0.05) {
    const wearList: FinishId[] = ['worn', 'scratched', 'dirt', 'grunge', 'distressed'];
    out.push({ id: pick(r, wearList.slice(0, 2)), amount: prefs.wear * 0.8, seed: seed + 1 });
    if (prefs.wear > 0.45) out.push({ id: pick(r, wearList.slice(2)), amount: prefs.wear * 0.6, seed: seed + 2 });
  }
  if (prefs.surface === 'metallic') out.push({ id: 'brushed', amount: 0.3, seed: seed + 3 }, { id: 'glossy', amount: 0.5, seed: seed + 4 });
  if (prefs.surface === 'glossy') out.push({ id: 'glossy', amount: 0.7, seed: seed + 5 });
  if (prefs.surface === 'matte') out.push({ id: 'matte', amount: 0.6, seed: seed + 6 });
  return out;
}

function candidateStyles(prefs: DesignerPrefs): string[] {
  const all = Object.entries(STYLE_TRAITS).filter(([id]) => STYLE_MAP.has(id));
  const fam = prefs.family === 'any' ? all : all.filter(([, t]) => t.families.includes(prefs.family as StyleFamily));
  // prefer styles whose busyness is close to the requested complexity
  return fam.sort((a, b) => Math.abs(a[1].complexity - prefs.complexity) - Math.abs(b[1].complexity - prefs.complexity)).map(([id]) => id);
}

const PRETTY: Record<Mood, string> = { bold: 'Bold', calm: 'Calm', dark: 'Shadow', bright: 'Bright', playful: 'Playful', elegant: 'Elegant' };

/** Eight (or more) genuinely different designs that follow the preferences. */
export function designVariations(prefs: DesignerPrefs, count = 8, seed = 1): DesignSpec[] {
  const r = rng(seed * 7919 + 17);
  const styles = candidateStyles(prefs);
  const pool = styles.slice(0, Math.max(count, Math.ceil(styles.length * 0.6)));
  const out: DesignSpec[] = [];
  const used = new Set<string>();
  for (let i = 0; i < count; i++) {
    let style = pool[i % pool.length];
    if (used.has(style)) style = pick(r, pool);
    used.add(style);
    const st = STYLE_MAP.get(style)!;
    const s = Math.floor(r() * 1e6);
    const palette = mapPaletteToStyle(style, paletteFor(prefs, st.palette.length, r, i));
    const base: PatternSpec = { style, seed: s, params: shapeParams(style, prefs, r), palette, scale: Math.max(1, Math.round(2 + prefs.detail * 4)) };
    const spec: DesignSpec = { version: 1, name: `${PRETTY[prefs.mood]} ${st.label.replace(/\s*\(.*\)/, '')}`, base, finishes: finishesFor(prefs, r, s) };
    if (prefs.chaos > 0.55 && r() < prefs.chaos) {
      const o = pick(r, pool.filter((x) => x !== style));
      const ost = STYLE_MAP.get(o)!;
      spec.overlay = { style: o, seed: s + 1, params: shapeParams(o, prefs, r), palette: mapPaletteToStyle(o, paletteFor(prefs, ost.palette.length, r, i + 1)), scale: base.scale, amount: 0.35 + r() * 0.3, blend: pick(r, ['normal', 'screen', 'overlay', 'multiply'] as BlendMode[]), mask: 0.3 + r() * 0.4 };
    }
    out.push(spec);
  }
  return out;
}

// ---------------------------------------------------------------- randomiser

export type RandomLevel = 'subtle' | 'balanced' | 'creative' | 'chaotic';
export type RandomTarget = 'all' | 'colors' | 'pattern' | 'finish' | 'composition';
export interface RandomLocks {
  pattern?: boolean;
  colors?: boolean;
  /** palette indices that must keep their colour */
  colorIndices?: number[];
  finish?: boolean;
  overlay?: boolean;
}

const LEVEL_AMOUNT: Record<RandomLevel, number> = { subtle: 0.15, balanced: 0.4, creative: 0.7, chaotic: 1 };

function randomPalette(current: string[], level: RandomLevel, r: () => number): string[] {
  const n = current.length;
  if (level === 'subtle') {
    // nudge hue and lightness, keep the relationships
    const dh = (r() * 2 - 1) * 25;
    return current.map((c) => { const [h, s, l] = rgbToHsl(hexToRgb(c)); return hsl(h + dh, s * (0.9 + r() * 0.2), Math.max(0.03, Math.min(0.97, l + (r() * 2 - 1) * 0.05))); });
  }
  if (level === 'balanced') {
    const [h, s] = rgbToHsl(hexToRgb(current[Math.floor(r() * n)]));
    return harmony(hsl(h + (r() * 2 - 1) * 90, Math.max(0.35, s), 0.45), pick(r, ['analogous', 'complementary', 'split', 'monochrome'] as Harmony[]), n);
  }
  if (level === 'creative') return r() < 0.5 ? [...pick(r, PALETTES).colors] : harmony(hsl(r() * 360, 0.55 + r() * 0.4, 0.45), pick(r, ['triadic', 'tetradic', 'split', 'complementary'] as Harmony[]), n);
  return Array.from({ length: n }, () => hsl(r() * 360, 0.4 + r() * 0.6, 0.1 + r() * 0.8));
}

/**
 * "Surprise me": changes the chosen part of a design at the chosen strength, keeping locked
 * parts. With no design yet, starts from a random library design.
 */
export function randomizeDesign(current: DesignSpec | null, target: RandomTarget, level: RandomLevel, locks: RandomLocks, seed: number): DesignSpec {
  const r = rng(seed * 2654435761 + 3);
  const amt = LEVEL_AMOUNT[level];
  let spec: DesignSpec = current ? structuredClone(current) : structuredClone(pick(r, DESIGN_PRESETS).spec);
  if (!current) {
    spec.base.seed = Math.floor(r() * 1e6);
    if (target === 'all' || target === 'pattern') return spec;
  }
  const doPattern = (target === 'all' || target === 'pattern') && !locks.pattern;
  const doColors = (target === 'all' || target === 'colors') && !locks.colors;
  const doFinish = (target === 'all' || target === 'finish') && !locks.finish;
  const doComp = (target === 'all' || target === 'composition') && !locks.overlay;

  if (doPattern) {
    const sameFamily = level === 'subtle' || level === 'balanced';
    let style = spec.base.style;
    if (level !== 'subtle') {
      const fams = STYLE_TRAITS[style]?.families ?? [];
      const options = Object.entries(STYLE_TRAITS).filter(([id, t]) => id !== style && STYLE_MAP.has(id) && (!sameFamily || t.families.some((f) => fams.includes(f)))).map(([id]) => id);
      if (options.length && (level !== 'balanced' || r() < 0.6)) style = pick(r, options);
    }
    const palette = style === spec.base.style ? spec.base.palette : mapPaletteToStyle(style, spec.base.palette);
    spec.base = { style, seed: Math.floor(r() * 1e6), params: jitterParams(style, style === spec.base.style ? spec.base.params : {}, amt, r), palette, scale: Math.max(1, Math.round(spec.base.scale * (1 + (r() * 2 - 1) * amt * 0.5))) };
    spec.name = STYLE_MAP.get(style)!.label.replace(/\s*\(.*\)/, '');
    spec.presetId = undefined;
  }
  if (doColors) {
    const locked = new Set(locks.colorIndices ?? []);
    const fresh = mapPaletteToStyle(spec.base.style, randomPalette(spec.base.palette, level, r));
    spec.base.palette = spec.base.palette.map((c, i) => (locked.has(i) ? c : fresh[i] ?? c));
    if (spec.overlay) spec.overlay.palette = mapPaletteToStyle(spec.overlay.style, randomPalette(spec.overlay.palette, level, r));
    spec.presetId = undefined;
  }
  if (doFinish) {
    if (level === 'subtle' && spec.finishes.length) spec.finishes = spec.finishes.map((f) => ({ ...f, amount: Math.max(0.05, Math.min(1, f.amount + (r() * 2 - 1) * 0.15)), seed: Math.floor(r() * 1e6) }));
    else {
      const baked = [...FINISH_MAP.values()].filter((f) => f.support === 'baked' && f.id !== 'emboss').map((f) => f.id);
      const n = level === 'chaotic' ? 2 + Math.floor(r() * 2) : level === 'creative' ? 1 + Math.floor(r() * 2) : Math.floor(r() * 2);
      spec.finishes = Array.from({ length: n }, (_, i) => ({ id: pick(r, baked), amount: 0.2 + r() * 0.5 * (0.5 + amt), seed: Math.floor(r() * 1e6) + i }))
        .filter((f, i, a) => a.findIndex((x) => x.id === f.id) === i);
    }
  }
  if (doComp) {
    if (spec.overlay && (level === 'subtle' || r() < 0.4)) {
      spec.overlay = { ...spec.overlay, amount: Math.max(0.1, Math.min(1, spec.overlay.amount + (r() * 2 - 1) * amt * 0.4)), mask: Math.max(0, Math.min(1, spec.overlay.mask + (r() * 2 - 1) * amt * 0.4)), seed: Math.floor(r() * 1e6) };
    } else if (level === 'subtle') {
      spec.base.scale = Math.max(1, Math.round(spec.base.scale + (r() < 0.5 ? -1 : 1)));
    } else if (r() < 0.25 + amt * 0.5) {
      const o = pick(r, Object.keys(STYLE_TRAITS).filter((id) => id !== spec.base.style && STYLE_MAP.has(id)));
      spec.overlay = { style: o, seed: Math.floor(r() * 1e6), params: jitterParams(o, {}, amt, r), palette: mapPaletteToStyle(o, spec.base.palette), scale: spec.base.scale, amount: 0.3 + r() * 0.4, blend: pick(r, ['normal', 'screen', 'overlay', 'multiply', 'soft-light'] as BlendMode[]), mask: 0.2 + r() * 0.5 };
    } else spec.overlay = undefined;
  }
  return spec;
}

/** Design mixer: the first design with the second one layered over it. */
export function mixDesigns(a: DesignSpec, b: DesignSpec, opts: { amount: number; blend: BlendMode; mask: number; scale?: number }): DesignSpec {
  return {
    version: 1,
    name: `${a.name} × ${b.name}`.slice(0, 80),
    base: structuredClone(a.base),
    overlay: { ...structuredClone(b.base), amount: opts.amount, blend: opts.blend, mask: opts.mask, scale: opts.scale ?? b.base.scale },
    finishes: [...a.finishes, ...b.finishes.filter((f) => !a.finishes.some((x) => x.id === f.id))].slice(0, 6),
  };
}

/** Library designs whose colours resemble the given palette (for reference images and "match my logo"). */
export function designsMatchingColors(colors: string[], n = 12): DesignSpec[] {
  const score = (pal: string[]) => colors.reduce((s, c) => s + Math.min(...pal.map((p) => colorDistance(c, p))), 0) / Math.max(1, colors.length);
  return [...DESIGN_PRESETS].sort((x, y) => score(x.spec.base.palette) - score(y.spec.base.palette)).slice(0, n).map((p) => p.spec);
}

/** Re-colours any design with a palette (keeps pattern, seed and finishes). */
export function recolorDesign(spec: DesignSpec, colors: string[]): DesignSpec {
  const out = structuredClone(spec);
  out.base.palette = mapPaletteToStyle(out.base.style, colors);
  if (out.overlay) out.overlay.palette = mapPaletteToStyle(out.overlay.style, colors);
  out.presetId = undefined;
  return out;
}
