/**
 * Drag & drop / open-file import. Every file is identified by its content (not its extension),
 * size-checked, and routed: projects and packs open, PSD/PSB open as layered documents with a
 * compatibility report, OpenRaster keeps its layers, flat images become layers (or documents),
 * models become the 3D preview, and ZIP/IWD archives are listed so the user picks what to use.
 */
import { sniff } from '@shared/formats/sniff';
import { listZip, safeUnzip, strFromU8 } from '@shared/formats/zip';
import { importPsd, type PsdReport } from '@shared/document/psd';
import { loadPack, type LoadedPack } from '@shared/document/project';
import type { BlendMode, DocumentData, GroupLayer, Layer, RasterLayer } from '@shared/document/model';
import { baseLayer, newId } from '@shared/document/model';
import type { PixelBuffer } from '@shared/document/composite';
import { decodePng } from '@shared/formats/png';
import { decodeImage } from './images';
import { parseModelFile } from './models';
import { createDocument, openProject, openSession } from './docs';
import { addImageLayer } from './layerOps';
import { useApp, useDocs } from '../state/app';
import { useModel } from '../state/model';
import { errorMessage } from '../lib/api';

export const MAX_IMPORT_BYTES = 1536 * 1024 * 1024;

export interface IncomingFile {
  name: string;
  bytes: Uint8Array;
  path?: string | null;
}

export type ImportReportArg =
  | { kind: 'psd'; report: PsdReport; docName: string; sessionId?: string }
  | { kind: 'archive'; name: string; bytes: Uint8Array; entries: { path: string; size: number; label: string }[] }
  | { kind: 'notes'; title: string; notes: string[] };

const IMAGE_ENTRY = /\.(iwi|dds|png|tga|jpe?g|webp|bmp|tiff?|psd|psb|svg)$/i;

function guessKind(w: number, h: number): 'camo' | 'skin' {
  return w === h && w <= 2048 ? 'camo' : 'skin';
}

const ORA_BLEND: Record<string, BlendMode> = {
  'svg:src-over': 'normal', 'svg:multiply': 'multiply', 'svg:screen': 'screen', 'svg:overlay': 'overlay', 'svg:darken': 'darken',
  'svg:lighten': 'lighten', 'svg:color-dodge': 'color-dodge', 'svg:color-burn': 'color-burn', 'svg:hard-light': 'hard-light',
  'svg:soft-light': 'soft-light', 'svg:difference': 'difference', 'svg:exclusion': 'exclusion', 'svg:hue': 'hue',
  'svg:saturation': 'saturation', 'svg:color': 'color', 'svg:luminosity': 'luminosity', 'svg:plus': 'add',
};

