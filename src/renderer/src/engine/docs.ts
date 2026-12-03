/**
 * Creating and opening documents: camo tiles for a camo slot, weapon textures (skins) from the
 * game's colour map (+ mask from its alpha), blank documents and project files.
 */
import type { DocumentData, DocumentKind, DocumentTarget, Layer, RasterLayer } from '@shared/document/model';
import { baseLayer, newId } from '@shared/document/model';
import type { PixelBuffer } from '@shared/document/composite';
import { loadProject } from '@shared/document/project';
import { resizeRaster } from '@shared/image/raster';
import type { WeaponEntry } from '@shared/types';
import { DocSession } from './session';
import { loadGameImage } from './images';
import { useApp, useDocs, useView } from '../state/app';

export function createDocument(kind: DocumentKind, width: number, height: number, name: string, target: Partial<DocumentTarget> = {}): DocumentData {
  const now = new Date().toISOString();
  return {
    id: newId('d'),
    name,
    kind,
    width,
    height,
    stacks: { color: [] },
    target: { weaponId: null, weaponName: null, camoSlot: null, image: null, specularImage: null, ...target },
    guides: [],
    meta: { author: '', description: '', createdAt: now, modifiedAt: now, tags: [] },
  };
}

function rasterLayer(buffers: Map<string, PixelBuffer>, buf: PixelBuffer, name: string, extra: Partial<RasterLayer> = {}): RasterLayer {
  const id = newId('b');
  buffers.set(id, buf);
  return { ...baseLayer(name), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: buf.width, h: buf.height }, ...extra };
}

function opaque(b: PixelBuffer): PixelBuffer {
  const d = new Uint8ClampedArray(b.data);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  return { width: b.width, height: b.height, data: d };
}

function alphaAsGray(b: PixelBuffer): PixelBuffer {
  const d = new Uint8ClampedArray(b.width * b.height * 4);
  for (let i = 0; i < b.width * b.height; i++) {
    const a = b.data[i * 4 + 3];
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = a;
    d[i * 4 + 3] = 255;
  }
  return { width: b.width, height: b.height, data: d };
}

export function openSession(doc: DocumentData, buffers: Map<string, PixelBuffer>, opts: { path?: string | null; notes?: string[]; original?: PixelBuffer | null } = {}): DocSession {
  const s = new DocSession(doc, buffers);
  s.filePath = opts.path ?? null;
  s.importNotes = opts.notes ?? [];
  if (opts.original) s.original.color = opts.original;
  useView.getState().set({ selectedComponent: null, hoverComponent: null, highlightIslands: [], hiddenPrims: [], attachments: [], previewSlot: doc.kind === 'camo' ? null : useView.getState().previewSlot });
  useDocs.getState().add(s);
  if (doc.target.weaponId) useApp.getState().pushRecentWeapon(doc.target.weaponId);
  return s;
}

export interface NewCamoOptions {
  weapon: WeaponEntry | null;
  slot: string | null;
  size: number;
  start: 'original' | 'blank';
  name?: string;
}

/** A camo tile document that replaces weapon_camo_<slot> (a seamless tile scaled by detailScale in game). */
export async function newCamoDocument(o: NewCamoOptions): Promise<DocSession> {
  const slot = o.weapon?.camoSlots.find((s) => s.id === o.slot) ?? null;
  const image = slot?.detailImage ?? (o.slot ? `weapon_camo_${o.slot}` : null);
  const name = o.name ?? (slot ? `${slot.name} camo` : 'New camo');
  const doc = createDocument('camo', o.size, o.size, name, { weaponId: o.weapon?.id ?? null, weaponName: o.weapon?.displayName ?? null, camoSlot: o.slot, image });
  const buffers = new Map<string, PixelBuffer>();
  const layers: Layer[] = [];
  let original: PixelBuffer | null = null;
  if (image && o.start === 'original') {
    const g = await loadGameImage(image);
    if (g) {
      original = g.buffer;
      const fitted = g.buffer.width === o.size && g.buffer.height === o.size ? opaque(g.buffer) : opaque(resizeRaster(g.buffer, o.size, o.size) as PixelBuffer);
      layers.push(rasterLayer(buffers, fitted, `Original ${image}`, { role: 'original' }));
    }
  }
  if (!layers.length) {
    const d = new Uint8ClampedArray(o.size * o.size * 4);
    for (let i = 0; i < o.size * o.size; i++) d.set([92, 96, 84, 255], i * 4);
    layers.push(rasterLayer(buffers, { width: o.size, height: o.size, data: d }, 'Background'));
  }
  layers.push(rasterLayer(buffers, { width: o.size, height: o.size, data: new Uint8ClampedArray(o.size * o.size * 4) }, 'Paint', { role: 'paint' }));
  doc.stacks.color = layers;
  return openSession(doc, buffers, { original });
}

