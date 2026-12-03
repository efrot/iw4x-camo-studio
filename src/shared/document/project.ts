/**
 * .iw4camo project files and .iw4camopack packs.
 *
 * Both are ZIP containers holding only JSON and PNG data; nothing in them is ever executed.
 * Everything read from a file is validated and normalised (sanitizeDocument) before use, and
 * unknown/invalid content is dropped with a warning instead of trusted.
 *
 * .iw4camo layout
 *   project.json        manifest: format, version, app, document structure, buffer table
 *   buffers/<id>.png    one PNG per pixel buffer (layer pixels, masks, decal sources)
 *   composite.png       flattened colour channel (for previews and other tools)
 *   thumbnail.png       small preview
 *
 * .iw4camopack layout
 *   pack.json           manifest: name, author, description, items[], images[]
 *   camos/<file>.iw4camo   projects
 *   previews/<file>.png    optional item previews
 *   images/<name>.iwi      optional ready-to-install game images
 */
import type { Adjustment, BlendMode, ChannelId, DocumentData, DocumentKind, FillSpec, Layer, LayerEffects, LayerMask, Rect } from './model';
import { BLEND_MODES, pixelIdsOf } from './model';
import type { PixelBuffer, PixelSource } from './composite';
import { buildZip, readJsonEntry, safeUnzip, sanitizeEntryPath, zipJson } from '../formats/zip';
import { decodePng, encodePng } from '../formats/png';
import { isIwi, readIwiHeader } from '../formats/iwi';

export const PROJECT_FORMAT = 'iw4camo';
export const PROJECT_VERSION = 1;
export const PACK_FORMAT = 'iw4camopack';
export const PACK_VERSION = 1;

export const MAX_DOC_SIZE = 8192;
const MAX_BUFFERS = 4000;
const MAX_DEPTH = 32;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export interface ProjectManifest {
  format: string;
  version: number;
  app: string;
  savedAt: string;
  document: DocumentData;
  buffers: Record<string, { file: string; width: number; height: number }>;
}

export interface LoadedProject {
  doc: DocumentData;
  buffers: Map<string, PixelBuffer>;
  warnings: string[];
  /** version the file was written with, when it was migrated */
  migratedFrom: number | null;
}

type Migration = (manifest: Record<string, unknown>) => Record<string, unknown>;
/** migrations[v] upgrades a version-v manifest to v+1 */
const migrations = new Map<number, Migration>();

/** Registers an upgrade step from `from` to `from + 1`. */
export function registerMigration(from: number, fn: Migration): void {
  migrations.set(from, fn);
}

export function migrateManifest(raw: Record<string, unknown>, target = PROJECT_VERSION): { manifest: Record<string, unknown>; from: number | null } {
  let v = typeof raw.version === 'number' ? raw.version : NaN;
  if (!Number.isInteger(v) || v < 0) throw new Error('Project file has no valid version number');
  if (v > target) throw new Error(`This project was saved by a newer IW4X Camo Studio (format v${v}); this version reads up to v${target}. Please update the app.`);
  const from = v < target ? v : null;
  let m = raw;
  while (v < target) {
    const step = migrations.get(v);
    if (!step) throw new Error(`No migration available from project format v${v}`);
    m = step(m);
    v++;
    m.version = v;
  }
  return { manifest: m, from };
}

// ---------------------------------------------------------------- sanitising

const BLENDS = new Set<string>([...BLEND_MODES.map((b) => b.id), 'pass-through']);
const num = (v: unknown, def: number, min = -1e9, max = 1e9): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def);
const str = (v: unknown, def = '', max = 512): string => (typeof v === 'string' ? v.slice(0, max) : def);
const bool = (v: unknown, def = false): boolean => (typeof v === 'boolean' ? v : def);
const color = (v: unknown, def = '#000000'): string => (typeof v === 'string' && /^(#[0-9a-fA-F]{3,8}|rgba?\([0-9.,\s%]+\))$/.test(v.trim()) ? v.trim() : def);

function rect(v: unknown): Rect | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const out = { x: Math.round(num(r.x, 0, -MAX_DOC_SIZE * 4, MAX_DOC_SIZE * 4)), y: Math.round(num(r.y, 0, -MAX_DOC_SIZE * 4, MAX_DOC_SIZE * 4)), w: Math.round(num(r.w, 0, 0, MAX_DOC_SIZE * 2)), h: Math.round(num(r.h, 0, 0, MAX_DOC_SIZE * 2)) };
  return out;
}

function sanitizeMask(v: unknown, ids: Set<string>): LayerMask | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const m = v as Record<string, unknown>;
  const pixels = str(m.pixels);
  const b = rect(m.bounds);
  if (!ids.has(pixels) || !b) return undefined;
  return { pixels, bounds: b, defaultValue: num(m.defaultValue, 255, 0, 255) >= 128 ? 255 : 0, enabled: bool(m.enabled, true), linked: bool(m.linked, true) };
}