/** OpenRaster (.ora): stack.xml + PNG layers; first child in the XML is the topmost layer. */
export function importOra(bytes: Uint8Array, name: string): { doc: DocumentData; buffers: Map<string, PixelBuffer>; notes: string[] } {
  const { files } = safeUnzip(bytes, (p) => p === 'stack.xml' || /\.png$/i.test(p), { maxEntries: 5000, maxTotalBytes: 1536 * 1024 * 1024, maxEntryBytes: 512 * 1024 * 1024 });
  const xml = files.get('stack.xml');
  if (!xml) throw new Error(`${name}: not an OpenRaster file (stack.xml missing)`);
  const dom = new DOMParser().parseFromString(strFromU8(xml), 'application/xml');
  const image = dom.querySelector('image');
  const W = Number(image?.getAttribute('w')), H = Number(image?.getAttribute('h'));
  if (!(W > 0 && H > 0 && W <= 8192 && H <= 8192)) throw new Error(`${name}: invalid or too large canvas size ${W}×${H}`);
  const buffers = new Map<string, PixelBuffer>();
  const notes: string[] = [];
  const parse = (el: Element): Layer | null => {
    const common = {
      name: (el.getAttribute('name') ?? 'Layer').slice(0, 120),
      opacity: Math.max(0, Math.min(1, Number(el.getAttribute('opacity') ?? 1))),
      visible: el.getAttribute('visibility') !== 'hidden',
    };
    const op = el.getAttribute('composite-op') ?? 'svg:src-over';
    const blend = ORA_BLEND[op];
    if (!blend) notes.push(`${common.name}: blend mode ${op} is not supported; using Normal.`);
    if (el.tagName === 'stack') {
      const children = [...el.children].map(parse).filter((x): x is Layer => !!x).reverse();
      const g: GroupLayer = { ...baseLayer(common.name), ...common, blend: el.getAttribute('isolation') === 'isolate' ? blend ?? 'normal' : 'pass-through', type: 'group', children, collapsed: false };
      return g;
    }
    if (el.tagName !== 'layer') return null;
    const src = el.getAttribute('src') ?? '';
    const data = files.get(src.replace(/^\.?\//, ''));
    if (!data) {
      notes.push(`${common.name}: image ${src} missing from the archive; layer skipped.`);
      return null;
    }
    const buf = decodePng(data);
    const id = newId('b');
    buffers.set(id, buf);
    const l: RasterLayer = { ...baseLayer(common.name), ...common, blend: blend ?? 'normal', type: 'raster', pixels: id, bounds: { x: Math.round(Number(el.getAttribute('x') ?? 0)), y: Math.round(Number(el.getAttribute('y') ?? 0)), w: buf.width, h: buf.height } };
    return l;
  };
  const root = dom.querySelector('image > stack');
  const layers = root ? [...root.children].map(parse).filter((x): x is Layer => !!x).reverse() : [];
  if (!layers.length) throw new Error(`${name}: no layers found`);
  const doc = createDocument(guessKind(W, H), W, H, name.replace(/\.[^.]+$/, ''));
  doc.stacks.color = layers;
  return { doc, buffers, notes };
}

/** Open or place one file. `asLayer`: put images into the active document instead of opening new ones. */
export async function importFile(f: IncomingFile, opts: { asLayer?: boolean } = {}): Promise<void> {
  const app = useApp.getState();
  if (f.bytes.length > MAX_IMPORT_BYTES) throw new Error(`${f.name} is ${(f.bytes.length / 1048576).toFixed(0)} MB; the import limit is ${MAX_IMPORT_BYTES / 1048576} MB.`);
  if (!f.bytes.length) throw new Error(`${f.name} is empty`);
  const s = sniff(f.bytes, f.name);
  if (s.extensionMismatch) app.toast('warn', `${f.name}: ${s.extensionMismatch}`, `Treating it as ${s.label}.`);
  const active = useDocs.getState().active();
  switch (s.category) {
    case 'archive': {
      const names = listZip(f.bytes).map((e) => e.name);
      if (names.includes('project.json')) {
        openProject(f.bytes, f.path ?? null);
        return;
      }
      if (names.includes('pack.json')) {
        const pack: LoadedPack = loadPack(f.bytes);
        app.openDialog('pack-open', { pack, name: f.name });
        return;
      }
      if (names.includes('stack.xml')) {
        const r = importOra(f.bytes, f.name);
        const sess = openSession(r.doc, r.buffers, { notes: r.notes });
        if (r.notes.length) app.openDialog('import-report', { kind: 'notes', title: `OpenRaster import: ${f.name}`, notes: r.notes } satisfies ImportReportArg);
        void sess;
        return;
      }
      const entries = listZip(f.bytes)
        .filter((e) => !e.name.endsWith('/') && IMAGE_ENTRY.test(e.name))
        .map((e) => ({ path: e.name, size: e.size, label: e.name.split('.').pop()!.toUpperCase() }));
      if (!entries.length) throw new Error(`${f.name} contains no images, projects or packs this app can use.`);
      app.openDialog('import-report', { kind: 'archive', name: f.name, bytes: f.bytes, entries } satisfies ImportReportArg);
      return;
    }
    case 'layered': {
      if (opts.asLayer && active) {
        const img = await decodeImage(f.bytes, f.name);
        addImageLayer(active, img.buffer, f.name.replace(/\.[^.]+$/, ''));
        return;
      }
      app.setProgress({ task: 'import', stage: `Reading ${f.name}`, progress: -1 });
      try {
        await new Promise((r) => setTimeout(r, 30));
        const hdr = { w: 0, h: 0 };
        const r = importPsd(f.bytes, { fileName: f.name, kind: 'camo' });
        hdr.w = r.doc.width;
        hdr.h = r.doc.height;
        r.doc.kind = guessKind(hdr.w, hdr.h);
        const notes = r.report.issues.filter((i) => i.status !== 'supported').map((i) => `${i.layer}: ${i.feature} — ${i.detail}`);
        // keep the source path so "Save" never overwrites the PSD; saving writes a .iw4camo
        const sess = openSession(r.doc, r.buffers, { notes });
        sess.dirty = true;
        app.openDialog('import-report', { kind: 'psd', report: r.report, docName: r.doc.name, sessionId: sess.id } satisfies ImportReportArg);
      } finally {
        app.setProgress(null);
      }
      return;
    }
    case 'image': {
      const img = await decodeImage(f.bytes, f.name);
      if ((opts.asLayer ?? true) && active) {
        addImageLayer(active, img.buffer, f.name.replace(/\.[^.]+$/, ''));
        app.toast('ok', `Placed ${f.name}`, `${img.label}${img.info ? ` · ${img.info}` : ''} · ${img.buffer.width}×${img.buffer.height}`);
        return;
      }
      const W = img.buffer.width, H = img.buffer.height;
      const doc = createDocument(guessKind(W, H), W, H, f.name.replace(/\.[^.]+$/, ''));
      const buffers = new Map<string, PixelBuffer>();
      const id = newId('b');
      buffers.set(id, img.buffer);
      doc.stacks.color = [{ ...baseLayer(f.name), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H } }];
      openSession(doc, buffers, { notes: img.info ? [`${img.label}: ${img.info}`] : [] });
      return;
    }
    case 'model': {
      const model = await parseModelFile(f.bytes, f.name);
      useModel.getState().set({ customModel: model });
      const tris = model.primitives.reduce((n, p) => n + p.indices.length / 3, 0);
      app.toast('ok', `Preview model: ${f.name}`, `${model.primitives.length} meshes, ${tris.toLocaleString()} triangles. Use “Use weapon model” in the 3D menu to switch back.`);
      return;
    }
    default:
      throw new Error(`${f.name}: ${s.label} is not supported`);
  }
}

export async function importFiles(files: IncomingFile[], opts: { asLayer?: boolean } = {}): Promise<void> {
  const app = useApp.getState();
  for (const f of files) {
    try {
      await importFile(f, opts);
    } catch (err) {
      app.toast('err', `Could not import ${f.name}`, errorMessage(err));
    }
  }
}

/** Extract one entry of an archive the user picked (validated path, size limits). */
export function archiveEntry(bytes: Uint8Array, path: string): Uint8Array {
  const { files, rejected } = safeUnzip(bytes, (p) => p === path || p.toLowerCase() === path.toLowerCase(), { maxEntries: 50000, maxTotalBytes: 1024 * 1024 * 1024, maxEntryBytes: 512 * 1024 * 1024 });
  const data = files.get(path) ?? [...files.values()][0];
  if (!data) throw new Error(rejected[0]?.reason ?? `${path} not found in archive`);
  return data;
}
