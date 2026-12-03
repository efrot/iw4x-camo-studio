/**
 * Random-access reading of IWD (zip) archives and a model of the IW4 search path
 * for images. Only the central directory is read up front; entries are inflated on demand.
 */
import { open, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'fflate';
import { sanitizeEntryPath } from '@shared/formats/zip';

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

export class ZipFile {
  private constructor(public readonly path: string, public readonly entries: Map<string, ZipEntry>) {}

  static async open(path: string): Promise<ZipFile> {
    const fh = await open(path, 'r');
    try {
      const { size } = await fh.stat();
      const tailLen = Math.min(size, 65557 + 22);
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, size - tailLen);
      let eocd = -1;
      for (let i = tailLen - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
      }
      if (eocd < 0) throw new Error(`${path} is not a valid IWD/ZIP archive`);
      const count = tail.readUInt16LE(eocd + 10);
      const cdSize = tail.readUInt32LE(eocd + 12);
      const cdOffset = tail.readUInt32LE(eocd + 16);
      if (cdOffset + cdSize > size) throw new Error(`${path}: corrupted central directory`);
      const cd = Buffer.alloc(cdSize);
      await fh.read(cd, 0, cdSize, cdOffset);
      const entries = new Map<string, ZipEntry>();
      let p = 0;
      for (let i = 0; i < count && p + 46 <= cd.length; i++) {
        if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error(`${path}: corrupted central directory entry`);
        const method = cd.readUInt16LE(p + 10);
        const compressedSize = cd.readUInt32LE(p + 20);
        const usize = cd.readUInt32LE(p + 24);
        const nameLen = cd.readUInt16LE(p + 28);
        const extraLen = cd.readUInt16LE(p + 30);
        const commentLen = cd.readUInt16LE(p + 32);
        const localHeaderOffset = cd.readUInt32LE(p + 42);
        const name = cd.toString('latin1', p + 46, p + 46 + nameLen);
        const safe = sanitizeEntryPath(name);
        if (safe && !name.endsWith('/')) {
          entries.set(safe.toLowerCase(), { name: safe, method, compressedSize, size: usize, localHeaderOffset });
        }
        p += 46 + nameLen + extraLen + commentLen;
      }
      return new ZipFile(path, entries);
    } finally {
      await fh.close();
    }
  }

  has(name: string): boolean {
    return this.entries.has(name.toLowerCase());
  }

  async read(name: string, maxBytes = 256 * 1024 * 1024): Promise<Uint8Array> {
    const e = this.entries.get(name.toLowerCase());
    if (!e) throw new Error(`${name} not found in ${this.path}`);
    if (e.size > maxBytes) throw new Error(`${name} is too large (${e.size} bytes)`);
    const fh = await open(this.path, 'r');
    try {
      const lh = Buffer.alloc(30);
      await fh.read(lh, 0, 30, e.localHeaderOffset);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`${this.path}: bad local header for ${name}`);
      const dataStart = e.localHeaderOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      const comp = Buffer.alloc(e.compressedSize);
      await fh.read(comp, 0, e.compressedSize, dataStart);
      if (e.method === 0) return new Uint8Array(comp);
      if (e.method === 8) {
        const out = inflateSync(new Uint8Array(comp.buffer, comp.byteOffset, comp.byteLength), { out: new Uint8Array(e.size) });
        return out;
      }
      throw new Error(`${name}: unsupported compression method ${e.method}`);
    } finally {
      await fh.close();
    }
  }
}

export type SearchLayer = 'main' | 'iw4x' | 'userraw' | 'mod';

export interface SearchSource {
  layer: SearchLayer;
  /** archive path or loose folder */
  path: string;
  kind: 'iwd' | 'folder';
  label: string;
}