function sanitizeEffects(v: unknown): LayerEffects | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const e = v as Record<string, Record<string, unknown> | undefined>;
  const out: LayerEffects = {};
  if (e.stroke) {
    const s = e.stroke;
    const pos = s.position === 'inside' || s.position === 'center' ? s.position : 'outside';
    out.stroke = { enabled: bool(s.enabled), size: num(s.size, 2, 0, 250), color: color(s.color), opacity: num(s.opacity, 1, 0, 1), position: pos };
  }
  if (e.dropShadow) {
    const s = e.dropShadow;
    out.dropShadow = { enabled: bool(s.enabled), color: color(s.color), opacity: num(s.opacity, 0.75, 0, 1), distance: num(s.distance, 4, 0, 500), angle: num(s.angle, 120, -360, 360), size: num(s.size, 4, 0, 250) };
  }
  if (e.outerGlow) {
    const s = e.outerGlow;
    out.outerGlow = { enabled: bool(s.enabled), color: color(s.color, '#ffffff'), opacity: num(s.opacity, 0.75, 0, 1), size: num(s.size, 8, 0, 250) };
  }
  if (e.colorOverlay) {
    const s = e.colorOverlay;
    const blend = BLENDS.has(str(s.blend)) ? (s.blend as BlendMode) : 'normal';
    out.colorOverlay = { enabled: bool(s.enabled), color: color(s.color), opacity: num(s.opacity, 1, 0, 1), blend };
  }
  return out;
}

function sanitizeAdjustment(v: unknown): Adjustment | null {
  if (!v || typeof v !== 'object') return null;
  const a = v as Record<string, unknown>;
  const trip = (x: unknown): [number, number, number] => (Array.isArray(x) ? [num(x[0], 0, -100, 100), num(x[1], 0, -100, 100), num(x[2], 0, -100, 100)] : [0, 0, 0]);
  const stops = (x: unknown) => (Array.isArray(x) ? x.slice(0, 32).map((s) => ({ pos: num((s as Record<string, unknown>)?.pos, 0, 0, 1), color: color((s as Record<string, unknown>)?.color) })) : []);
  switch (a.kind) {
    case 'hueSaturation': return { kind: 'hueSaturation', hue: num(a.hue, 0, -180, 360), saturation: num(a.saturation, 0, -100, 100), lightness: num(a.lightness, 0, -100, 100), colorize: bool(a.colorize) };
    case 'brightnessContrast': return { kind: 'brightnessContrast', brightness: num(a.brightness, 0, -150, 150), contrast: num(a.contrast, 0, -100, 100) };
    case 'levels': return { kind: 'levels', inBlack: num(a.inBlack, 0, 0, 255), inWhite: num(a.inWhite, 255, 0, 255), gamma: num(a.gamma, 1, 0.01, 10), outBlack: num(a.outBlack, 0, 0, 255), outWhite: num(a.outWhite, 255, 0, 255) };
    case 'curves': {
      const pts = Array.isArray(a.points) ? a.points.slice(0, 64).map((p) => [num((p as number[])?.[0], 0, 0, 255), num((p as number[])?.[1], 0, 0, 255)] as [number, number]) : [];
      return { kind: 'curves', points: pts.length >= 2 ? pts : [[0, 0], [255, 255]] };
    }
    case 'colorBalance': return { kind: 'colorBalance', shadows: trip(a.shadows), midtones: trip(a.midtones), highlights: trip(a.highlights) };
    case 'gradientMap': { const s = stops(a.stops); return { kind: 'gradientMap', stops: s.length >= 2 ? s : [{ pos: 0, color: '#000000' }, { pos: 1, color: '#ffffff' }] }; }
    case 'invert': return { kind: 'invert' };
    case 'blackWhite': return { kind: 'blackWhite' };
    case 'threshold': return { kind: 'threshold', level: num(a.level, 128, 0, 255) };
    case 'posterize': return { kind: 'posterize', levels: Math.round(num(a.levels, 4, 2, 255)) };
    case 'selectiveColor': return { kind: 'selectiveColor', from: color(a.from), to: color(a.to), tolerance: num(a.tolerance, 25, 0, 100), softness: num(a.softness, 20, 0, 100) };
    case 'vibrance': return { kind: 'vibrance', amount: num(a.amount, 0, -100, 100) };
    default: return null;
  }
}

