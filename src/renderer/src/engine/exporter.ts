/**
 * Export planning and encoding. A plan lists every game image the document produces, with
 * output settings matched to the original game image, validation results and the weapons that
 * share each image (so replacing one camo slot never silently changes other weapons unnoticed).
 */
import type { DocSession } from './session';
import type { IwiHeader } from '@shared/formats/iwi';
import { buildChannelMaps, buildMenuSwatch, checkTarget, defaultTarget, menuSwatchTarget, type ImageTarget, type TargetCheck } from '@shared/export/textures';
import type { Raster } from '@shared/image/raster';
import { buildZip } from '@shared/formats/zip';
import { encodePng } from '@shared/formats/png';
import { writeTga } from '@shared/formats/tga';
import { exportPsd } from '@shared/document/psd';
import type { WeaponIndex } from '@shared/types';
import { loadGameImage } from './images';
import { compute } from './compute';
import { resizeRaster } from '@shared/image/raster';

export type OutputRole = 'camo' | 'menu' | 'color' | 'spec';

export interface PlannedImage {
  role: OutputRole;
  label: string;
  image: Raster;
  target: ImageTarget;
  original: IwiHeader | null;
  originalSource: string | null;
  enabled: boolean;
  hasMask: boolean;
  /** weapon display names sharing this image */
  affected: string[];
}

export interface ExportPlan {
  workflow: 'camo-slot' | 'weapon-texture';
  images: PlannedImage[];
  notes: string[];
}

function affectedBy(index: WeaponIndex | null, image: string): string[] {
  if (!index) return [];
  const ids = index.imageUsers[image] ?? [];
  return ids.map((id) => index.weapons.find((w) => w.id === id)?.displayName ?? id);
}

export async function planExport(s: DocSession, index: WeaponIndex | null, opts: { imageName?: string; includeMenu?: boolean } = {}): Promise<ExportPlan> {
  const doc = s.doc;
  const maps = buildChannelMaps(doc, s.store);
  const notes: string[] = [];
  const images: PlannedImage[] = [];
  if (doc.kind === 'camo') {
    const name = opts.imageName ?? doc.target.image ?? (doc.target.camoSlot ? `weapon_camo_${doc.target.camoSlot}` : 'weapon_camo_custom');
    const orig = await loadGameImage(name);
    const t = defaultTarget(doc, name, orig?.header ?? null, false);
    // keep the document resolution unless it is invalid; the original size is only a default
    if (orig?.header && (doc.width !== orig.header.width || doc.height !== orig.header.height)) {
      t.width = doc.width;
      t.height = doc.height;
    }
    images.push({ role: 'camo', label: 'Camo detail map', image: maps.color, target: t, original: orig?.header ?? null, originalSource: orig?.source ?? null, enabled: true, hasMask: false, affected: affectedBy(index, name) });
    const slot = doc.target.camoSlot ?? (/^weapon_camo_(.+)$/.exec(name)?.[1] ?? null);
    if (slot && opts.includeMenu !== false) {
      const menuName = `weapon_camo_menu_${slot}`;
      const mo = await loadGameImage(menuName);
      const mt = menuSwatchTarget(slot, mo?.header ?? null);
      images.push({ role: 'menu', label: 'Create-a-Class menu swatch', image: buildMenuSwatch(maps.color, mt.width, mt.height), target: mt, original: mo?.header ?? null, originalSource: mo?.source ?? null, enabled: true, hasMask: false, affected: [] });
    }
    notes.push('Camo detail maps are shared: every weapon that uses this camo slot shows the new pattern.');
    return { workflow: 'camo-slot', images, notes };
  }
  const name = opts.imageName ?? doc.target.image ?? 'weapon_custom_col';
  const orig = await loadGameImage(name);
  const t = defaultTarget(doc, name, orig?.header ?? null, maps.hasMask);
  if (orig?.header && (doc.width !== orig.header.width || doc.height !== orig.header.height)) {
    t.width = doc.width;
    t.height = doc.height;
  }
  images.push({ role: 'color', label: 'Colour map (alpha = camo mask)', image: maps.color, target: t, original: orig?.header ?? null, originalSource: orig?.source ?? null, enabled: true, hasMask: maps.hasMask, affected: affectedBy(index, name) });
  if (maps.spec && doc.target.specularImage) {
    const so = await loadGameImage(doc.target.specularImage);
    const st = defaultTarget(doc, doc.target.specularImage, so?.header ?? null, true);
    if (so?.header && (doc.width !== so.header.width || doc.height !== so.header.height)) {
      st.width = doc.width;
      st.height = doc.height;
    }
    images.push({ role: 'spec', label: 'Specular map (alpha = gloss)', image: maps.spec, target: st, original: so?.header ?? null, originalSource: so?.source ?? null, enabled: true, hasMask: true, affected: affectedBy(index, doc.target.specularImage) });
  } else if (maps.spec) notes.push('The document has specular/gloss channels but no target specular image name; set one in Document settings to export it.');
  if (!maps.hasMask) notes.push('No camo mask channel: the colour map alpha will be fully opaque (camo covers the whole texture where the material supports camo).');
  return { workflow: 'weapon-texture', images, notes };
}

