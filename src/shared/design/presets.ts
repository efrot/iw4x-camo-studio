/**
 * The design library: original design presets built from the procedural styles, curated palettes
 * and finishes. Every preset becomes ordinary editable layers when applied. Names that mention a
 * well-known look say "-inspired"/"-style"; the patterns themselves are generated, not copied.
 */
import { STYLE_MAP } from '../generate/styles';
import { hashInt } from '../generate/noise';
import { PALETTES } from './color';
import { mapPaletteToStyle, type DesignSpec, type FinishId, type PatternSpec } from './spec';
import type { BlendMode } from '../document/model';

export type DesignCategory = 'classic' | 'military' | 'modern' | 'luxury' | 'street' | 'nature';

export const DESIGN_CATEGORIES: { id: DesignCategory; label: string; blurb: string }[] = [
  { id: 'classic', label: 'Classic MW2', blurb: 'Tiger stripes, digital, arctic, gold and old-school montage looks' },
  { id: 'military', label: 'Military', blurb: 'Woodland, desert, splinter, dots and other field camos' },
  { id: 'modern', label: 'Modern gaming', blurb: 'Damascus, galaxy, glitch, holographic and cyberpunk' },
  { id: 'luxury', label: 'Premium & luxury', blurb: 'Marble, carbon, brushed metal, gold and art deco' },
  { id: 'street', label: 'Streetwear', blurb: 'Graffiti, stickers, racing, comic, Japanese-inspired art' },
  { id: 'nature', label: 'Nature & art', blurb: 'Lava, ice, ocean, clouds, animals and watercolour' },
];