function sanitizeFill(v: unknown): FillSpec | null {
  if (!v || typeof v !== 'object') return null;
  const f = v as Record<string, unknown>;
  if (f.kind === 'solid') return { kind: 'solid', color: color(f.color) };
  if (f.kind === 'gradient') {
    const stops = Array.isArray(f.stops) ? f.stops.slice(0, 32).map((s) => ({ pos: num((s as Record<string, unknown>)?.pos, 0, 0, 1), color: color((s as Record<string, unknown>)?.color) })) : [];
    if (stops.length < 2) return null;
    return { kind: 'gradient', stops, angle: num(f.angle, 90, -360, 360), radial: bool(f.radial) };
  }
  return null;
}

function plainParams(v: unknown): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 64)) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) continue;
    if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
    else if (typeof val === 'string') out[k] = val.slice(0, 200);
    else if (typeof val === 'boolean') out[k] = val;
  }
  return out;
}

function sanitizeLayer(v: unknown, ids: Set<string>, warnings: string[], depth: number, seen: Set<string>): Layer | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  let id = str(r.id);
  if (!ID_RE.test(id) || seen.has(id)) id = `l${seen.size}_${Math.random().toString(36).slice(2, 8)}`;
  seen.add(id);
  const name = str(r.name, 'Layer', 256);
  const base = {
    id, name,
    visible: bool(r.visible, true),
    opacity: num(r.opacity, 1, 0, 1),
    blend: (BLENDS.has(str(r.blend)) ? r.blend : 'normal') as BlendMode,
    locked: bool(r.locked),
    clip: bool(r.clip),
    mask: sanitizeMask(r.mask, ids),
    effects: sanitizeEffects(r.effects),
    role: (['original', 'guide', 'generated', 'decal', 'paint'] as const).find((x) => x === r.role),
    preserved: r.preserved && typeof r.preserved === 'object' ? (JSON.parse(JSON.stringify(r.preserved)) as Record<string, unknown>) : undefined,
  };
  const pixels = str(r.pixels);
  const bounds = rect(r.bounds);
  const needPixels = () => {
    if (!ids.has(pixels) || !bounds) {
      warnings.push(`Layer "${name}" references missing pixel data and was skipped.`);
      return false;
    }
    return true;
  };
  switch (r.type) {
    case 'raster': {
      if (!needPixels()) return null;
      const t = r.transform as Record<string, unknown> | undefined;
      const transform = t && typeof t === 'object' ? { tx: num(t.tx, 0), ty: num(t.ty, 0), sx: num(t.sx, 1, -100, 100), sy: num(t.sy, 1, -100, 100), rotation: num(t.rotation, 0, -3600, 3600) } : undefined;
      return { ...base, type: 'raster', pixels, bounds: bounds!, transform };
    }
    case 'group': {
      if (depth >= MAX_DEPTH) {
        warnings.push(`Group "${name}" is nested too deeply and was skipped.`);
        return null;
      }
      const children = Array.isArray(r.children) ? sanitizeStack(r.children, ids, warnings, depth + 1, seen) : [];
      return { ...base, type: 'group', children, collapsed: bool(r.collapsed) };
    }
    case 'adjustment': {
      const adj = sanitizeAdjustment(r.adjustment);
      if (!adj) {
        warnings.push(`Adjustment layer "${name}" has an unknown adjustment and was skipped.`);
        return null;
      }
      return { ...base, type: 'adjustment', adjustment: adj };
    }
    case 'fill': {
      const fill = sanitizeFill(r.fill);
      if (!fill) return null;
      return { ...base, type: 'fill', fill };
    }
    case 'text': {
      if (!needPixels()) return null;
      const t = (r.text ?? {}) as Record<string, unknown>;
      const align = t.align === 'left' || t.align === 'right' ? t.align : 'center';
      return {
        ...base, type: 'text', pixels, bounds: bounds!,
        text: {
          text: str(t.text, '', 4000), font: str(t.font, 'Arial', 120).replace(/[^A-Za-z0-9 _\-]/g, ''), size: num(t.size, 48, 1, 2000), weight: num(t.weight, 700, 100, 900),
          italic: bool(t.italic), color: color(t.color, '#ffffff'), align, letterSpacing: num(t.letterSpacing, 0, -200, 200), x: num(t.x, 0), y: num(t.y, 0), rotation: num(t.rotation, 0, -360, 360),
          outlineColor: t.outlineColor ? color(t.outlineColor) : undefined, outlineWidth: t.outlineWidth !== undefined ? num(t.outlineWidth, 0, 0, 200) : undefined,
        },
      };
    }
    case 'procedural': {
      if (!needPixels()) return null;
      const p = (r.procedural ?? {}) as Record<string, unknown>;
      const space = p.space === 'uv' || p.space === 'object' ? p.space : 'tile';
      return {
        ...base, type: 'procedural', pixels, bounds: bounds!,
        procedural: { style: str(p.style, 'woodland', 40), seed: Math.round(num(p.seed, 1, 0, 2 ** 31)), params: plainParams(p.params), palette: Array.isArray(p.palette) ? p.palette.slice(0, 16).map((c) => color(c)) : [], space },
      };
    }
    case 'decal': {
      if (!needPixels()) return null;
      const d = (r.decal ?? {}) as Record<string, unknown>;
      const source = str(d.source);
      if (!ids.has(source)) {
        warnings.push(`Decal "${name}" references a missing source image and was skipped.`);
        return null;
      }
      const rep = (d.repeat ?? {}) as Record<string, unknown>;
      const ss = Array.isArray(d.sourceSize) ? d.sourceSize : [0, 0];
      const outline = d.outline as Record<string, unknown> | undefined;
      return {
        ...base, type: 'decal', pixels, bounds: bounds!,
        decal: {
          source, sourceSize: [num(ss[0], 0, 0, MAX_DOC_SIZE), num(ss[1], 0, 0, MAX_DOC_SIZE)],
          x: num(d.x, 0), y: num(d.y, 0), scale: num(d.scale, 1, 0.001, 1000), rotation: num(d.rotation, 0, -3600, 3600),
          mirrorX: bool(d.mirrorX), mirrorY: bool(d.mirrorY),
          repeat: { enabled: bool(rep.enabled), spacingX: num(rep.spacingX, 0, -MAX_DOC_SIZE, MAX_DOC_SIZE), spacingY: num(rep.spacingY, 0, -MAX_DOC_SIZE, MAX_DOC_SIZE) },
          tint: d.tint ? color(d.tint) : undefined, tintAmount: num(d.tintAmount, 0, 0, 1),
          outline: outline && typeof outline === 'object' ? { color: color(outline.color), width: num(outline.width, 0, 0, 200) } : undefined,
        },
      };
    }
    case 'shape': {
      if (!needPixels()) return null;
      const s = (r.shape ?? {}) as Record<string, unknown>;
      const kinds = ['rect', 'ellipse', 'line', 'polygon', 'star'] as const;
      return {
        ...base, type: 'shape', pixels, bounds: bounds!,
        shape: {
          kind: kinds.find((k) => k === s.kind) ?? 'rect', x: num(s.x, 0), y: num(s.y, 0), w: num(s.w, 0, -1e5, 1e5), h: num(s.h, 0, -1e5, 1e5), rotation: num(s.rotation, 0, -3600, 3600),
          fill: s.fill === null ? null : color(s.fill, '#ffffff'), stroke: s.stroke ? color(s.stroke) : null, strokeWidth: num(s.strokeWidth, 0, 0, 500),
          sides: Math.round(num(s.sides, 5, 3, 64)), radius: num(s.radius, 0, 0, 1e4),
        },
      };
    }
    default:
      warnings.push(`Unknown layer type "${String(r.type).slice(0, 40)}" in "${name}" was skipped.`);
      return null;
  }
}

