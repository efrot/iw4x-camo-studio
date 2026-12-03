/**
 * Safe ZIP / IWD / ORA handling built on fflate.
 *
 * Guards: path traversal ("..", absolute paths, drive letters, NUL), duplicate
 * entries, entry-count limits and total-uncompressed-size limits (zip bombs).
 * IWD files are plain ZIP archives; the game reads them with its own unzip code,
 * which supports STORE and DEFLATE.
 */
import { unzipSync, zipSync, Unzipped, Zippable, strFromU8, strToU8 } from 'fflate';

export interface ZipLimits {
  maxEntries: number;
  maxTotalBytes: number;
  maxEntryBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 20000,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxEntryBytes: 512 * 1024 * 1024,
};

/** Normalises an archive entry path; returns null for unsafe paths. */
export function sanitizeEntryPath(name: string): string | null {
  if (!name || name.includes('\0')) return null;
  const p = name.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return null;
    if (/[<>:"|?*\x00-\x1f]/.test(seg)) return null;
    parts.push(seg);
  }
  if (!parts.length) return null;
  return parts.join('/');
}

export interface ZipEntryInfo {
  name: string;
  size: number;
  compressedSize: number;
}

/** Reads the central directory without decompressing (for listings and limit checks). */
export function listZip(bytes: Uint8Array): ZipEntryInfo[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // find end of central directory
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive (no end-of-central-directory record)');
  const count = dv.getUint16(eocd + 10, true);
  let cd = dv.getUint32(eocd + 16, true);
  const entries: ZipEntryInfo[] = [];
  for (let i = 0; i < count; i++) {
    if (cd + 46 > bytes.length || dv.getUint32(cd, true) !== 0x02014b50) throw new Error('Corrupted ZIP central directory');
    const comp = dv.getUint32(cd + 20, true);
    const size = dv.getUint32(cd + 24, true);
    const nameLen = dv.getUint16(cd + 28, true);
    const extraLen = dv.getUint16(cd + 30, true);
    const commentLen = dv.getUint16(cd + 32, true);
    const name = strFromU8(bytes.subarray(cd + 46, cd + 46 + nameLen));
    entries.push({ name, size, compressedSize: comp });
    cd += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export interface SafeUnzipResult {
  files: Map<string, Uint8Array>;
  rejected: { name: string; reason: string }[];
}

/**
 * Extracts entries that pass `filter` (on the sanitised path). Unsafe entries are
 * reported in `rejected` and never extracted.
 */
export function safeUnzip(
  bytes: Uint8Array,
  filter: (path: string, size: number) => boolean = () => true,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): SafeUnzipResult {
  const listing = listZip(bytes);
  if (listing.length > limits.maxEntries) throw new Error(`Archive has too many entries (${listing.length})`);
  const rejected: { name: string; reason: string }[] = [];
  const wanted = new Set<string>();
  let total = 0;
  const seen = new Set<string>();
  for (const e of listing) {
    if (e.name.endsWith('/')) continue;
    const safe = sanitizeEntryPath(e.name);
    if (!safe) { rejected.push({ name: e.name, reason: 'unsafe path (path traversal or invalid characters)' }); continue; }
    const key = safe.toLowerCase();
    if (seen.has(key)) { rejected.push({ name: e.name, reason: 'duplicate entry' }); continue; }
    seen.add(key);
    if (!filter(safe, e.size)) continue;
    if (e.size > limits.maxEntryBytes) { rejected.push({ name: e.name, reason: 'entry too large' }); continue; }
    total += e.size;
    if (total > limits.maxTotalBytes) throw new Error('Archive expands beyond the allowed size (possible zip bomb)');
    wanted.add(e.name);
  }
  let raw: Unzipped;
  try {
    raw = unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
  } catch (err) {
    throw new Error(`Corrupted archive: ${(err as Error).message}`);
  }
  const files = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(raw)) {
    const safe = sanitizeEntryPath(name);
    if (!safe) continue;
    if (data.length > limits.maxEntryBytes) { rejected.push({ name, reason: 'entry too large' }); continue; }
    files.set(safe, data);
  }
  return { files, rejected };
}

/** Builds a ZIP/IWD. Entries are stored with DEFLATE unless `store` is set. */
export function buildZip(entries: Record<string, Uint8Array>, opts: { store?: boolean; level?: number; storeMatching?: RegExp } = {}): Uint8Array {
  const z: Zippable = {};
  for (const [name, data] of Object.entries(entries)) {
    const safe = sanitizeEntryPath(name);
    if (!safe) throw new Error(`Refusing to write unsafe archive path '${name}'`);
    z[safe] = [data, { level: opts.store || opts.storeMatching?.test(safe) ? 0 : ((opts.level ?? 6) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9) }];
  }
  // fixed mtime keeps archives reproducible
  return zipSync(z, { mtime: new Date('2024-01-01T00:00:00Z') });
}

export function zipJson(value: unknown): Uint8Array {
  return strToU8(JSON.stringify(value, null, 2));
}

export function readJsonEntry<T>(files: Map<string, Uint8Array>, name: string): T | null {
  const data = files.get(name);
  if (!data) return null;
  try {
    return JSON.parse(strFromU8(data)) as T;
  } catch {
    throw new Error(`Invalid JSON in archive entry '${name}'`);
  }
}

export { strFromU8, strToU8 };
