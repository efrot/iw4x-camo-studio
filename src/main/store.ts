/**
 * Local persistence: settings, recent projects, autosave/crash recovery and project version history.
 * Everything lives in the app's userData folder; no network, no database.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { AppSettings, AutosaveEntry, DEFAULT_SETTINGS } from '@shared/types';

async function atomicWrite(path: string, data: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export class Store {
  constructor(public readonly root: string) {}

  get settingsPath(): string { return join(this.root, 'settings.json'); }
  /** not 'cache': on Windows that is the same folder as Chromium's own HTTP 'Cache' */
  get cacheDir(): string { return join(this.root, 'asset-cache'); }
  get autosaveDir(): string { return join(this.root, 'autosave'); }
  get historyDir(): string { return join(this.root, 'history'); }
  get libraryDir(): string { return join(this.root, 'library'); }

  async loadSettings(): Promise<AppSettings> {
    try {
      const raw = JSON.parse(await readFile(this.settingsPath, 'utf8')) as Partial<AppSettings>;
      return { ...DEFAULT_SETTINGS, ...raw };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  async saveSettings(s: AppSettings): Promise<void> {
    await atomicWrite(this.settingsPath, JSON.stringify(s, null, 2));
  }

  /** Autosave keeps one file per open document; written atomically so a crash never leaves a half file. */
  async writeAutosave(id: string, name: string, bytes: Uint8Array): Promise<void> {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('Invalid autosave id');
    await atomicWrite(join(this.autosaveDir, `${id}.iw4camo`), bytes);
    await atomicWrite(join(this.autosaveDir, `${id}.json`), JSON.stringify({ id, name, savedAt: new Date().toISOString() }));
  }

  async listAutosaves(): Promise<AutosaveEntry[]> {
    if (!existsSync(this.autosaveDir)) return [];
    const out: AutosaveEntry[] = [];
    for (const f of await readdir(this.autosaveDir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const meta = JSON.parse(await readFile(join(this.autosaveDir, f), 'utf8')) as { id: string; name: string; savedAt: string };
        const p = join(this.autosaveDir, `${meta.id}.iw4camo`);
        if (!existsSync(p)) continue;
        out.push({ ...meta, path: p, size: (await stat(p)).size });
      } catch { /* ignore broken meta */ }
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async readAutosave(id: string): Promise<Uint8Array> {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('Invalid autosave id');
    return new Uint8Array(await readFile(join(this.autosaveDir, `${id}.iw4camo`)));
  }

  async clearAutosave(id: string): Promise<void> {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) return;
    await rm(join(this.autosaveDir, `${id}.iw4camo`), { force: true });
    await rm(join(this.autosaveDir, `${id}.json`), { force: true });
  }

  /** Keeps the last N saved versions of each project file (version history). */
  async pushHistory(projectPath: string, bytes: Uint8Array, keep = 20): Promise<void> {
    const key = createHash('sha1').update(projectPath.toLowerCase()).digest('hex').slice(0, 16);
    const dir = join(this.historyDir, key);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'source.txt'), projectPath);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await writeFile(join(dir, `${stamp}.iw4camo`), bytes);
    const files = (await readdir(dir)).filter((f) => f.endsWith('.iw4camo')).sort();
    for (const old of files.slice(0, Math.max(0, files.length - keep))) await rm(join(dir, old), { force: true });
  }

  async listHistory(projectPath: string): Promise<{ id: string; savedAt: string; size: number }[]> {
    const key = createHash('sha1').update(projectPath.toLowerCase()).digest('hex').slice(0, 16);
    const dir = join(this.historyDir, key);
    if (!existsSync(dir)) return [];
    const out = [];
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.iw4camo')).sort().reverse()) {
      const s = await stat(join(dir, f));
      out.push({ id: `${key}/${f}`, savedAt: s.mtime.toISOString(), size: s.size });
    }
    return out;
  }

  async readHistory(id: string): Promise<Uint8Array> {
    if (!/^[a-f0-9]{16}\/[0-9TZ-]+\.iw4camo$/.test(id)) throw new Error('Invalid history id');
    return new Uint8Array(await readFile(join(this.historyDir, ...id.split('/'))));
  }

  async addRecent(settings: AppSettings, path: string): Promise<AppSettings> {
    const recent = [path, ...settings.recentProjects.filter((p) => p.toLowerCase() !== path.toLowerCase())].slice(0, 15);
    const next = { ...settings, recentProjects: recent };
    await this.saveSettings(next);
    return next;
  }

  /** User library (decals, palettes, templates) stored as files under userData/library. */
  async libraryList(kind: 'decals' | 'templates' | 'fonts' | 'profiles'): Promise<{ name: string; path: string; size: number }[]> {
    const dir = join(this.libraryDir, kind);
    if (!existsSync(dir)) return [];
    const out = [];
    for (const f of await readdir(dir)) {
      const p = join(dir, f);
      const s = await stat(p);
      if (s.isFile()) out.push({ name: f, path: p, size: s.size });
    }
    return out;
  }

  async libraryAdd(kind: 'decals' | 'templates' | 'fonts' | 'profiles', name: string, bytes: Uint8Array): Promise<string> {
    const safe = basename(name).replace(/[^a-zA-Z0-9 _.()-]/g, '_').slice(0, 120) || 'item';
    const p = join(this.libraryDir, kind, safe);
    await atomicWrite(p, bytes);
    return p;
  }

  async libraryRead(kind: 'decals' | 'templates' | 'fonts' | 'profiles', name: string): Promise<Uint8Array> {
    const safe = basename(name);
    return new Uint8Array(await readFile(join(this.libraryDir, kind, safe)));
  }

  async libraryRemove(kind: 'decals' | 'templates' | 'fonts' | 'profiles', name: string): Promise<void> {
    await rm(join(this.libraryDir, kind, basename(name)), { force: true });
  }
}