function sanitizeStack(v: unknown[], ids: Set<string>, warnings: string[], depth: number, seen: Set<string>): Layer[] {
  const out: Layer[] = [];
  for (const raw of v.slice(0, 5000)) {
    const l = sanitizeLayer(raw, ids, warnings, depth, seen);
    if (l) out.push(l);
  }
  return out;
}

const CHANNELS: ChannelId[] = ['color', 'mask', 'specular', 'gloss'];

/** Validates an untrusted document structure against the set of available buffer ids. */
export function sanitizeDocument(raw: unknown, bufferIds: Set<string>, warnings: string[]): DocumentData {
  if (!raw || typeof raw !== 'object') throw new Error('Project has no document');
  const d = raw as Record<string, unknown>;
  const width = Math.round(num(d.width, 0, 0, MAX_DOC_SIZE));
  const height = Math.round(num(d.height, 0, 0, MAX_DOC_SIZE));
  if (width < 1 || height < 1) throw new Error('Project document has an invalid size');
  const stacksRaw = (d.stacks ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const stacks: DocumentData['stacks'] = {};
  for (const ch of CHANNELS) if (Array.isArray(stacksRaw[ch])) stacks[ch] = sanitizeStack(stacksRaw[ch] as unknown[], bufferIds, warnings, 0, seen);
  if (!stacks.color) stacks.color = [];
  const t = (d.target ?? {}) as Record<string, unknown>;
  const opt = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_.\- ~]{1,120}$/.test(v) ? v : null);
  const m = (d.meta ?? {}) as Record<string, unknown>;
  const kind: DocumentKind = d.kind === 'skin' ? 'skin' : 'camo';
  return {
    id: ID_RE.test(str(d.id)) ? str(d.id) : `d${Date.now().toString(36)}`,
    name: str(d.name, 'Untitled', 200),
    kind,
    width,
    height,
    stacks,
    target: { weaponId: opt(t.weaponId), weaponName: typeof t.weaponName === 'string' ? t.weaponName.slice(0, 120) : null, camoSlot: opt(t.camoSlot), image: opt(t.image), specularImage: opt(t.specularImage) },
    guides: Array.isArray(d.guides) ? d.guides.slice(0, 200).map((g) => ({ axis: (g as Record<string, unknown>)?.axis === 'y' ? 'y' : 'x', pos: num((g as Record<string, unknown>)?.pos, 0, 0, MAX_DOC_SIZE) })) : [],
    meta: {
      author: str(m.author, '', 120), description: str(m.description, '', 4000), createdAt: str(m.createdAt, new Date().toISOString(), 40), modifiedAt: str(m.modifiedAt, new Date().toISOString(), 40),
      tags: Array.isArray(m.tags) ? m.tags.slice(0, 32).map((x) => str(x, '', 40)).filter(Boolean) : [],
    },
  };
}

