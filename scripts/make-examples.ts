/**
 * Builds the example files in examples/ with the app's own document, generator, project, pack,
 * PSD and IWI code (so they are exactly what the app itself writes):
 *   examples/projects/*.iw4camo      layered camo projects (generated pattern group + Paint layer)
 *   examples/example-pack.iw4camopack those projects with previews and ready-to-install IWIs
 *   examples/layered-camo.psd        a layered PSD (groups, blend modes, mask, adjustment)
 *
 * Run with `npm run examples` (bundled by rolldown, then run by Node). Contains no game assets.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PixelStore, compositeStack } from '../src/shared/document/composite';
import { baseLayer, newId, type DocumentData, type GroupLayer, type Layer, type RasterLayer } from '../src/shared/document/model';
import { saveProject, savePack } from '../src/shared/document/project';
import { exportPsd } from '../src/shared/document/psd';
import { generatePattern, patternToLayers, type GenerateRequest } from '../src/shared/generate/generator';
import { STYLE_MAP } from '../src/shared/generate/styles';
import { resizeRaster } from '../src/shared/image/raster';
import { buildChannelMaps, encodeIwiImage, type ImageTarget } from '../src/shared/export/textures';
import { encodePng } from '../src/shared/formats/png';
import { IwiFlags } from '../src/shared/formats/iwi';

const OUT = join(process.cwd(), 'examples');
const APP = 'IW4X Camo Studio 0.1.0 (examples)';
const SIZE = 512;

interface Example {
  name: string;
  style: string;
  palette?: string[];
  scale?: number;
  seed: number;
  /** camo slot (camotable id) the example is set up to replace */
  slot: string;
  description: string;
}

const EXAMPLES: Example[] = [
  { name: 'Orange Tiger', style: 'tiger', palette: ['#1a1c20', '#ff7a1a', '#c2410c', '#0b0c0f'], seed: 7, slot: 'orange_fall', description: 'Black and orange tiger stripes.' },
  { name: 'Arctic Digital', style: 'digital', palette: ['#e8ecef', '#b9c1c8', '#7d868f', '#4a5058'], seed: 21, slot: 'arctic', description: 'Pixel camo in snow greys.' },
  { name: 'Classic Woodland', style: 'woodland', seed: 1234, slot: 'woodland', description: 'Four-colour woodland in earth tones.' },
  { name: 'Red Hex', style: 'hex', palette: ['#1a0b0b', '#7f1d1d', '#dc2626', '#2a2a2a'], seed: 99, slot: 'red_urban', description: 'Honeycomb cells in reds.' },
];

function newDoc(name: string, slot: string, description: string): DocumentData {
  const now = new Date().toISOString();
  return {
    id: newId('d'),
    name,
    kind: 'camo',
    width: SIZE,
    height: SIZE,
    stacks: { color: [] },
    target: { weaponId: null, weaponName: null, camoSlot: slot, image: `weapon_camo_${slot}`, specularImage: null },
    guides: [],
    meta: { author: 'IW4X Camo Studio examples', description, createdAt: now, modifiedAt: now, tags: ['example'] },
  };
}

function rasterLayer(store: PixelStore, name: string, data: Uint8ClampedArray, extra: Partial<RasterLayer> = {}): RasterLayer {
  const id = newId('b');
  store.set(id, { width: SIZE, height: SIZE, data });
  return { ...baseLayer(name), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: SIZE, h: SIZE }, ...extra };
}

function build(ex: Example): { doc: DocumentData; store: PixelStore } {
  const style = STYLE_MAP.get(ex.style);
  if (!style) throw new Error(`unknown style ${ex.style}`);
  const store = new PixelStore();
  const doc = newDoc(ex.name, ex.slot, ex.description);
  const req: GenerateRequest = { style: ex.style, seed: ex.seed, params: {}, palette: ex.palette ?? style.palette, scale: ex.scale ?? 3, space: 'tile', width: SIZE, height: SIZE, supersample: 2 };
  const gen = patternToLayers(generatePattern(req), req);
  gen.buffers.forEach((b, id) => store.set(id, b));
  doc.stacks.color = [gen.group, rasterLayer(store, 'Paint', new Uint8ClampedArray(SIZE * SIZE * 4), { role: 'paint' })];
  return { doc, store };
}

