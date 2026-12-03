/**
 * Finds and validates MW2 / IW4X installations.
 * Sources: Steam library folders (registry + libraryfolders.vdf), common install
 * locations, and the IW4X launcher default folder.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ClientKind, DetectedInstall, InstallValidation } from '@shared/types';

const MW2_FOLDER = 'Call of Duty Modern Warfare 2';

function regQuery(key: string, value: string): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((res) => {
    execFile('reg.exe', ['query', key, '/v', value], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) return res(null);
      const m = new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`, 'i').exec(stdout);
      res(m ? m[1].trim() : null);
    });
  });
}

/** Parses Steam's libraryfolders.vdf ("path" keys). */
export function parseLibraryFolders(vdf: string): string[] {
  const out: string[] = [];
  const re = /"path"\s+"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(vdf))) out.push(m[1].replace(/\\\\/g, '\\'));
  return out;
}

async function steamLibraries(): Promise<string[]> {
  const roots = new Set<string>();
  const steamPath = (await regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath')) ?? (await regQuery('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'));
  const defaults = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
  for (const s of [steamPath, ...defaults]) if (s) roots.add(resolve(s));
  const libs = new Set<string>(roots);
  for (const r of roots) {
    const vdf = join(r, 'steamapps', 'libraryfolders.vdf');
    if (existsSync(vdf)) {
      try {
        for (const p of parseLibraryFolders(readFileSync(vdf, 'utf8'))) libs.add(resolve(p));
      } catch {
        /* unreadable vdf: ignore */
      }
    }
  }
  // common secondary library locations on other drives
  for (const d of 'CDEFGH') for (const sub of ['SteamLibrary', 'Steam', 'Games\\Steam', 'Games\\SteamLibrary']) libs.add(`${d}:\\${sub}`);
  return [...libs];
}

export function findUnlinker(gameDir: string | null, configured: string | null): string | null {
  const candidates: string[] = [];
  if (configured) candidates.push(configured);
  if (gameDir) candidates.push(join(gameDir, 'Unlinker.exe'), join(gameDir, 'OpenAssetTools', 'Unlinker.exe'), join(gameDir, 'oat', 'Unlinker.exe'));
  const resPath = (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (resPath) candidates.push(join(resPath, 'tools', 'oat', 'Unlinker.exe'));
  for (const p of (process.env.PATH ?? '').split(';')) if (p) candidates.push(join(p, 'Unlinker.exe'));
  for (const c of candidates) {
    try {
      if (existsSync(c) && statSync(c).isFile()) return c;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function validateInstall(dirInput: string, configuredUnlinker: string | null = null): InstallValidation {
  const dir = resolve(dirInput);
  const errors: string[] = [];
  const warnings: string[] = [];
  const clients: ClientKind[] = [];
  const res: InstallValidation = {
    dir, ok: false, errors, warnings, clients, hasIw4x: false, iwdCount: 0, zonesFound: [], unlinkerPath: null, mods: [], userrawImages: 0,
  };
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    errors.push('The folder does not exist.');
    return res;
  }
  const has = (...p: string[]) => existsSync(join(dir, ...p));
  if (has('iw4x.exe') || has('iw4x.dll')) clients.push('iw4x-x86');
  if (has('iw4x (mm).exe') || has('libiw4x.dll')) clients.push('iw4x-x64-mm');
  if (has('iw4mp.exe')) clients.push('retail');
  res.hasIw4x = clients.some((c) => c.startsWith('iw4x'));
  if (!clients.length) errors.push('No game executable found (expected iw4x.exe, iw4mp.exe or iw4x (mm).exe).');
  if (!has('main')) errors.push('The "main" folder is missing.');
  else {
    const iwds = readdirSync(join(dir, 'main')).filter((n) => /^iw_\d+\.iwd$/i.test(n));
    res.iwdCount = iwds.length;
    if (!iwds.length) errors.push('No iw_XX.iwd archives found in main/ — game files are incomplete.');
  }
  const zones = [
    ['zone', 'english', 'common_mp.ff'],
    ['zone', 'english', 'code_post_gfx_mp.ff'],
    ['zone', 'english', 'localized_code_post_gfx_mp.ff'],
    ['zone', 'iw4x', 'x86', 'patch', 'iw4x_patch_mp.ff'],
    ['zone', 'patch', 'iw4x_patch_mp.ff'],
  ];
  for (const z of zones) if (has(...z)) res.zonesFound.push(z.join('/'));
  if (!res.zonesFound.includes('zone/english/common_mp.ff')) {
    errors.push('zone/english/common_mp.ff is missing — weapon models cannot be extracted. Non-English installs are not supported yet.');
  }
  if (!res.hasIw4x) warnings.push('IW4X was not detected. Exports still work, but one-click install targets IW4X folders.');
  if (has('mods')) {
    try {
      res.mods = readdirSync(join(dir, 'mods'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch { /* ignore */ }
  }
  if (has('userraw', 'images')) {
    try {
      res.userrawImages = readdirSync(join(dir, 'userraw', 'images')).filter((n) => n.toLowerCase().endsWith('.iwi')).length;
    } catch { /* ignore */ }
  }
  res.unlinkerPath = findUnlinker(dir, configuredUnlinker);
  if (!res.unlinkerPath) {
    warnings.push('OpenAssetTools Unlinker.exe was not found. It is needed once to extract weapon models — place it in the game folder or choose it manually.');
  }
  res.ok = errors.length === 0;
  return res;
}

export async function detectInstalls(extra: string[] = []): Promise<DetectedInstall[]> {
  const candidates = new Map<string, string>();
  for (const lib of await steamLibraries()) candidates.set(resolve(join(lib, 'steamapps', 'common', MW2_FOLDER)), 'Steam library');
  const local = process.env.LOCALAPPDATA;
  const common = [
    'C:\\Games\\IW4x', 'C:\\IW4x', 'D:\\IW4x', 'D:\\Games\\IW4x', 'C:\\Games\\MW2', 'D:\\Games\\MW2',
    local ? join(local, 'IW4x') : '', local ? join(local, 'Programs', 'IW4x') : '',
  ];
  for (const c of common) if (c) candidates.set(resolve(c), 'Common location');
  for (const e of extra) if (e) candidates.set(resolve(e), 'Previously used');
  const out: DetectedInstall[] = [];
  for (const [dir, source] of candidates) {
    if (!existsSync(dir)) continue;
    const validation = validateInstall(dir);
    if (validation.clients.length || validation.iwdCount) out.push({ dir, source, validation });
  }
  return out;
}