// ---------------------------------------------------------------- save / load

export function documentBufferIds(doc: DocumentData): Set<string> {
  const ids = new Set<string>();
  for (const s of Object.values(doc.stacks)) if (s) pixelIdsOf(s).forEach((i) => ids.add(i));
  return ids;
}

export interface SaveProjectOptions {
  app: string;
  composite?: PixelBuffer | null;
  thumbnail?: PixelBuffer | null;
}

export function saveProject(doc: DocumentData, src: PixelSource, opts: SaveProjectOptions): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const table: ProjectManifest['buffers'] = {};
  for (const id of documentBufferIds(doc)) {
    const buf = src.get(id);
    if (!buf) throw new Error(`Pixel data for '${id}' is missing; cannot save`);
    const file = `buffers/${id}.png`;
    files[file] = encodePng({ width: buf.width, height: buf.height, data: buf.data }, 4);
    table[id] = { file, width: buf.width, height: buf.height };
  }
  const manifest: ProjectManifest = { format: PROJECT_FORMAT, version: PROJECT_VERSION, app: opts.app, savedAt: new Date().toISOString(), document: doc, buffers: table };
  files['project.json'] = zipJson(manifest);
  if (opts.composite) files['composite.png'] = encodePng({ width: opts.composite.width, height: opts.composite.height, data: opts.composite.data }, 4);
  if (opts.thumbnail) files['thumbnail.png'] = encodePng({ width: opts.thumbnail.width, height: opts.thumbnail.height, data: opts.thumbnail.data }, 6);
  return buildZip(files, { storeMatching: /\.png$/i });
}