/** IW4 sorts IWDs alphabetically; files in later archives override earlier ones. */
function sortIwds(names: string[]): string[] {
  return [...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

async function listIwds(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith('.iwd'));
  return sortIwds(names).map((n) => join(dir, n));
}

/**
 * Builds the image search order, lowest priority first.
 * main/*.iwd → main/iw4x/x86/*.iwd (IW4x content) → userraw (loose, x86 IW4x) → mods/<mod>/*.iwd
 */
export async function buildSearchSources(gameDir: string, opts: { includeUserraw: boolean; mod?: string | null }): Promise<SearchSource[]> {
  const out: SearchSource[] = [];
  for (const p of await listIwds(join(gameDir, 'main'))) out.push({ layer: 'main', path: p, kind: 'iwd', label: relative(gameDir, p).replace(/\\/g, '/') });
  for (const sub of ['iw4x/x86', 'iw4x']) {
    for (const p of await listIwds(join(gameDir, 'main', sub))) out.push({ layer: 'iw4x', path: p, kind: 'iwd', label: relative(gameDir, p).replace(/\\/g, '/') });
  }
  if (opts.includeUserraw) {
    for (const p of await listIwds(join(gameDir, 'userraw'))) out.push({ layer: 'userraw', path: p, kind: 'iwd', label: relative(gameDir, p).replace(/\\/g, '/') });
    const ur = join(gameDir, 'userraw');
    if (existsSync(ur)) out.push({ layer: 'userraw', path: ur, kind: 'folder', label: 'userraw' });
  }
  if (opts.mod) {
    const md = join(gameDir, 'mods', opts.mod);
    for (const p of await listIwds(md)) out.push({ layer: 'mod', path: p, kind: 'iwd', label: relative(gameDir, p).replace(/\\/g, '/') });
  }
  return out;
}

export class GameFileSystem {
  private zips = new Map<string, ZipFile>();
  constructor(public readonly gameDir: string, public readonly sources: SearchSource[]) {}

  static async create(gameDir: string, opts: { includeUserraw: boolean; mod?: string | null }): Promise<GameFileSystem> {
    const fs = new GameFileSystem(gameDir, await buildSearchSources(gameDir, opts));
    for (const s of fs.sources) {
      if (s.kind !== 'iwd') continue;
      try {
        fs.zips.set(s.path, await ZipFile.open(s.path));
      } catch {
        // a corrupted third-party IWD must not break asset lookup; it is reported by validation
      }
    }
    return fs;
  }

  /** All locations (highest priority first) that provide `gamePath`. */
  async locate(gamePath: string): Promise<SearchSource[]> {
    const found: SearchSource[] = [];
    const key = gamePath.toLowerCase();
    for (let i = this.sources.length - 1; i >= 0; i--) {
      const s = this.sources[i];
      if (s.kind === 'iwd') {
        if (this.zips.get(s.path)?.has(key)) found.push(s);
      } else if (existsSync(join(s.path, gamePath))) found.push(s);
    }
    return found;
  }

  async read(gamePath: string): Promise<{ bytes: Uint8Array; source: SearchSource } | null> {
    const safe = sanitizeEntryPath(gamePath);
    if (!safe) throw new Error(`Invalid game path ${gamePath}`);
    for (let i = this.sources.length - 1; i >= 0; i--) {
      const s = this.sources[i];
      if (s.kind === 'iwd') {
        const z = this.zips.get(s.path);
        if (z?.has(safe)) return { bytes: await z.read(safe), source: s };
      } else {
        const p = join(s.path, safe);
        if (existsSync(p)) {
          const st = await stat(p);
          if (st.size > 256 * 1024 * 1024) throw new Error(`${p} is too large`);
          const fh = await open(p, 'r');
          try {
            const buf = Buffer.alloc(st.size);
            await fh.read(buf, 0, st.size, 0);
            return { bytes: new Uint8Array(buf), source: s };
          } finally {
            await fh.close();
          }
        }
      }
    }
    return null;
  }

  /** Lists entries under a prefix (e.g. "images/") across all archives. */
  listEntries(prefix: string): Set<string> {
    const out = new Set<string>();
    const p = prefix.toLowerCase();
    for (const z of this.zips.values()) for (const k of z.entries.keys()) if (k.startsWith(p)) out.add(k);
    return out;
  }
}