export function checkPlanned(p: PlannedImage): TargetCheck {
  return checkTarget(p.target, p.image, { original: p.original, hasMask: p.hasMask, isCamo: p.role === 'camo' });
}

/** Encode the enabled images to IWI (in workers). */
export async function encodePlan(plan: ExportPlan, onProgress?: (i: number, n: number, name: string) => void): Promise<{ name: string; path: string; bytes: Uint8Array }[]> {
  const list = plan.images.filter((p) => p.enabled);
  let done = 0;
  return Promise.all(
    list.map(async (p) => {
      const bytes = await compute.iwi(p.image, p.target);
      onProgress?.(++done, list.length, p.target.name);
      return { name: p.target.name, path: `images/${p.target.name}.iwi`, bytes };
    }),
  );
}

/** An IWD (ZIP) with images/*.iwi, entries stored uncompressed like retail IWDs. */
export function buildIwd(files: { path: string; bytes: Uint8Array }[]): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.path] = f.bytes;
  return buildZip(entries, { store: true });
}

export type FlatFormat = 'png' | 'tga' | 'dds';

export async function encodeFlat(img: Raster, fmt: FlatFormat, target?: ImageTarget): Promise<Uint8Array> {
  if (fmt === 'png') return compute.png(img);
  if (fmt === 'tga') return writeTga(img);
  return compute.dds(img, target ?? { format: 'DXT5', mipmaps: true, width: img.width, height: img.height });
}

/** A ZIP with every map as PNG + game-ready IWI, plus a readme. */
export async function buildExportZip(plan: ExportPlan, s: DocSession, appVersion: string): Promise<Uint8Array> {
  const entries: Record<string, Uint8Array> = {};
  const iwis = await encodePlan(plan);
  for (const f of iwis) entries[f.path] = f.bytes;
  for (const p of plan.images.filter((x) => x.enabled)) entries[`png/${p.target.name}.png`] = await compute.png(p.target.width === p.image.width && p.target.height === p.image.height ? p.image : resizeRaster(p.image, p.target.width, p.target.height));
  const readme = [
    `${s.doc.name} — exported by IW4X Camo Studio ${appVersion}`,
    '',
    'images/*.iwi  game-ready textures. Put them in an IWD (zip) inside your IW4x mod folder,',
    '              e.g. mods/<yourmod>/z_camo.iwd, or in userraw/images for clients that load userraw.',
    'png/*.png     the same images as PNG for editing elsewhere.',
    '',
    ...plan.images.filter((p) => p.enabled).map((p) => `${p.target.name}: ${p.target.width}x${p.target.height} ${p.target.format}${p.target.mipmaps ? ' + mips' : ''} flags 0x${p.target.flags.toString(16)}`),
    '',
    ...plan.notes,
  ].join('\r\n');
  entries['README.txt'] = new TextEncoder().encode(readme);
  return buildZip(entries, { storeMatching: /\.(png|iwi)$/i });
}

export async function projectBytes(s: DocSession, appVersion: string): Promise<Uint8Array> {
  const comp = buildChannelMaps(s.doc, s.store).color;
  const thumbScale = Math.min(1, 256 / Math.max(comp.width, comp.height));
  const thumb = resizeRaster(comp, Math.max(1, Math.round(comp.width * thumbScale)), Math.max(1, Math.round(comp.height * thumbScale)));
  return compute.project(s.doc, s.store, { app: `IW4X Camo Studio ${appVersion}`, composite: { ...comp, data: opaqueCopy(comp.data) }, thumbnail: { ...thumb, data: opaqueCopy(thumb.data) } });
}

function opaqueCopy(d: Uint8ClampedArray): Uint8ClampedArray {
  const c = new Uint8ClampedArray(d);
  for (let i = 3; i < c.length; i += 4) c[i] = 255;
  return c;
}

export function psdBytes(s: DocSession, psb = false): { bytes: Uint8Array; notes: string[] } {
  return exportPsd(s.doc, s.store, { psb, channelGroups: true });
}

export { encodePng };
