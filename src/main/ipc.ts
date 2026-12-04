/**
 * IPC handlers. The renderer never touches the file system directly: every path it can write to
 * was chosen by the user in a dialog (or is an app-owned folder), and every argument is validated here.
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import type { AppSettings, ImageLookup, InstallRequest, InstallTarget, OpenedFile, WeaponIndex } from '@shared/types';
import { parseOatMaterial } from '@shared/game/parsers';
import { sanitizeEntryPath } from '@shared/formats/zip';
import { Store } from './store';
import { detectInstalls, findUnlinker, validateInstall } from './game/detect';
import { buildWeaponIndex, indexIsStale, loadIndex } from './game/indexer';
import { GameFileSystem } from './game/iwdfs';
import { runUnlinker } from './game/oat';
import { Installer } from './install/installer';
import type { Updater } from './updater';
import { readProjectPreview } from '@shared/document/project';

const MAX_OPEN_BYTES = 1024 * 1024 * 1024;
const LIBRARY_KINDS = ['decals', 'templates', 'fonts', 'profiles'] as const;
type LibraryKind = (typeof LIBRARY_KINDS)[number];

/** Write to a temp file next to the target, then rename, so a crash never leaves a half-written file. */
async function atomicWrite(path: string, bytes: Uint8Array): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, bytes);
  try {
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export function registerIpc(store: Store, getWindow: () => BrowserWindow | null, updater: Updater): void {
  let settings: AppSettings | null = null;
  let index: WeaponIndex | null = null;
  let abort: AbortController | null = null;
  const granted = new Set<string>();
  const fsCache = new Map<string, Promise<GameFileSystem>>();
  const zoneImageLists = new Map<string, Promise<Set<string>>>();
  const zoneImageDumps = new Map<string, Promise<void>>();

  const getSettings = async () => (settings ??= await store.loadSettings());
  const grant = (p: string) => granted.add(resolve(p).toLowerCase());
  const isGranted = (p: string) => granted.has(resolve(p).toLowerCase());
  // files the user imported (PSDs, images, ...) are never overwritten by the app
  const sources = new Set<string>();
  const PROJECT_EXT = /.(iw4camo|iw4camopack)$/i;
  const markSource = (p: string) => {
    if (!PROJECT_EXT.test(p)) sources.add(resolve(p).toLowerCase());
  };
  const assertNotSource = (p: string) => {
    if (sources.has(resolve(p).toLowerCase())) throw new Error('IW4X Camo Studio never overwrites a file you imported. Choose a different file name.');
  };
  const gameDir = async () => {
    const s = await getSettings();
    if (!s.gameDir) throw new Error('No game folder is configured. Run the setup wizard first.');
    return s.gameDir;
  };
  const gameFs = async (includeOverrides: boolean, mod?: string) => {
    const dir = await gameDir();
    const key = `${dir}|${includeOverrides}|${mod ?? ''}`;
    if (!fsCache.has(key)) fsCache.set(key, GameFileSystem.create(dir, { includeUserraw: includeOverrides, mod }));
    return fsCache.get(key)!;
  };
  const getIndex = async () => {
    if (index) return index;
    const s = await getSettings();
    if (!s.gameDir) return null;
    index = await loadIndex(store.cacheDir, s.gameDir);
    return index;
  };
  const installer = async () => new Installer(await gameDir(), store.root);
  const send = (channel: string, payload: unknown) => getWindow()?.webContents.send(channel, payload);
  const toOpened = async (p: string): Promise<OpenedFile> => {
    const s = await stat(p);
    if (s.size > MAX_OPEN_BYTES) throw new Error(`${basename(p)} is larger than 1 GB`);
    return { name: basename(p), path: p, bytes: new Uint8Array(await readFile(p)) };
  };

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(), userData: store.root, platform: process.platform,
    electron: process.versions.electron, chrome: process.versions.chrome,
  }));
  ipcMain.handle('app:openDocs', async (_e, page: string) => {
    if (!/^[a-z0-9-]+$/.test(page)) return;
    const p = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'docs', `${page}.md`);
    if (existsSync(p)) await shell.openPath(p);
  });

  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:set', async (_e, patch: Partial<AppSettings>) => {
    const cur = await getSettings();
    const next = { ...cur, ...patch } as AppSettings;
    if (patch.gameDir !== undefined && patch.gameDir !== cur.gameDir) {
      index = null;
      fsCache.clear();
    }
    if (typeof next.uiScale !== 'number' || !Number.isFinite(next.uiScale)) next.uiScale = 1;
    next.uiScale = Math.max(0.8, Math.min(1.5, next.uiScale));
    settings = next;
    await store.saveSettings(next);
    if (patch.uiScale !== undefined) getWindow()?.webContents.setZoomFactor(next.uiScale);
    if (patch.autoUpdate !== undefined && patch.autoUpdate !== cur.autoUpdate) updater.schedule(next.autoUpdate);
    return next;
  });

  // ---------------------------------------------------------------- updates
  ipcMain.handle('update:get', () => updater.state);
  ipcMain.handle('update:check', () => updater.check());
  ipcMain.handle('update:download', () => updater.download());
  ipcMain.handle('update:install', () => updater.install());
  ipcMain.handle('update:openReleases', () => updater.openReleases());

  // ---------------------------------------------------------------- game
  ipcMain.handle('game:detect', async () => {
    const s = await getSettings();
    return detectInstalls(s.gameDir ? [s.gameDir] : []);
  });
  ipcMain.handle('game:validate', async (_e, dir: string) => {
    if (typeof dir !== 'string' || !dir) throw new Error('No folder given');
    return validateInstall(dir, (await getSettings()).unlinkerPath);
  });
  ipcMain.handle('game:chooseDir', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, { title: 'Select your MW2 / IW4X game folder', properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('game:chooseUnlinker', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, {
      title: 'Select OpenAssetTools Unlinker.exe', properties: ['openFile'], filters: [{ name: 'Unlinker', extensions: ['exe'] }],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('game:buildIndex', async (_e, opts: { includeMods: boolean }) => {
    const s = await getSettings();
    if (!s.gameDir) throw new Error('No game folder configured');
    const unlinker = findUnlinker(s.gameDir, s.unlinkerPath);
    if (!unlinker) throw new Error('OpenAssetTools Unlinker.exe was not found. Choose it in the setup wizard.');
    abort?.abort();
    abort = new AbortController();
    try {
      index = await buildWeaponIndex({
        gameDir: s.gameDir, unlinker, cacheDir: store.cacheDir, includeMods: !!opts?.includeMods,
        onProgress: (e) => send('game:progress', e), signal: abort.signal,
      });
      fsCache.clear();
      return index;
    } finally {
      abort = null;
    }
  });
  ipcMain.handle('game:cancel', () => abort?.abort());
  ipcMain.handle('game:getIndex', () => getIndex());
  ipcMain.handle('game:indexStale', async () => {
    const idx = await getIndex();
    return idx ? indexIsStale(idx) : true;
  });
  ipcMain.handle('game:model', async (_e, name: string, mod?: string) => {
    const idx = await getIndex();
    if (!idx) throw new Error('The weapon database has not been built yet');
    if (!/^[\w.-]+$/.test(name)) throw new Error('Invalid model name');
    const zone = (mod && idx.modelZones[`${mod}:${name}`]) || idx.modelZones[name];
    if (!zone) throw new Error(`Model ${name} is not in the cache`);
    const p = join(store.cacheDir, 'zones', zone, 'model_export', `${name}_lod0.glb`);
    if (!existsSync(p)) throw new Error(`Model ${name} was not extracted. Rebuild the weapon database.`);
    return new Uint8Array(await readFile(p));
  });
  ipcMain.handle('game:material', async (_e, name: string, mod?: string) => {
    const idx = await getIndex();
    if (!idx) return null;
    const safe = sanitizeEntryPath(name);
    if (!safe) throw new Error('Invalid material name');
    const zone = (mod && idx.materialZones[`${mod}:${safe}`]) || idx.materialZones[safe];
    if (!zone) return null;
    const p = join(store.cacheDir, 'zones', zone, 'materials', `${safe}.json`);
    return existsSync(p) ? parseOatMaterial(safe, await readFile(p, 'utf8')) : null;
  });

  const zoneImages = (zone: string) => {
    if (!zoneImageLists.has(zone)) {
      zoneImageLists.set(zone, (async () => {
        const idx = await getIndex();
        const z = idx?.zones.find((x) => x.name === zone);
        const s = await getSettings();
        const unl = findUnlinker(s.gameDir, s.unlinkerPath);
        if (!z || !unl) return new Set<string>();
        const deps = zone === 'common_mp' ? [] : idx!.zones.filter((x) => x.name === 'common_mp').map((x) => x.path);
        const res = await runUnlinker(unl, { zone: z.path, outDir: '', list: true, loadZones: deps });
        const set = new Set<string>();
        for (const line of res.stdout.split(/\r?\n/)) {
          const m = /^image, (.+)$/.exec(line.trim());
          if (m) set.add(m[1].trim());
        }
        return set;
      })());
    }
    return zoneImageLists.get(zone)!;
  };

  ipcMain.handle('game:image', async (_e, name: string, opts?: { includeOverrides?: boolean; mod?: string }): Promise<ImageLookup | null> => {
    if (typeof name !== 'string' || !/^[\w~#&.$,-]+$/.test(name)) throw new Error(`Invalid image name ${name}`);
    const fsys = await gameFs(!!opts?.includeOverrides, opts?.mod);
    const r = await fsys.read(`images/${name}.iwi`);
    if (r) return { name, bytes: r.bytes, kind: 'iwi', source: r.source.label };
    // fallback: the image is stored inside a fastfile (not streamed from an IWD) — dump that zone's images once
    const idx = await getIndex();
    if (!idx) return null;
    const zones = idx.zones.filter((z) => z.name === 'iw4x_patch_mp' || z.name.startsWith('mod_') || z.name === 'common_mp');
    for (const z of zones) {
      const list = await zoneImages(z.name);
      if (!list.has(name)) continue;
      const out = join(store.cacheDir, 'zone_images', z.name);
      if (!zoneImageDumps.has(z.name)) {
        zoneImageDumps.set(z.name, (async () => {
          if (existsSync(join(out, '.done'))) return;
          const s = await getSettings();
          const unl = findUnlinker(s.gameDir, s.unlinkerPath);
          if (!unl) return;
          send('game:progress', { task: 'images', stage: `Extracting textures from ${z.name}`, progress: -1 });
          const deps = z.name === 'common_mp' ? [] : idx.zones.filter((x) => x.name === 'common_mp').map((x) => x.path);
          await runUnlinker(unl, { zone: z.path, outDir: out, includeAssets: ['image'], imageFormat: 'DDS', loadZones: deps });
          await mkdir(out, { recursive: true });
          await writeFile(join(out, '.done'), '1');
          send('game:progress', { task: 'images', stage: 'Done', progress: 1 });
        })());
      }
      await zoneImageDumps.get(z.name);
      const p = join(out, 'images', `${name}.dds`);
      if (existsSync(p)) return { name, bytes: new Uint8Array(await readFile(p)), kind: 'dds', source: `fastfile:${z.name}` };
    }
    return null;
  });
  ipcMain.handle('game:imageLocations', async (_e, name: string) => {
    if (!/^[\w~#&.$,-]+$/.test(name)) return [];
    const fsys = await gameFs(true);
    return (await fsys.locate(`images/${name}.iwi`)).map((s) => s.label);
  });
  ipcMain.handle('game:openFolder', async (_e, which: 'game' | 'userraw' | 'cache') => {
    const dir = which === 'cache' ? store.cacheDir : which === 'userraw' ? join(await gameDir(), 'userraw') : await gameDir();
    await mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });

  // ---------------------------------------------------------------- files
  ipcMain.handle('files:open', async (_e, opts: { title?: string; filters?: { name: string; extensions: string[] }[]; multi?: boolean }) => {
    const r = await dialog.showOpenDialog(getWindow()!, {
      title: opts?.title ?? 'Open', filters: opts?.filters, properties: opts?.multi ? ['openFile', 'multiSelections'] : ['openFile'],
    });
    if (r.canceled) return [];
    const out: OpenedFile[] = [];
    for (const p of r.filePaths) {
      grant(p);
      markSource(p);
      out.push(await toOpened(p));
    }
    return out;
  });
  ipcMain.handle('files:openFolder', async (_e, opts: { title?: string; extensions: string[] }) => {
    const r = await dialog.showOpenDialog(getWindow()!, { title: opts?.title ?? 'Import folder', properties: ['openDirectory'] });
    if (r.canceled) return null;
    const dir = r.filePaths[0];
    const exts = new Set((opts?.extensions ?? []).map((e) => e.toLowerCase()));
    const files: OpenedFile[] = [];
    let total = 0;
    for (const f of await readdir(dir)) {
      const p = join(dir, f);
      const s = await stat(p);
      if (!s.isFile() || (exts.size && !exts.has(extname(f).slice(1).toLowerCase()))) continue;
      total += s.size;
      if (total > MAX_OPEN_BYTES) break;
      markSource(p);
      files.push(await toOpened(p));
      if (files.length >= 500) break;
    }
    return { dir, files };
  });
  ipcMain.handle('files:save', async (_e, opts: { title?: string; defaultName: string; filters?: { name: string; extensions: string[] }[]; bytes: Uint8Array }) => {
    const r = await dialog.showSaveDialog(getWindow()!, { title: opts.title ?? 'Save', defaultPath: basename(opts.defaultName), filters: opts.filters });
    if (r.canceled || !r.filePath) return null;
    assertNotSource(r.filePath);
    await atomicWrite(r.filePath, opts.bytes);
    grant(r.filePath);
    return r.filePath;
  });
  ipcMain.handle('files:saveToFolder', async (_e, opts: { title?: string; files: { name: string; bytes: Uint8Array }[] }) => {
    const r = await dialog.showOpenDialog(getWindow()!, { title: opts.title ?? 'Choose export folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    const dir = r.filePaths[0];
    for (const f of opts.files) {
      const safe = sanitizeEntryPath(f.name);
      if (!safe) throw new Error(`Invalid file name ${f.name}`);
      const p = join(dir, ...safe.split('/'));
      assertNotSource(p);
      await mkdir(join(p, '..'), { recursive: true });
      await atomicWrite(p, f.bytes);
    }
    return dir;
  });
  ipcMain.handle('files:writeGranted', async (_e, path: string, bytes: Uint8Array) => {
    if (!isGranted(path)) throw new Error('This path was not chosen in a dialog in this session; use Save As.');
    if (!PROJECT_EXT.test(path)) throw new Error('Only project files can be saved in place; use Export for other formats.');
    assertNotSource(path);
    await atomicWrite(path, bytes);
  });
  ipcMain.handle('files:readGranted', async (_e, path: string) => {
    const s = await getSettings();
    const recent = s.recentProjects.some((p) => resolve(p).toLowerCase() === resolve(path).toLowerCase());
    if (!isGranted(path) && !recent) throw new Error('This file is not in the recent projects list.');
    if (!existsSync(path)) throw new Error('The file no longer exists.');
    grant(path);
    return toOpened(path);
  });
  /** Thumbnail, name and date of a recent project, for the project browser (recent list only). */
  ipcMain.handle('files:projectPreview', async (_e, path: string) => {
    const s = await getSettings();
    if (typeof path !== 'string' || !s.recentProjects.some((p) => resolve(p).toLowerCase() === resolve(path).toLowerCase())) return null;
    try {
      const st = await stat(path);
      if (st.size > MAX_OPEN_BYTES) return null;
      const pv = readProjectPreview(new Uint8Array(await readFile(path)));
      return { ...pv, modifiedAt: st.mtime.toISOString(), size: st.size };
    } catch {
      return null;
    }
  });
  ipcMain.handle('files:reveal', async (_e, path: string) => {
    if (isGranted(path) || path.toLowerCase().startsWith(store.root.toLowerCase())) shell.showItemInFolder(path);
  });
  ipcMain.handle('files:grantDropped', async (_e, path: string) => {
    if (typeof path === 'string' && path && existsSync(path)) {
      grant(path);
      markSource(path);
    }
  });

  // ---------------------------------------------------------------- autosave & history
  ipcMain.handle('autosave:write', (_e, id: string, name: string, bytes: Uint8Array) => store.writeAutosave(id, name, bytes));
  ipcMain.handle('autosave:list', () => store.listAutosaves());
  ipcMain.handle('autosave:read', (_e, id: string) => store.readAutosave(id));
  ipcMain.handle('autosave:clear', (_e, id: string) => store.clearAutosave(id));
  ipcMain.handle('history:push', async (_e, path: string, bytes: Uint8Array) => {
    await store.pushHistory(path, bytes);
    settings = await store.addRecent(await getSettings(), path);
  });
  ipcMain.handle('history:list', (_e, path: string) => store.listHistory(path));
  ipcMain.handle('history:read', (_e, id: string) => store.readHistory(id));

  // ---------------------------------------------------------------- install
  ipcMain.handle('install:install', async (_e, req: InstallRequest) => {
    const res = await (await installer()).install(req);
    fsCache.clear();
    return res;
  });
  ipcMain.handle('install:status', async () => (await installer()).status());
  ipcMain.handle('install:snapshot', async (_e, id: string) => {
    if (typeof id !== 'string') throw new Error('Bad install id');
    return (await installer()).snapshot(id);
  });
  ipcMain.handle('install:uninstall', async (_e, id: string) => {
    const r = await (await installer()).uninstall(id);
    fsCache.clear();
    return r;
  });
  ipcMain.handle('install:conflicts', async (_e, paths: string[], target: InstallTarget) => (await installer()).conflicts(paths, target));
  ipcMain.handle('install:foreign', async () => (await installer()).foreignCustomImages());
  ipcMain.handle('install:mods', async () => {
    const dir = join(await gameDir(), 'mods');
    if (!existsSync(dir)) return [];
    return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  });

  // ---------------------------------------------------------------- library
  const kindOk = (k: string): k is LibraryKind => (LIBRARY_KINDS as readonly string[]).includes(k);
  ipcMain.handle('library:list', (_e, kind: string) => (kindOk(kind) ? store.libraryList(kind) : []));
  ipcMain.handle('library:add', (_e, kind: string, name: string, bytes: Uint8Array) => {
    if (!kindOk(kind)) throw new Error('Invalid library');
    return store.libraryAdd(kind, name, bytes);
  });
  ipcMain.handle('library:read', (_e, kind: string, name: string) => {
    if (!kindOk(kind)) throw new Error('Invalid library');
    return store.libraryRead(kind, name);
  });
  ipcMain.handle('library:remove', (_e, kind: string, name: string) => {
    if (!kindOk(kind)) throw new Error('Invalid library');
    return store.libraryRemove(kind, name);
  });
}