export function loadProject(bytes: Uint8Array): LoadedProject {
  const { files, rejected } = safeUnzip(bytes, (p) => p === 'project.json' || /^buffers\/[A-Za-z0-9_-]{1,80}\.png$/.test(p), {
    maxEntries: MAX_BUFFERS + 8,
    maxTotalBytes: 1024 * 1024 * 1024,
    maxEntryBytes: 300 * 1024 * 1024,
  });
  const warnings = rejected.map((r) => `Ignored archive entry ${r.name}: ${r.reason}`);
  const raw = readJsonEntry<Record<string, unknown>>(files, 'project.json');
  if (!raw) throw new Error('Not an IW4X Camo Studio project (project.json missing)');
  if (raw.format !== PROJECT_FORMAT) throw new Error(`Unexpected project format '${String(raw.format).slice(0, 40)}'`);
  const { manifest, from } = migrateManifest(raw);
  const table = (manifest.buffers ?? {}) as Record<string, { file?: unknown; width?: unknown; height?: unknown }>;
  const buffers = new Map<string, PixelBuffer>();
  let pixels = 0;
  for (const [id, info] of Object.entries(table)) {
    if (!ID_RE.test(id)) continue;
    const file = `buffers/${id}.png`;
    const data = files.get(file);
    if (!data) {
      warnings.push(`Pixel data ${id} is missing from the project.`);
      continue;
    }
    try {
      const img = decodePng(data);
      if (img.width > MAX_DOC_SIZE * 2 || img.height > MAX_DOC_SIZE * 2) throw new Error('image too large');
      if (info.width !== img.width || info.height !== img.height) warnings.push(`Pixel data ${id} has unexpected dimensions.`);
      pixels += img.width * img.height;
      if (pixels > 400_000_000) throw new Error('Project contains too much pixel data');
      buffers.set(id, { width: img.width, height: img.height, data: img.data });
    } catch (err) {
      warnings.push(`Pixel data ${id} could not be decoded: ${(err as Error).message}`);
    }
  }
  const doc = sanitizeDocument(manifest.document, new Set(buffers.keys()), warnings);
  return { doc, buffers, warnings, migratedFrom: from };
}

export function readProjectPreview(bytes: Uint8Array): { thumbnail: Uint8Array | null; name: string | null; kind: DocumentKind | null } {
  try {
    const { files } = safeUnzip(bytes, (p) => p === 'thumbnail.png' || p === 'project.json');
    const m = readJsonEntry<{ document?: { name?: string; kind?: string } }>(files, 'project.json');
    return { thumbnail: files.get('thumbnail.png') ?? null, name: typeof m?.document?.name === 'string' ? m.document.name : null, kind: m?.document?.kind === 'skin' ? 'skin' : m ? 'camo' : null };
  } catch {
    return { thumbnail: null, name: null, kind: null };
  }
}

// ---------------------------------------------------------------- packs

export interface PackItem {
  file: string;
  name: string;
  kind: DocumentKind;
  weaponName: string | null;
  target: string | null;
  preview: string | null;
}

export interface PackManifest {
  format: string;
  version: number;
  app: string;
  name: string;
  author: string;
  description: string;
  createdAt: string;
  items: PackItem[];
  images: string[];
}

export interface PackInput {
  name: string;
  author: string;
  description: string;
  app: string;
  items: { name: string; kind: DocumentKind; weaponName: string | null; target: string | null; project: Uint8Array; preview?: Uint8Array | null }[];
  images?: { name: string; bytes: Uint8Array }[];
}