const composite = (doc: DocumentData, store: PixelStore) => {
  const c = compositeStack(doc.stacks.color ?? [], store, doc.width, doc.height, { background: [128, 128, 128, 255] });
  return { width: doc.width, height: doc.height, data: new Uint8ClampedArray(c.data) };
};
const png = (r: { width: number; height: number; data: Uint8ClampedArray }) => encodePng(r);

// weapon_camo_* in the game: DXT1 with mipmaps (flags 0x340 on the 128×128 originals); a larger
// power-of-two size is allowed and kept here for detail
const camoTarget = (name: string): ImageTarget => ({ name, format: 'DXT1', flags: 0x340 & ~IwiFlags.NOMIPMAPS, mipmaps: true, width: SIZE, height: SIZE });

mkdirSync(join(OUT, 'projects'), { recursive: true });
const items = [];
const images = [];
for (const ex of EXAMPLES) {
  const { doc, store } = build(ex);
  const full = composite(doc, store);
  const thumb = resizeRaster(full, 256, 256) as typeof full;
  const bytes = saveProject(doc, store, { app: APP, composite: full, thumbnail: thumb });
  const file = `${ex.name.replace(/\s+/g, '-').toLowerCase()}.iw4camo`;
  writeFileSync(join(OUT, 'projects', file), bytes);
  items.push({ name: ex.name, kind: 'camo' as const, weaponName: null, target: doc.target.image, project: bytes, preview: png(thumb) });
  const maps = buildChannelMaps(doc, store);
  images.push({ name: `${doc.target.image}.iwi`, bytes: encodeIwiImage(maps.color, camoTarget(doc.target.image!)) });
  console.log(`projects/${file}  (${(bytes.length / 1024).toFixed(0)} KiB)`);
}

const pack = savePack({
  name: 'Camo Studio examples',
  author: 'IW4X Camo Studio examples',
  description: 'Four generated camos, one per camo slot (woodland, arctic, red urban, orange fall), with installable images.',
  app: APP,
  items,
  images,
});
writeFileSync(join(OUT, 'example-pack.iw4camopack'), pack);
console.log(`example-pack.iw4camopack  (${(pack.length / 1024).toFixed(0)} KiB)`);

// a layered PSD: generated colours in a group, a multiply grime layer with a mask, a clipped
// highlight, and a hue/saturation adjustment, to show what survives the PSD round trip
{
  const { doc, store } = build(EXAMPLES[2]);
  doc.name = 'Layered camo (PSD example)';
  const grime = new Uint8ClampedArray(SIZE * SIZE * 4);
  const mask = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const n = (Math.sin(x * 0.05) * Math.cos(y * 0.043) + 1) * 0.5;
      const v = 150 + n * 90;
      grime.set([v, v * 0.96, v * 0.9, 255], i);
      const m = Math.max(0, Math.min(255, (x / SIZE) * 255));
      mask.set([m, m, m, 255], i);
    }
  const maskId = newId('b');
  store.set(maskId, { width: SIZE, height: SIZE, data: mask });
  const grimeLayer = rasterLayer(store, 'Grime (multiply, masked)', grime, {
    blend: 'multiply',
    opacity: 0.7,
    mask: { pixels: maskId, bounds: { x: 0, y: 0, w: SIZE, h: SIZE }, defaultValue: 0, enabled: true, linked: true },
  });
  const stripe = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 200; y < 260; y++) for (let x = 0; x < SIZE; x++) stripe.set([255, 140, 40, 200], (y * SIZE + x) * 4);
  const details: GroupLayer = { ...baseLayer('Details'), type: 'group', blend: 'pass-through', collapsed: false, children: [grimeLayer, rasterLayer(store, 'Highlight (clipped, screen)', stripe, { blend: 'screen', clip: true })] };
  const adj: Layer = { ...baseLayer('Warmer'), type: 'adjustment', adjustment: { kind: 'hueSaturation', hue: 8, saturation: 10, lightness: 0, colorize: false } };
  const [gen, paint] = doc.stacks.color!;
  doc.stacks.color = [gen, details, adj, paint];
  const { bytes, notes } = exportPsd(doc, store);
  writeFileSync(join(OUT, 'layered-camo.psd'), bytes);
  console.log(`layered-camo.psd  (${(bytes.length / 1024).toFixed(0)} KiB)${notes.length ? `\n  notes: ${notes.join('; ')}` : ''}`);
}