export interface NewSkinOptions {
  weapon: WeaponEntry;
  image: string;
  includeSpec: boolean;
  name?: string;
}

/** A weapon texture document that replaces one of the weapon's colour maps. */
export async function newSkinDocument(o: NewSkinOptions): Promise<DocSession> {
  const g = await loadGameImage(o.image);
  if (!g) throw new Error(`The game image ${o.image} could not be read. Rebuild the weapon database or check the game installation.`);
  const W = g.buffer.width, H = g.buffer.height;
  const mat = o.weapon.materials.find((m) => m.textures.some((t) => t.semantic === 'colorMap' && t.image === o.image));
  const specImage = mat?.textures.find((t) => t.semantic === 'specularMap')?.image ?? null;
  const doc = createDocument('skin', W, H, o.name ?? `${o.weapon.displayName} skin`, { weaponId: o.weapon.id, weaponName: o.weapon.displayName, camoSlot: null, image: o.image, specularImage: specImage });
  const buffers = new Map<string, PixelBuffer>();
  doc.stacks.color = [
    rasterLayer(buffers, opaque(g.buffer), `Original ${o.image}`, { role: 'original', locked: true }),
    rasterLayer(buffers, { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }, 'Paint', { role: 'paint' }),
  ];
  // the alpha channel of a camo-capable colour map is the camo mask
  let hasMask = false;
  for (let i = 3; i < g.buffer.data.length; i += 4)
    if (g.buffer.data[i] < 255) {
      hasMask = true;
      break;
    }
  if (hasMask || mat?.camoCapable) doc.stacks.mask = [rasterLayer(buffers, alphaAsGray(g.buffer), 'Original camo mask', { role: 'original' })];
  if (o.includeSpec && specImage) {
    const sp = await loadGameImage(specImage);
    if (sp && sp.buffer.width === W && sp.buffer.height === H) {
      doc.stacks.specular = [rasterLayer(buffers, opaque(sp.buffer), `Original ${specImage}`, { role: 'original' })];
      doc.stacks.gloss = [rasterLayer(buffers, alphaAsGray(sp.buffer), 'Original gloss', { role: 'original' })];
    }
  }
  const s = openSession(doc, buffers, { original: g.buffer });
  s.activeLayerId = doc.stacks.color[1].id;
  return s;
}

export function newBlankDocument(kind: DocumentKind, w: number, h: number, name: string, weapon: WeaponEntry | null = null): DocSession {
  const doc = createDocument(kind, w, h, name, { weaponId: weapon?.id ?? null, weaponName: weapon?.displayName ?? null });
  const buffers = new Map<string, PixelBuffer>();
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(kind === 'camo' ? [92, 96, 84, 255] : [128, 128, 128, 255], i * 4);
  doc.stacks.color = [rasterLayer(buffers, { width: w, height: h, data: d }, 'Background'), rasterLayer(buffers, { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, 'Paint', { role: 'paint' })];
  return openSession(doc, buffers);
}

/** Opens a .iw4camo project (validated, migrated). */
export function openProject(bytes: Uint8Array, path: string | null): DocSession {
  const p = loadProject(bytes);
  // already open? switch to it
  const existing = useDocs.getState().sessions.find((s) => (path && s.filePath === path) || s.doc.id === p.doc.id);
  if (existing) {
    useDocs.getState().setActive(existing.id);
    return existing;
  }
  const notes = [...p.warnings];
  if (p.migratedFrom !== null) notes.unshift(`Project was upgraded from format version ${p.migratedFrom}. Saving writes the current version; the original file is kept until you save over it.`);
  const s = openSession(p.doc, p.buffers, { path, notes });
  if (path) {
    const st = useApp.getState();
    void st.updateSettings({ recentProjects: [path, ...st.settings.recentProjects.filter((x) => x !== path)].slice(0, 15) });
  }
  if (notes.length) useApp.getState().toast('warn', 'Project opened with notes', notes.join('\n'));
  return s;
}