const safeFileStem = (s: string) => s.replace(/[^A-Za-z0-9_\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'camo';

export function savePack(input: PackInput): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const items: PackItem[] = [];
  const used = new Set<string>();
  for (const it of input.items) {
    let stem = safeFileStem(it.name);
    for (let i = 2; used.has(stem); i++) stem = `${safeFileStem(it.name)}_${i}`;
    used.add(stem);
    const file = `camos/${stem}.iw4camo`;
    files[file] = it.project;
    let preview: string | null = null;
    if (it.preview) {
      preview = `previews/${stem}.png`;
      files[preview] = it.preview;
    }
    items.push({ file, name: it.name.slice(0, 120), kind: it.kind, weaponName: it.weaponName, target: it.target, preview });
  }
  const images: string[] = [];
  for (const img of input.images ?? []) {
    if (!/^[A-Za-z0-9_\-~.]{1,100}\.iwi$/.test(img.name) || !isIwi(img.bytes)) throw new Error(`Invalid game image '${img.name}' for pack`);
    const p = `images/${img.name}`;
    files[p] = img.bytes;
    images.push(p);
  }
  const manifest: PackManifest = { format: PACK_FORMAT, version: PACK_VERSION, app: input.app, name: input.name, author: input.author, description: input.description, createdAt: new Date().toISOString(), items, images };
  files['pack.json'] = zipJson(manifest);
  return buildZip(files, { storeMatching: /\.(png|iw4camo)$/i });
}

export interface LoadedPack {
  manifest: PackManifest;
  items: { item: PackItem; project: Uint8Array; preview: Uint8Array | null }[];
  images: { name: string; bytes: Uint8Array }[];
  warnings: string[];
}

export function loadPack(bytes: Uint8Array): LoadedPack {
  const { files, rejected } = safeUnzip(bytes, (p) => p === 'pack.json' || /^(camos\/[^/]+\.iw4camo|previews\/[^/]+\.png|images\/[^/]+\.iwi)$/i.test(p), {
    maxEntries: 5000,
    maxTotalBytes: 2 * 1024 * 1024 * 1024,
    maxEntryBytes: 1024 * 1024 * 1024,
  });
  const warnings = rejected.map((r) => `Ignored pack entry ${r.name}: ${r.reason}`);
  const raw = readJsonEntry<Record<string, unknown>>(files, 'pack.json');
  if (!raw || raw.format !== PACK_FORMAT) throw new Error('Not an IW4X Camo Studio pack (pack.json missing)');
  const version = typeof raw.version === 'number' ? raw.version : NaN;
  if (!Number.isInteger(version)) throw new Error('Pack has no valid version');
  if (version > PACK_VERSION) throw new Error(`This pack was made by a newer IW4X Camo Studio (pack format v${version}). Please update the app.`);
  const items: LoadedPack['items'] = [];
  for (const it of Array.isArray(raw.items) ? raw.items.slice(0, 1000) : []) {
    const r = it as Record<string, unknown>;
    const file = sanitizeEntryPath(str(r.file));
    const project = file ? files.get(file) : undefined;
    if (!file || !project) {
      warnings.push(`Pack item "${str(r.name)}" is missing its project file.`);
      continue;
    }
    const previewPath = r.preview ? sanitizeEntryPath(str(r.preview)) : null;
    items.push({
      item: { file, name: str(r.name, 'Camo', 120), kind: r.kind === 'skin' ? 'skin' : 'camo', weaponName: typeof r.weaponName === 'string' ? r.weaponName.slice(0, 120) : null, target: typeof r.target === 'string' ? r.target.slice(0, 120) : null, preview: previewPath },
      project,
      preview: previewPath ? files.get(previewPath) ?? null : null,
    });
  }
  const images: LoadedPack['images'] = [];
  for (const [p, data] of files) {
    if (!/^images\//i.test(p)) continue;
    const name = p.slice(7);
    try {
      readIwiHeader(data);
      images.push({ name, bytes: data });
    } catch (err) {
      warnings.push(`Pack image ${name} is not a valid IWI (${(err as Error).message}).`);
    }
  }
  const manifest: PackManifest = {
    format: PACK_FORMAT, version, app: str(raw.app, '', 80), name: str(raw.name, 'Camo pack', 120), author: str(raw.author, '', 120), description: str(raw.description, '', 4000),
    createdAt: str(raw.createdAt, '', 40), items: items.map((i) => i.item), images: images.map((i) => `images/${i.name}`),
  };
  return { manifest, items, images, warnings };
}