export interface DesignPreset {
  id: string;
  name: string;
  category: DesignCategory;
  tags: string[];
  spec: DesignSpec;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const PAL = new Map(PALETTES.map((p) => [p.id, p.colors]));

type Overlay = { style: string; colors?: string | string[]; params?: Record<string, number>; scale?: number; amount: number; blend?: BlendMode; mask?: number };

function pattern(style: string, colors: string | string[] | undefined, params: Record<string, number>, scale: number, seed: number): PatternSpec {
  const st = STYLE_MAP.get(style);
  if (!st) throw new Error(`Preset uses unknown style ${style}`);
  const list = typeof colors === 'string' ? PAL.get(colors) : colors;
  if (typeof colors === 'string' && !list) throw new Error(`Preset uses unknown palette ${colors}`);
  return { style, seed, params, palette: list ? mapPaletteToStyle(style, list) : [...st.palette], scale };
}

const presets: DesignPreset[] = [];

function d(category: DesignCategory, name: string, style: string, colors?: string | string[], params: Record<string, number> = {}, scale = 3, tags: string[] = [], finishes: [FinishId, number][] = [], overlay?: Overlay): void {
  const id = slug(name);
  const seed = hashInt(id.length, id.charCodeAt(0) * 31 + id.charCodeAt(id.length - 1), id.split('').reduce((a, c) => a * 33 + c.charCodeAt(0), 7)) % 1000000;
  const spec: DesignSpec = {
    version: 1,
    name,
    presetId: id,
    base: pattern(style, colors, params, scale, seed),
    finishes: finishes.map(([fid, amount], i) => ({ id: fid, amount, seed: seed + 17 * (i + 1) })),
  };
  if (overlay) {
    const o = pattern(overlay.style, overlay.colors, overlay.params ?? {}, overlay.scale ?? scale, seed + 7);
    spec.overlay = { ...o, amount: overlay.amount, blend: overlay.blend ?? 'normal', mask: overlay.mask ?? 0 };
  }
  presets.push({ id, name, category, tags: [style, ...tags], spec });
}

// ---------------------------------------------------------------- Classic MW2-style looks
d('classic', 'Red Tiger-inspired', 'tiger', 'red-tiger', { stripes: 3, thickness: 0.55, warp: 0.55 }, 3, ['red', 'tiger', 'nostalgic']);
d('classic', 'Blue Tiger-inspired', 'tiger', 'blue-tiger', { stripes: 3, thickness: 0.55, warp: 0.55 }, 3, ['blue', 'tiger', 'nostalgic']);
d('classic', 'Autumn Tiger', 'tiger', 'fall', { stripes: 3, thickness: 0.5 }, 3, ['orange', 'fall']);
d('classic', 'Snow Tiger', 'tiger', 'arctic', { stripes: 4, thickness: 0.45 }, 3, ['white', 'winter']);
d('classic', 'Jungle Tiger', 'tiger', ['#141512', '#2f3a22', '#556b2f', '#7d7a4e'], { stripes: 3, warp: 0.7 }, 3, ['green']);
d('classic', 'Gold Tiger', 'tiger', 'gold', { stripes: 3, thickness: 0.5 }, 3, ['gold', 'shiny'], [['glossy', 0.5]]);
d('classic', 'Toxic Tiger', 'tiger', 'toxic', { stripes: 4, thickness: 0.45, warp: 0.6 }, 3, ['green', 'neon']);
d('classic', 'Purple Trickshot Tiger', 'tiger', ['#0d0612', '#3c096c', '#7b2cbf', '#e0aaff'], { stripes: 3, thickness: 0.6 }, 3, ['purple', 'montage', 'trickshot']);
d('classic', 'Cherry Tiger', 'tiger', 'sakura', { stripes: 3, thickness: 0.5, warp: 0.4 }, 3, ['pink']);
d('classic', 'Neon Montage Tiger', 'tiger', 'neon', { stripes: 4, thickness: 0.4, warp: 0.65 }, 3, ['montage', 'neon']);
d('classic', 'Classic Woodland', 'woodland', undefined, {}, 3, ['green', 'forest']);
d('classic', 'Desert Blotch', 'desert', undefined, {}, 3, ['tan', 'sand']);
d('classic', 'Arctic Blotch', 'urban', 'arctic', { density: 0.45 }, 3, ['white', 'snow']);
d('classic', 'Urban Blotch', 'urban', undefined, {}, 3, ['grey', 'city']);
d('classic', 'Red Urban', 'urban', ['#1a1a1a', '#5c0a0a', '#9b1c1c', '#d9d9d9'], { density: 0.5 }, 3, ['red', 'city']);
d('classic', 'Woodland Digital', 'digital', undefined, {}, 3, ['pixel', 'green']);
d('classic', 'Desert Digital', 'digital', 'desert', {}, 3, ['pixel', 'tan']);
d('classic', 'Arctic Digital', 'digital', 'arctic', { pixels: 14 }, 3, ['pixel', 'white', 'snow']);
d('classic', 'Urban Digital', 'digital', 'urban', { pixels: 12 }, 3, ['pixel', 'grey']);
d('classic', 'Blue Digital', 'digital', ['#0b1a2e', '#1d3b63', '#3d6fa8', '#a9c6e8'], { pixels: 12 }, 3, ['pixel', 'blue', 'navy']);
d('classic', 'Fall Digital', 'digital', 'fall', { pixels: 10 }, 3, ['pixel', 'orange']);
d('classic', 'Night Digital', 'digital', 'night', { pixels: 16 }, 3, ['pixel', 'black', 'stealth']);
d('classic', 'Ice Montage Digital', 'digital', 'ice-blue', { pixels: 16, density: 0.55 }, 3, ['pixel', 'montage']);
d('classic', 'Gold Plated', 'brushed', 'gold', { streaks: 60, contrast: 0.45 }, 3, ['gold', 'metal', 'shiny'], [['glossy', 0.7]]);
d('classic', 'Gold Damascus', 'damascus', 'gold', { bands: 8, warp: 0.6 }, 3, ['gold', 'metal']);
d('classic', 'Bush Splinter', 'splinter', undefined, {}, 3, ['green', 'shards']);
d('classic', 'Autumn Splinter', 'splinter', 'fall', { density: 0.6 }, 3, ['orange', 'shards']);
d('classic', 'Ghost Grey', 'multicam', 'urban', { density: 0.5 }, 3, ['grey', 'stealth']);
d('classic', 'Old-School Red Hex', 'hex', ['#1c1c1c', '#c1121f', '#3a3a3a'], { cells: 8, accent: 0.2 }, 3, ['red', 'montage']);
d('classic', 'Old-School Blue Hex', 'hex', ['#101820', '#1e90ff', '#26323d'], { cells: 8, accent: 0.2 }, 3, ['blue', 'montage']);
d('classic', 'Montage Fade', 'fade', ['#120c2b', '#ff2e88', '#00e5ff'], { direction: 1, grain: 0.3 }, 2, ['montage', 'gradient']);
d('classic', 'Clan Black', 'urban', 'night', { density: 0.5, detail: 0.5 }, 3, ['black', 'stealth']);
d('classic', 'Trickshot Zebra', 'zebra', ['#0a0a0a', '#e0aaff'], { stripes: 5 }, 3, ['purple', 'trickshot']);
d('classic', 'Battle-Worn Woodland', 'woodland', undefined, {}, 3, ['green', 'worn'], [['worn', 0.45], ['dirt', 0.35]]);
d('classic', 'Rusted Desert', 'desert', undefined, { density: 0.55 }, 3, ['tan', 'rust'], [['rust', 0.4]]);

// ---------------------------------------------------------------- Military field camos
d('military', 'Dense Woodland', 'woodland', undefined, { density: 0.75, detail: 0.6 }, 3, ['green', 'forest']);
d('military', 'Swamp', 'woodland', ['#1c1f14', '#2f3420', '#4b4b2b', '#5a4a32'], { density: 0.6 }, 3, ['green', 'dark']);
d('military', 'Mountain Rock', 'woodland', ['#2a2a28', '#4e4c46', '#77736a', '#a29d91'], { density: 0.55, detail: 0.7 }, 3, ['grey', 'rock']);
d('military', 'Rain Splinter', 'splinter', undefined, { rain: 0.85, density: 0.5 }, 3, ['rain', 'shards']);
d('military', 'Steppe Splinter', 'splinter', 'desert', { density: 0.45, rain: 0.3 }, 3, ['tan', 'shards']);
d('military', 'Tropical Dots', 'flecktarn', ['#3f5a2a', '#5f7f35', '#2e4520', '#6e5a3a', '#121410'], { dots: 9, cluster: 0.6 }, 3, ['dots', 'green']);
d('military', 'Field Dots', 'flecktarn', undefined, {}, 3, ['dots', 'green']);
d('military', 'Winter Dots', 'flecktarn', ['#f0f2f4', '#c9ced3', '#9aa1a6', '#6c7378', '#2b2f33'], { dots: 9 }, 3, ['dots', 'white', 'snow']);
d('military', 'Desert Dots', 'flecktarn', ['#d6c4a0', '#b9a37a', '#9b845c', '#7a6446', '#3d3426'], { dots: 8, size: 0.55 }, 3, ['dots', 'tan']);
d('military', 'Multi-Terrain', 'multicam', undefined, {}, 3, ['blend']);
d('military', 'Arid Multi-Terrain', 'multicam', 'desert', { density: 0.55 }, 3, ['blend', 'tan']);
d('military', 'Tropic Multi-Terrain', 'multicam', ['#2f3b22', '#435331', '#5c6f3e', '#4b3b28', '#1a1d13'], { density: 0.6, branches: 0.6 }, 3, ['blend', 'green']);
d('military', 'Navy Digital', 'digital', ['#0b1320', '#1b2a41', '#324a5f', '#577590'], { pixels: 14 }, 3, ['pixel', 'blue']);
d('military', 'Coyote Digital', 'digital', ['#4a3f2f', '#7a6a4f', '#a08d6c', '#c2b28f'], { pixels: 12 }, 3, ['pixel', 'brown']);
d('military', 'Ranger Blotch', 'desert', ['#4b5320', '#3a4119', '#6b6b47'], { speckles: 0.6 }, 3, ['green', 'olive']);
d('military', 'Taiga', 'woodland', ['#26301f', '#3e4c2e', '#6b7a5a', '#d7dbd0'], { density: 0.55 }, 3, ['green', 'snow']);
d('military', 'Marsh Brush', 'brush', ['#2b3020', '#55603a', '#7f6e45', '#16180f'], { density: 0.5, stretch: 4 }, 3, ['green', 'brush']);
d('military', 'Night Splinter', 'splinter', 'night', { density: 0.55 }, 3, ['black', 'stealth']);
d('military', 'Sand Storm', 'desert', ['#e2d3b0', '#c8b48a', '#a68c62'], { density: 0.4, soft: 0.7, speckles: 0.7 }, 3, ['tan', 'soft']);
d('military', 'Dirty Urban', 'urban', undefined, { density: 0.5 }, 3, ['grey', 'dirty'], [['grunge', 0.45]]);
d('military', 'Scratched Olive', 'woodland', ['#3b4228', '#4b5530', '#2c321e', '#5a5238'], { density: 0.4 }, 3, ['olive', 'worn'], [['scratched', 0.6]]);
d('military', 'Rain Forest Leaves', 'leaves', 'forest', { leaves: 6, size: 0.6 }, 3, ['leaves', 'green']);

// ---------------------------------------------------------------- Modern gaming
d('modern', 'Damascus', 'damascus', undefined, {}, 3, ['metal', 'steel', 'premium']);
d('modern', 'Black Damascus', 'damascus', ['#0b0b0c', '#2f3236', '#6b7078'], { bands: 10, warp: 0.7 }, 3, ['black', 'metal']);
d('modern', 'Blue Damascus', 'damascus', ['#0b1630', '#3c6fd1', '#bcd4ff'], { bands: 8 }, 3, ['blue', 'metal']);
d('modern', 'Crimson Damascus', 'damascus', ['#1a0506', '#9b111e', '#ff8a8a'], { bands: 9, warp: 0.65 }, 3, ['red', 'metal']);
d('modern', 'Violet Damascus', 'damascus', ['#12061f', '#7b2cbf', '#e0aaff'], { bands: 7 }, 3, ['purple', 'metal']);
d('modern', 'Galaxy', 'nebula', undefined, {}, 2, ['space', 'stars']);
d('modern', 'Interstellar-inspired', 'nebula', ['#05040d', '#4a2a0a', '#ff9f1c', '#fff3c4'], { clouds: 0.6, stars: 0.6 }, 2, ['space', 'orange']);
d('modern', 'Pink Nebula', 'nebula', ['#0a0414', '#5a189a', '#ff70a6', '#ffffff'], { clouds: 0.7 }, 2, ['space', 'pink']);
d('modern', 'Teal Nebula', 'nebula', ['#02111b', '#0b4f6c', '#20bf55', '#ffffff'], { clouds: 0.6 }, 2, ['space', 'teal']);
d('modern', 'Cosmic Dust', 'nebula', ['#070709', '#2b2d42', '#8d99ae', '#ffffff'], { clouds: 0.3, stars: 0.9 }, 2, ['space', 'stars']);
d('modern', 'Dark Matter-inspired', 'nebula', 'dark-matter', { clouds: 0.5, stars: 0.4 }, 2, ['space', 'purple', 'dark'], [], { style: 'iridescent', colors: ['#000000', '#6a0dad', '#00e5ff', '#ff4fd8'], amount: 0.35, blend: 'screen', scale: 2 });
d('modern', 'Supernova', 'nebula', ['#0b0400', '#9d0208', '#ffba08', '#ffffff'], { clouds: 0.75, stars: 0.5 }, 2, ['space', 'fire']);
d('modern', 'Digital Distortion', 'glitch', undefined, {}, 3, ['glitch', 'digital']);
d('modern', 'Red Glitch', 'glitch', ['#0d0d0d', '#ff1e1e', '#ffffff', '#5a5a5a'], { amount: 0.55 }, 3, ['glitch', 'red']);
d('modern', 'Matrix Glitch', 'glitch', ['#020b02', '#00ff41', '#008f11', '#d5ffd9'], { bands: 26, amount: 0.5 }, 3, ['glitch', 'green', 'hacker']);
d('modern', 'Vapor Glitch', 'glitch', 'vaporwave', { amount: 0.6 }, 3, ['glitch', 'vaporwave']);
d('modern', 'Holographic', 'iridescent', undefined, {}, 2, ['holo', 'rainbow']);
d('modern', 'Oil Slick', 'iridescent', ['#0a0a0f', '#2a9d8f', '#7b2cbf', '#e9c46a'], { warp: 0.8, soft: 0.8 }, 2, ['holo', 'dark']);
d('modern', 'Pearl Holo', 'iridescent', ['#eceff4', '#a8e6ff', '#ffc4f2', '#fff7b3'], { warp: 0.5, soft: 0.9 }, 2, ['holo', 'pastel']);
d('modern', 'Prism', 'iridescent', 'pastel', { bands: 4, warp: 0.3, soft: 0.5 }, 2, ['holo', 'pastel']);
d('modern', 'Fractal Contours', 'topo', ['#0b0b12', '#7b2cbf', '#e0aaff'], { levels: 30, width: 0.3 }, 2, ['fractal', 'lines']);
d('modern', 'Cyberpunk Circuit', 'circuit', 'cyberpunk', {}, 3, ['cyberpunk', 'tech']);
d('modern', 'Neon Circuit', 'circuit', ['#05010d', '#00f5d4', '#f15bb5'], { density: 0.6 }, 3, ['tech', 'neon']);
d('modern', 'Gold Circuit', 'circuit', undefined, {}, 3, ['tech', 'gold']);
d('modern', 'Neon Hex', 'hex', ['#0a0a12', '#00f5d4', '#1b1b2b'], { cells: 9, accent: 0.25, gap: 0.3 }, 3, ['neon', 'hex']);
d('modern', 'Reactor Hex', 'hex', ['#0b0f0a', '#7cff01', '#1f2b1a'], { cells: 7, accent: 0.3 }, 3, ['toxic', 'hex']);
d('modern', 'Plasma Lightning', 'lightning', undefined, {}, 3, ['electric', 'purple']);
d('modern', 'Electric Blue', 'lightning', ['#020814', '#0a3a8a', '#4cc9f0', '#ffffff'], { bolts: 3, glow: 0.7 }, 3, ['electric', 'blue']);
d('modern', 'Red Storm', 'lightning', ['#0b0102', '#6a040f', '#ff4d6d', '#ffffff'], { bolts: 4 }, 3, ['electric', 'red']);
d('modern', 'Cyber Grid', 'checker', ['#05010d', '#120a24', '#00f5d4'], { cells: 8, diamond: 0, lines: 0.6 }, 3, ['grid', 'neon']);
d('modern', 'Synthwave Stripes', 'stripes', 'vaporwave', { count: 4, direction: 0, width: 0.5, pin: 0.6 }, 3, ['retro', 'stripes']);
d('modern', 'Laser Lines', 'stripes', ['#05050a', '#ff2a6d', '#05d9e8'], { count: 6, direction: 1, width: 0.12, pin: 0.4 }, 3, ['neon', 'lines']);
d('modern', 'Neon Topography', 'topo', ['#05010d', '#00f5d4', '#f15bb5'], { levels: 16, width: 0.35 }, 3, ['neon', 'lines']);
d('modern', 'Low-Poly Ice', 'lowpoly', ['#0d1b2a', '#1b4965', '#62b6cb', '#cae9ff'], { cells: 6 }, 3, ['geometric', 'blue']);
d('modern', 'Low-Poly Sunset', 'lowpoly', 'sunset', { cells: 6 }, 3, ['geometric', 'orange']);
d('modern', 'Low-Poly Neon', 'lowpoly', ['#0a0014', '#3c096c', '#f72585', '#4cc9f0'], { cells: 7 }, 3, ['geometric', 'neon']);
d('modern', 'Neon Shards', 'cells', ['#0a0014', '#1f0a3a', '#3c096c', '#f72585'], { cells: 6, outline: 0.35 }, 3, ['neon', 'cells']);
d('modern', 'Toxic Cells', 'cells', ['#0b0f0a', '#1f3b0b', '#355e1a', '#7cff01'], { cells: 5, outline: 0.3 }, 3, ['toxic', 'cells']);
d('modern', 'Void Flakes', 'forged', ['#050308', '#4c1d95', '#1c1029'], { flakes: 10, shine: 0.7 }, 3, ['carbon', 'purple']);
d('modern', 'Ember', 'cracks', 'inferno', { plates: 5, glow: 0.8 }, 3, ['fire', 'lava']);
d('modern', 'Neon Crystals', 'crystals', ['#14002b', '#3c096c', '#f72585', '#7209b7'], { cells: 6, edges: 0.7 }, 3, ['neon', 'crystal']);
d('modern', 'Hyperspace', 'stripes', ['#020208', '#0d1b4c', '#e0f2ff'], { count: 6, direction: 0, width: 0.15, pin: 0 }, 3, ['space', 'lines'], [], { style: 'nebula', colors: 'galaxy', amount: 0.55, blend: 'screen', scale: 2 });
d('modern', 'Cyberpunk Drips', 'drips', 'cyberpunk', { drips: 14 }, 3, ['cyberpunk', 'drips']);
d('modern', 'Glitch Tiger', 'tiger', ['#0d0d0d', '#ff2e88', '#00e5ff', '#1d1d1d'], { stripes: 3 }, 3, ['glitch', 'tiger'], [], { style: 'glitch', colors: ['#000000', '#00e5ff', '#ff2e88', '#ffffff'], amount: 0.35, blend: 'screen' });

// ---------------------------------------------------------------- Premium & luxury
d('luxury', 'White Marble', 'marble', undefined, {}, 2, ['stone', 'white']);
d('luxury', 'Black Marble', 'marble', ['#0b0b0c', '#2a2a2e', '#e8e6e1'], { veins: 3, turb: 0.65 }, 2, ['stone', 'black']);
d('luxury', 'Black & Gold Marble', 'marble', ['#0b0b0b', '#1f1b14', '#d4af37'], { veins: 3 }, 2, ['stone', 'gold']);
d('luxury', 'Emerald Marble', 'marble', ['#03150e', '#0b3d2e', '#d4af37'], { veins: 4 }, 2, ['stone', 'green']);
d('luxury', 'Blue Marble', 'marble', ['#0d1b2a', '#1b4965', '#e0fbfc'], { veins: 3 }, 2, ['stone', 'blue']);
d('luxury', 'Rose Marble', 'marble', 'rose-gold', { veins: 2, turb: 0.5 }, 2, ['stone', 'pink']);
d('luxury', 'Brushed Steel', 'brushed', undefined, {}, 3, ['metal', 'steel']);
d('luxury', 'Brushed Gold', 'brushed', ['#8f6a1f', '#f6e08b', '#5a4314'], { contrast: 0.5 }, 3, ['metal', 'gold'], [['glossy', 0.6]]);
d('luxury', 'Brushed Titanium', 'brushed', ['#5b6472', '#a9b4c2', '#3b4350'], { contrast: 0.4 }, 3, ['metal', 'titanium']);
d('luxury', 'Heat-Tinted Titanium', 'brushed', ['#5b6472', '#a9b4c2', '#3b4350'], { contrast: 0.4 }, 3, ['metal', 'titanium', 'anodised'], [['burnt', 0.6]]);
d('luxury', 'Brushed Copper', 'brushed', ['#8a4b2a', '#e0a17a', '#5a2e17'], { contrast: 0.5 }, 3, ['metal', 'copper']);
d('luxury', 'Carbon Fiber', 'carbon', undefined, {}, 3, ['carbon', 'black']);
d('luxury', 'Red Carbon', 'carbon', ['#120304', '#d1121f', '#3d0a0e'], { weaves: 12, shine: 0.7 }, 3, ['carbon', 'red']);
d('luxury', 'Blue Carbon', 'carbon', ['#03060f', '#2f6fd6', '#0b1a3d'], { weaves: 12, shine: 0.7 }, 3, ['carbon', 'blue']);
d('luxury', 'Aramid Weave', 'carbon', ['#2a2006', '#f2c94c', '#8a6d12'], { weaves: 10, shine: 0.5 }, 3, ['carbon', 'yellow']);
d('luxury', 'Forged Carbon', 'forged', undefined, {}, 3, ['carbon', 'black']);
d('luxury', 'Gold-Fleck Forged Carbon', 'forged', ['#0b0c0e', '#d4af37', '#24262b'], { flakes: 9 }, 3, ['carbon', 'gold']);
d('luxury', 'Chrome', 'brushed', 'chrome', { streaks: 30, contrast: 0.8 }, 2, ['metal', 'chrome', 'shiny'], [['glossy', 0.9]]);
d('luxury', 'Obsidian', 'cracks', ['#050608', '#14161c', '#4b5470', '#9aa6c8'], { plates: 4, width: 0.25, glow: 0.4 }, 3, ['stone', 'black']);
d('luxury', 'Obsidian Glass', 'crystals', 'obsidian', { cells: 5, edges: 0.5 }, 3, ['stone', 'glass']);
d('luxury', 'Kintsugi-inspired', 'cracks', ['#0b0b0c', '#16161a', '#b08d3c', '#f3d98b'], { plates: 4, width: 0.3, glow: 0.3 }, 3, ['gold', 'cracks', 'japanese']);
d('luxury', 'Porcelain Waves', 'seigaiha', 'porcelain', { scales: 6, rings: 4 }, 3, ['porcelain', 'blue', 'japanese']);
d('luxury', 'Porcelain Deco', 'deco', ['#fbfcfe', '#1d3f72', '#dfe7f2'], { fans: 5, rays: 8 }, 3, ['porcelain', 'blue']);
d('luxury', 'Black & Gold Deco', 'deco', undefined, {}, 3, ['art deco', 'gold']);
d('luxury', 'Silver Deco', 'deco', ['#0f1012', '#c3c8ce', '#1d1f23'], { fans: 6, rays: 10 }, 3, ['art deco', 'silver']);
d('luxury', 'Emerald Deco', 'deco', ['#03150e', '#d4af37', '#0b3d2e'], { fans: 5 }, 3, ['art deco', 'green']);
d('luxury', 'Royal Argyle', 'checker', 'royal', { cells: 6, diamond: 1, lines: 0.4 }, 3, ['argyle', 'purple']);
d('luxury', 'Gold Argyle', 'checker', undefined, {}, 3, ['argyle', 'gold']);
d('luxury', 'Terrazzo', 'terrazzo', undefined, {}, 3, ['stone', 'speckled']);
d('luxury', 'Dark Terrazzo', 'terrazzo', ['#1b1c1f', '#d4af37', '#5b6472', '#8b2f2f'], { chips: 9 }, 3, ['stone', 'dark']);
d('luxury', 'Pastel Terrazzo', 'terrazzo', ['#fbf7f2', '#ffc8dd', '#bde0fe', '#cdb4db'], { chips: 11 }, 3, ['stone', 'pastel']);
d('luxury', 'Black Gold Hex', 'hex', ['#0b0b0b', '#d4af37', '#1a1a1a'], { cells: 9, accent: 0.12, gap: 0.2 }, 3, ['gold', 'hex']);
d('luxury', 'Gold Scales', 'scales', ['#2a1f05', '#b08d3c', '#f6e08b'], { scales: 9, shine: 0.7 }, 3, ['gold', 'scales']);
d('luxury', 'Pearl', 'clouds', ['#d8d4cf', '#e8e4df', '#f5f1ec', '#ffffff'], { cover: 0.5, soft: 0.8 }, 2, ['white', 'soft'], [['glossy', 0.5]]);
d('luxury', 'Black Ice Marble', 'marble', ['#05070a', '#1b263b', '#a9d6e5'], { veins: 4, turb: 0.7 }, 2, ['stone', 'blue']);
d('luxury', 'Sapphire Damascus', 'damascus', ['#03071e', '#1e3a8a', '#93c5fd'], { bands: 11, warp: 0.7 }, 3, ['metal', 'blue']);

// ---------------------------------------------------------------- Streetwear & underground
d('street', 'Graffiti Drips', 'drips', 'graffiti', { drips: 16, length: 0.6 }, 3, ['graffiti', 'drips']);
d('street', 'Neon Drips', 'drips', 'neon', { drips: 18, length: 0.7 }, 3, ['drips', 'neon']);
d('street', 'Black & White Drips', 'drips', ['#f2f2f2', '#111111', '#7a7a7a'], { drips: 14, length: 0.55 }, 3, ['drips', 'mono']);
d('street', 'Sticker Bomb', 'stickers', undefined, {}, 3, ['stickers', 'colourful']);
d('street', 'Pastel Sticker Bomb', 'stickers', ['#2b2d42', '#ffffff', '#ffc8dd', '#bde0fe', '#cdb4db'], { stickers: 6 }, 3, ['stickers', 'pastel']);
d('street', 'Neon Sticker Bomb', 'stickers', ['#0a0a12', '#111111', '#00f5d4', '#f15bb5', '#fee440'], { stickers: 5 }, 3, ['stickers', 'neon']);
d('street', 'Y2K Chrome Fade', 'fade', 'y2k', { direction: 0, grain: 0.2 }, 2, ['y2k', 'gradient']);
d('street', 'Y2K Stars', 'stars', ['#c0c0c8', '#8ec5ff', '#ff9ce6'], { stars: 5, size: 0.6, gold: 0.4 }, 3, ['y2k', 'stars']);
d('street', 'Indigo Wave Scales', 'seigaiha', ['#14213d', '#e5e5e5', '#fca311'], {}, 3, ['japanese', 'waves']);
d('street', 'Crimson Wave Scales', 'seigaiha', ['#3a0306', '#c1121f', '#fdf0d5'], { scales: 7, rings: 3 }, 3, ['japanese', 'red']);
d('street', 'Koi Scales', 'koi', undefined, {}, 3, ['japanese', 'irezumi', 'fish']);
d('street', 'Blue Koi Scales', 'koi', ['#0b0b0b', '#1d4e89', '#f6bd60', '#e7f0ff'], { scales: 6, gold: 0.3 }, 3, ['japanese', 'blue']);
d('street', 'Irezumi Waves', 'waves', 'irezumi', { waves: 5, height: 0.7, foam: 0.7 }, 3, ['japanese', 'irezumi', 'waves']);
d('street', 'Irezumi Clouds', 'clouds', ['#111111', '#1d3557', '#c1121f', '#f1faee'], { cover: 0.6, soft: 0.15 }, 3, ['japanese', 'irezumi']);
d('street', 'Ink Koi on Waves', 'waves', ['#0b2545', '#13315c', '#1d3557', '#f1faee'], { waves: 5, foam: 0.6 }, 3, ['japanese', 'mix'], [], { style: 'koi', colors: ['#000000', '#c1121f', '#f6bd60', '#fdf0d5'], amount: 0.85, mask: 0.55, scale: 3 });
d('street', 'Grunge', 'grunge', undefined, {}, 3, ['grunge', 'dirty']);
d('street', 'Red Grunge', 'grunge', ['#4a0d0d', '#1c0606', '#8a2a2a', '#c48a8a'], { dirt: 0.6 }, 3, ['grunge', 'red']);
d('street', 'Rust Bucket', 'grunge', ['#6b3a1f', '#2e1a0e', '#9c5a2e', '#c98b5b'], { dirt: 0.7, scratches: 0.6 }, 3, ['grunge', 'rust'], [['rust', 0.4]]);
d('street', 'Vintage Racing Stripes', 'stripes', 'racing', { count: 1, direction: 2, width: 0.3, pin: 0.6 }, 3, ['racing', 'stripes']);
d('street', 'Gulf-Style Stripes', 'stripes', ['#8ec5e8', '#f36f21', '#1f2a44'], { count: 2, direction: 2, width: 0.25, pin: 0.5 }, 3, ['racing', 'blue', 'orange']);
d('street', 'Rally Diagonals', 'stripes', ['#f2f2f2', '#d00000', '#1d3557'], { count: 3, direction: 1, width: 0.3, pin: 0.5 }, 3, ['racing', 'diagonal']);
d('street', 'Finish Line Checker', 'checker', ['#0d0d0d', '#f2f2f2', '#e10600'], { cells: 8, diamond: 0, lines: 0 }, 3, ['racing', 'checker']);
d('street', 'Comic Halftone', 'halftone', undefined, {}, 3, ['comic', 'pop art']);
d('street', 'Blue Comic', 'halftone', ['#e9f5ff', '#2f6fd6', '#0b1020'], { dots: 20, areas: 0.6 }, 3, ['comic', 'blue']);
d('street', 'Pop Art Neon', 'halftone', ['#fee440', '#f15bb5', '#0a0a12'], { dots: 16, amount: 0.65 }, 3, ['comic', 'neon']);
d('street', 'Rave Glitch', 'glitch', ['#0a0014', '#7cff01', '#ff00ff', '#ffffff'], { bands: 22, amount: 0.65 }, 3, ['rave', 'glitch']);
d('street', 'Punk Splatter', 'splatter', ['#0d0d0d', '#ff2d95', '#00e5ff'], { splats: 3, drops: 0.7 }, 3, ['punk', 'splatter']);
d('street', 'Ink Splatter', 'splatter', undefined, {}, 3, ['ink', 'splatter']);
d('street', 'Paintball', 'splatter', ['#f2f2f2', '#ff6d00', '#2962ff'], { splats: 4, size: 0.6, drops: 0.8 }, 3, ['colourful', 'splatter']);
d('street', 'Minimal Stripe', 'stripes', ['#111214', '#f2f2f2', '#f2f2f2'], { count: 1, direction: 1, width: 0.08, pin: 0 }, 2, ['minimal', 'team']);
d('street', 'Team Orange Stripe', 'stripes', ['#16181b', '#ff7a1a', '#f2f2f2'], { count: 1, direction: 1, width: 0.18, pin: 0.5 }, 2, ['minimal', 'team', 'orange']);
d('street', 'Mono Pinstripe', 'stripes', ['#0d0d0d', '#1a1a1a', '#bdbdbd'], { count: 8, direction: 2, width: 0.5, pin: 0.3 }, 3, ['minimal', 'pinstripe']);
d('street', 'Plaid', 'plaid', undefined, {}, 3, ['plaid', 'fabric']);
d('street', 'Grunge Plaid', 'plaid', ['#1a1a1a', '#5c0a0a', '#2b2b2b', '#bdbdbd'], { bands: 3 }, 3, ['plaid', 'grunge'], [['grunge', 0.4]]);
d('street', 'Retro Chevron', 'chevron', 'retro', { zigs: 4, bands: 4 }, 3, ['retro', 'zigzag']);
d('street', 'Black & White Chevron', 'chevron', ['#0d0d0d', '#f2f2f2', '#ff3b30'], { zigs: 5, bands: 5, height: 0.6 }, 3, ['zigzag', 'mono']);
d('street', 'Brush Strokes', 'brush', undefined, {}, 3, ['paint', 'brush']);
d('street', 'Neon Brush', 'brush', ['#0a0a12', '#00f5d4', '#f15bb5', '#fee440'], { density: 0.5, stretch: 5 }, 3, ['paint', 'neon']);
d('street', 'Neon Zebra', 'zebra', ['#0a0a12', '#00f5d4'], { stripes: 6, warp: 0.6 }, 3, ['zebra', 'neon']);
d('street', 'Sakura Stars', 'stars', ['#2b1b24', '#ff8fab', '#ffe5ec'], { stars: 7, size: 0.45, gold: 0.4 }, 3, ['pink', 'stars']);
d('street', 'Patriot Stars', 'stars', ['#0b132b', '#f4f4f4', '#c1121f'], { stars: 6, gold: 0.25 }, 3, ['stars', 'flag']);
d('street', 'Underground Bass', 'waves', ['#050505', '#1a1a1a', '#7cff01', '#e8ff8a'], { waves: 8, height: 0.3, foam: 0.3 }, 3, ['music', 'lines']);
d('street', 'Tape Deck', 'stripes', ['#1b1b1b', '#e9c46a', '#e76f51'], { count: 5, direction: 0, width: 0.35, pin: 0.4 }, 3, ['retro', 'music']);
d('street', 'Skate Checker', 'checker', ['#111111', '#e5e5e5', '#e5e5e5'], { cells: 10, diamond: 0, lines: 0 }, 3, ['checker', 'skate']);
d('street', 'Street Camo', 'urban', ['#0d0d0d', '#ff2e63', '#3a3a3a', '#bdbdbd'], { density: 0.5 }, 3, ['urban', 'pink']);
d('street', 'Graffiti Wall', 'brush', 'graffiti', { density: 0.55, stretch: 3 }, 3, ['graffiti', 'paint'], [], { style: 'drips', colors: ['#000000', '#fcf300', '#08d9d6'], amount: 0.7, mask: 0.4 });

// ---------------------------------------------------------------- Nature & art
d('nature', 'Watercolour', 'watercolor', undefined, {}, 2, ['art', 'soft']);
d('nature', 'Sunset Watercolour', 'watercolor', ['#fff4e6', '#f46036', '#8f2d56', '#ffd166'], { amount: 0.55 }, 2, ['art', 'orange']);
d('nature', 'Ocean Watercolour', 'watercolor', ['#f1faee', '#457b9d', '#1d3557', '#a8dadc'], { amount: 0.6 }, 2, ['art', 'blue']);
d('nature', 'Ice Crystals', 'crystals', undefined, {}, 3, ['ice', 'blue']);
d('nature', 'Frostbite', 'crystals', ['#e0fbfc', '#98c1d9', '#ffffff', '#3d5a80'], { cells: 8, edges: 0.8 }, 3, ['ice', 'cold']);
d('nature', 'Lava', 'cracks', undefined, {}, 3, ['lava', 'fire']);
d('nature', 'Magma', 'cracks', ['#120400', '#2b0a02', '#e85d04', '#ffba08'], { plates: 7, width: 0.45, glow: 0.9 }, 3, ['lava', 'fire']);
d('nature', 'Blue Lava', 'cracks', ['#020617', '#0f172a', '#2563eb', '#a5f3fc'], { plates: 5, glow: 0.8 }, 3, ['lava', 'blue']);
d('nature', 'Cracked Earth', 'cracks', 'earth', { plates: 5, width: 0.3, glow: 0 }, 3, ['earth', 'dry']);
d('nature', 'Dry Riverbed', 'cracks', ['#7f5539', '#9c6644', '#3d2b1f', '#2a1d14'], { plates: 8, width: 0.25, glow: 0 }, 3, ['earth', 'dry']);
d('nature', 'Lightning Storm', 'lightning', 'storm', { bolts: 3, glow: 0.5 }, 3, ['storm', 'electric']);
d('nature', 'Clouds', 'clouds', undefined, {}, 2, ['sky', 'soft']);
d('nature', 'Storm Clouds', 'clouds', ['#1b1d24', '#3a3f4b', '#6b7280', '#c7cdd6'], { cover: 0.7, soft: 0.5 }, 2, ['sky', 'dark']);
d('nature', 'Sunset Clouds', 'clouds', 'sunset', { cover: 0.55, soft: 0.6 }, 2, ['sky', 'orange']);
d('nature', 'Ocean Waves', 'waves', undefined, {}, 3, ['ocean', 'water']);
d('nature', 'Tropical Waves', 'waves', ['#03406b', '#05668d', '#02c39a', '#f0f3bd'], { waves: 4, foam: 0.6 }, 3, ['ocean', 'tropical']);
d('nature', 'Night Sea', 'waves', ['#020610', '#06122b', '#14305e', '#9fb7d8'], { waves: 6, height: 0.4, foam: 0.3 }, 3, ['ocean', 'dark']);
d('nature', 'Topographic', 'topo', undefined, {}, 2, ['map', 'lines']);
d('nature', 'Green Topographic', 'topo', ['#1f2d1c', '#c7d9a3', '#ffffff'], { levels: 18 }, 2, ['map', 'green']);
d('nature', 'White Topographic', 'topo', ['#f2f2f2', '#6b7280', '#111111'], { levels: 14, width: 0.3 }, 2, ['map', 'minimal']);
d('nature', 'Leaves', 'leaves', undefined, {}, 3, ['botanical', 'green']);
d('nature', 'Autumn Leaves', 'leaves', ['#2b1d12', '#c2641a', '#e8a15a', '#6b3d17'], { leaves: 5 }, 3, ['botanical', 'orange']);
d('nature', 'Tropical Leaves', 'leaves', ['#052e16', '#15803d', '#4ade80', '#bbf7d0'], { leaves: 4, size: 0.8 }, 3, ['botanical', 'tropical']);
d('nature', 'Snake Scales', 'scales', undefined, {}, 3, ['animal', 'reptile']);
d('nature', 'Red Dragon Scales', 'scales', ['#2a0505', '#9b111e', '#ffb3b3'], { scales: 10, shine: 0.6 }, 3, ['animal', 'dragon', 'red']);
d('nature', 'Black Dragon Scales', 'scales', ['#050505', '#1f2933', '#7b8794'], { scales: 9 }, 3, ['animal', 'dragon', 'black']);
d('nature', 'Leopard', 'leopard', undefined, {}, 3, ['animal', 'spots']);
d('nature', 'Snow Leopard', 'leopard', ['#e9ecef', '#2b2d31', '#8d99ae'], { spots: 6 }, 3, ['animal', 'white']);
d('nature', 'Neon Leopard', 'leopard', ['#0a0a12', '#f15bb5', '#00f5d4'], { spots: 5, size: 0.6 }, 3, ['animal', 'neon']);
d('nature', 'Zebra', 'zebra', undefined, {}, 3, ['animal', 'stripes']);
d('nature', 'Bengal Tiger', 'tiger', ['#d1781c', '#2a1608', '#0d0603'], { stripes: 3, thickness: 0.45, warp: 0.6, soft: 0.02 }, 3, ['animal', 'orange']);
d('nature', 'Giraffe', 'cells', ['#f0e2c0', '#a0622d', '#8a5225', '#f0e2c0'], { cells: 4, outline: 0.55, jitter: 1 }, 3, ['animal', 'spots']);
d('nature', 'Geometric Earth', 'lowpoly', 'earth', { cells: 5 }, 3, ['geometric', 'earth']);
d('nature', 'Ink Splashes', 'splatter', ['#f6f1e7', '#111111', '#7f1d1d'], { splats: 3, size: 0.6, drops: 0.5 }, 3, ['ink', 'art']);
d('nature', 'Forest Floor', 'multicam', 'forest', { density: 0.6 }, 3, ['forest', 'green']);
d('nature', 'Coral Reef', 'cells', ['#03406b', '#ff7f50', '#ffb4a2', '#f0f3bd'], { cells: 6, outline: 0.25, jitter: 1 }, 3, ['ocean', 'coral']);
d('nature', 'Aurora', 'iridescent', ['#020617', '#22c55e', '#a855f7', '#38bdf8'], { bands: 2, warp: 0.9, soft: 0.9 }, 2, ['sky', 'northern lights']);
d('nature', 'Sahara Dunes', 'waves', ['#7d5a32', '#b08968', '#e6ccb2', '#fff1dc'], { waves: 4, height: 0.6, foam: 0 }, 3, ['desert', 'sand']);
d('nature', 'Moss Stone', 'grunge', ['#3a4a2f', '#1f2a18', '#6b7b4f', '#9aa77a'], { dirt: 0.6, scratches: 0.2 }, 3, ['stone', 'green']);
d('nature', 'Birch Bark', 'brushed', ['#e8e4dc', '#f7f5f0', '#2b2b2b'], { streaks: 20, contrast: 0.9 }, 3, ['wood', 'white']);
d('nature', 'Volcanic Rock', 'grunge', ['#1c1a19', '#0d0c0b', '#3b3634', '#8a2c0b'], { dirt: 0.8, scratches: 0.1 }, 3, ['stone', 'dark']);
d('nature', 'Peacock', 'scales', ['#062a2f', '#0e7c7b', '#d4af37'], { scales: 8, shine: 0.8 }, 3, ['animal', 'teal']);
d('nature', 'Honeycomb', 'hex', ['#2b1a05', '#f4a261', '#e9a23b'], { cells: 7, accent: 0.25, gap: 0.2 }, 3, ['bee', 'hex']);
d('nature', 'Blossom Watercolour', 'watercolor', ['#fff5f8', '#ff8fab', '#c9184a', '#ffd6e0'], { amount: 0.5, edges: 0.7 }, 2, ['art', 'pink', 'flowers']);

export const DESIGN_PRESETS: readonly DesignPreset[] = presets;
export const DESIGN_MAP = new Map(DESIGN_PRESETS.map((p) => [p.id, p]));

/** Search by name, tag, style, category or colour words. Every query word must match. */
export function searchDesigns(q: string, list: readonly DesignPreset[] = DESIGN_PRESETS): DesignPreset[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((p) => {
    const cat = DESIGN_CATEGORIES.find((c) => c.id === p.category)?.label ?? '';
    const hay = `${p.name} ${p.tags.join(' ')} ${cat} ${STYLE_MAP.get(p.spec.base.style)?.label ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Designs that share a style, palette family or tags with this one. */
export function similarDesigns(p: DesignPreset, n = 8): DesignPreset[] {
  return DESIGN_PRESETS.filter((x) => x.id !== p.id)
    .map((x) => ({ x, score: (x.spec.base.style === p.spec.base.style ? 3 : 0) + x.tags.filter((t) => p.tags.includes(t)).length + (x.category === p.category ? 1 : 0) }))
    .filter((e) => e.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((e) => e.x);
}
