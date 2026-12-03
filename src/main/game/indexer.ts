/**
 * Builds the weapon database from the user's own game files.
 *
 * Pipeline (all derived from real assets, nothing hardcoded):
 *  1. OAT Unlinker dumps weapons, materials and xmodels (GLB) of common_mp, the IW4X patch zone
 *     and installed mods (mods/<name>/mod.ff) into a local cache.
 *  2. mp/statstable.csv (zone + IW4X raw override) gives weapon classes, localisation keys,
 *     menu images and attachments; mp/camotable.csv gives the camo slots.
 *  3. Weapon files give gunModel..gunModel16 (index = camo) and hideTags (attachments).
 *  4. Each camo view model's materials reveal the camo detail map and its detailScale.
 */
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { CamoSlot, CamoTableEntry, MaterialInfo, ProgressEvent, WeaponEntry, WeaponIndex, WeaponSource } from '@shared/types';
import {
  categoryFromClass, hideTags, isAttachmentMaterial, modelList, parseCamoTable, parseLocalizeStr, parseOatMaterial,
  parseStatsTable, parseWeaponFile, StatsRow, titleCase,
} from '@shared/game/parsers';
import { runUnlinker } from './oat';
import { GameFileSystem } from './iwdfs';

export const INDEX_VERSION = 6;

interface ZoneJob {
  name: string;
  path: string;
  deps: string[];
  assets: string[];
  source: WeaponSource | 'data';
  mod?: string;
}

export function zoneJobs(gameDir: string, mods: string[]): ZoneJob[] {
  const z = (...p: string[]) => join(gameDir, ...p);
  const common = z('zone', 'english', 'common_mp.ff');
  const jobs: ZoneJob[] = [
    { name: 'common_mp', path: common, deps: [], assets: ['weapon', 'material', 'xmodel'], source: 'mw2' },
    { name: 'code_post_gfx_mp', path: z('zone', 'english', 'code_post_gfx_mp.ff'), deps: [], assets: ['stringtable'], source: 'data' },
    { name: 'localized_code_post_gfx_mp', path: z('zone', 'english', 'localized_code_post_gfx_mp.ff'), deps: [], assets: ['localize'], source: 'data' },
  ];
  for (const p of [z('zone', 'iw4x', 'x86', 'patch', 'iw4x_patch_mp.ff'), z('zone', 'patch', 'iw4x_patch_mp.ff')]) {
    if (existsSync(p)) { jobs.push({ name: 'iw4x_patch_mp', path: p, deps: [common], assets: ['weapon', 'material', 'xmodel'], source: 'iw4x' }); break; }
  }
  for (const p of [z('zone', 'iw4x', 'x86', 'patch', 'iw4x_localized_english.ff'), z('zone', 'patch', 'iw4x_localized_english.ff')]) {
    if (existsSync(p)) { jobs.push({ name: 'iw4x_localized_english', path: p, deps: [], assets: ['localize'], source: 'data' }); break; }
  }
  for (const m of mods) {
    const p = z('mods', m, 'mod.ff');
    if (existsSync(p)) jobs.push({ name: `mod_${m.replace(/[^a-zA-Z0-9_-]/g, '_')}`, path: p, deps: [common], assets: ['weapon', 'material', 'xmodel'], source: 'mod', mod: m });
  }
  return jobs.filter((j) => existsSync(j.path));
}

async function stampOf(path: string): Promise<string> {
  const s = await stat(path);
  return `${s.size}:${Math.round(s.mtimeMs)}:${INDEX_VERSION}`;
}

/** Reads only the JSON chunk of a GLB to get its material names. */
export async function readGlbMaterialNames(path: string): Promise<string[]> {
  const fh = await open(path, 'r');
  try {
    const head = Buffer.alloc(20);
    await fh.read(head, 0, 20, 0);
    if (head.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${path} is not a GLB`);
    const len = head.readUInt32LE(12);
    const json = Buffer.alloc(len);
    await fh.read(json, 0, len, 20);
    const j = JSON.parse(json.toString('utf8')) as { materials?: { name?: string }[] };
    return (j.materials ?? []).map((m) => m.name ?? '');
  } finally {
    await fh.close();
  }
}

export interface BuildOptions {
  gameDir: string;
  unlinker: string;
  cacheDir: string;
  includeMods: boolean;
  onProgress?: (e: ProgressEvent) => void;
  signal?: AbortSignal;
}

export async function buildWeaponIndex(opts: BuildOptions): Promise<WeaponIndex> {
  const { gameDir, unlinker, cacheDir, onProgress, signal } = opts;
  const warnings: string[] = [];
  const report = (stage: string, progress: number, detail?: string) => onProgress?.({ task: 'index', stage, progress, detail });
  let mods: string[] = [];
  if (opts.includeMods && existsSync(join(gameDir, 'mods'))) {
    mods = (await readdir(join(gameDir, 'mods'), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  }
  const jobs = zoneJobs(gameDir, mods);
  if (!jobs.some((j) => j.name === 'common_mp')) throw new Error('zone/english/common_mp.ff not found');
  await mkdir(join(cacheDir, 'zones'), { recursive: true });

  // 1. dump zones (cached by size+mtime)
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    if (signal?.aborted) throw new Error('Cancelled');
    const out = join(cacheDir, 'zones', job.name);
    const stampFile = join(out, '.stamp');
    const stamp = await stampOf(job.path);
    if (existsSync(stampFile) && (await readFile(stampFile, 'utf8')) === stamp) {
      report('Extracting game assets', (i + 1) / jobs.length, `${job.name} (cached)`);
      continue;
    }
    await rm(out, { recursive: true, force: true });
    report('Extracting game assets', i / jobs.length, `${job.name} — running OpenAssetTools`);
    let lines = 0;
    const res = await runUnlinker(
      unlinker,
      { zone: job.path, outDir: out, loadZones: job.deps, includeAssets: job.assets, modelFormat: 'GLB' },
      (line) => {
        lines++;
        if (lines % 200 === 0) report('Extracting game assets', i / jobs.length + 0.9 / jobs.length * Math.min(1, lines / 6000), `${job.name}: ${line.slice(0, 80)}`);
      },
      signal,
    );
    if (res.code !== 0) {
      const msg = `OpenAssetTools failed on ${job.name} (exit ${res.code})${res.errors.length ? ': ' + res.errors.slice(0, 3).join('; ') : ''}`;
      if (job.name === 'common_mp') throw new Error(msg);
      warnings.push(msg);
      continue;
    }
    await rm(join(out, 'zone_source'), { recursive: true, force: true });
    await writeModelMaterialMap(out);
    await writeFile(stampFile, stamp);
  }

  // 2. text data
  report('Reading game data', 0.95, 'string tables and localisation');
  const loc: Record<string, string> = {};
  for (const job of jobs.filter((j) => j.assets.includes('localize'))) {
    const dir = join(cacheDir, 'zones', job.name);
    for (const f of await walk(dir)) if (f.endsWith('.str')) Object.assign(loc, parseLocalizeStr(await readFile(f, 'latin1')));
  }
  const gfs = await GameFileSystem.create(gameDir, { includeUserraw: false });
  // IW4X also ships raw localisation inside its IWDs
  for (const e of gfs.listEntries('localizedstrings/')) {
    if (!e.endsWith('.str')) continue;
    const r = await gfs.read(e);
    if (r) Object.assign(loc, parseLocalizeStr(new TextDecoder('latin1').decode(r.bytes)));
  }

  const stDir = join(cacheDir, 'zones', 'code_post_gfx_mp', 'mp');
  let stats: StatsRow[] = [];
  if (existsSync(join(stDir, 'statstable.csv'))) stats = parseStatsTable(await readFile(join(stDir, 'statstable.csv'), 'latin1'));
  const rawStats = await gfs.read('mp/statstable.csv');
  if (rawStats) {
    const over = parseStatsTable(new TextDecoder('latin1').decode(rawStats.bytes));
    const byBase = new Map(stats.map((s) => [s.base, s]));
    for (const o of over) byBase.set(o.base, o);
    stats = [...byBase.values()];
  }
  if (!stats.length) warnings.push('mp/statstable.csv not found — weapon categories are derived from weapon files.');
  let camoTable: CamoTableEntry[] = [];
  if (existsSync(join(stDir, 'camotable.csv'))) camoTable = parseCamoTable(await readFile(join(stDir, 'camotable.csv'), 'latin1'), loc);
  if (!camoTable.length) {
    warnings.push('mp/camotable.csv not found — camo slot names are derived from model names.');
  }

  // 3. weapons, models, materials across zones (later zones override earlier ones)
  const weaponDefs = new Map<string, { def: Record<string, string>; job: ZoneJob }>();
  const modelZones: Record<string, string> = {};
  const materialZones: Record<string, string> = {};
  const modelJobs = jobs.filter((j) => j.assets.includes('xmodel'));
  const modelMaterials = new Map<string, string[]>();
  for (const job of modelJobs) {
    const dir = join(cacheDir, 'zones', job.name);
    if (!existsSync(dir)) continue;
    const wdir = join(dir, 'weapons');
    if (existsSync(wdir)) {
      for (const f of await walk(wdir)) {
        try {
          const def = parseWeaponFile(await readFile(f, 'latin1'));
          const key = job.source === 'mod' ? `${job.mod}:${basename(f)}` : basename(f);
          weaponDefs.set(key, { def, job });
        } catch {
          warnings.push(`Unreadable weapon file ${basename(f)} in ${job.name}`);
        }
      }
    }
    const mmFile = join(dir, 'model_materials.json');
    if (existsSync(mmFile)) {
      const map = JSON.parse(await readFile(mmFile, 'utf8')) as Record<string, string[]>;
      for (const [m, names] of Object.entries(map)) {
        if (job.source === 'mod') {
          modelMaterials.set(`${job.mod}:${m}`, names);
          modelZones[`${job.mod}:${m}`] = job.name;
          if (!modelMaterials.has(m)) { modelMaterials.set(m, names); modelZones[m] = job.name; }
        } else {
          modelMaterials.set(m, names);
          modelZones[m] = job.name;
        }
      }
    }
    const matDir = join(dir, 'materials');
    if (existsSync(matDir)) for (const f of await walk(matDir)) {
      const rel = f.slice(matDir.length + 1).replace(/\\/g, '/').replace(/\.json$/, '');
      if (job.source !== 'mod' || !materialZones[rel]) materialZones[rel] = job.name;
      if (job.source === 'mod') materialZones[`${job.mod}:${rel}`] = job.name;
    }
  }

  const materialCache = new Map<string, MaterialInfo | null>();
  const getMaterial = async (name: string, mod?: string): Promise<MaterialInfo | null> => {
    const key = mod && materialZones[`${mod}:${name}`] ? `${mod}:${name}` : name;
    if (materialCache.has(key)) return materialCache.get(key) ?? null;
    const zone = materialZones[key];
    let info: MaterialInfo | null = null;
    if (zone) {
      try {
        info = parseOatMaterial(name, await readFile(join(cacheDir, 'zones', zone, 'materials', `${name}.json`), 'utf8'));
      } catch { info = null; }
    }
    materialCache.set(key, info);
    return info;
  };
  const modelPath = (model: string, mod?: string): string | null => {
    const key = mod && modelZones[`${mod}:${model}`] ? `${mod}:${model}` : model;
    const zone = modelZones[key];
    return zone ? join(cacheDir, 'zones', zone, 'model_export', `${model}_lod0.glb`) : null;
  };
  /** material names of a model, from the map recorded right after extraction (camo copies are pruned later) */
  const materialsOfModel = async (model: string, mod?: string): Promise<string[] | null> => {
    const key = mod && modelMaterials.has(`${mod}:${model}`) ? `${mod}:${model}` : model;
    const known = modelMaterials.get(key);
    if (known) return known;
    const p = modelPath(model, mod);
    return p && existsSync(p) ? readGlbMaterialNames(p) : null;
  };

  /** statstable names the UI material of a weapon's icon; the image is that material's colour map */
  const thumbnailImage = async (material: string | undefined, mod?: string): Promise<string | null> => {
    if (!material) return null;
    const m = await getMaterial(material, mod);
    // UI materials use the 2D semantic for their single colour map
    return m?.textures.find((x) => x.semantic === 'colorMap' || x.semantic === '2D')?.image ?? material;
  };

  const statsByBase = new Map(stats.map((s) => [s.base, s]));
  const allNames = [...weaponDefs.keys()];
  const entries: WeaponEntry[] = [];
  const imageUsers: Record<string, string[]> = {};
  const usedModels = new Set<string>();
  const skip = /^(gl$|killstreak_|airdrop_|none|defaultweapon|destructible|barrel|artillery|stealth_bomb|nuke|heli_|harrier_|pavelow_|cobra_|littlebird_|ac130_|sentry_|remotemissile|lightstick|flare|briefcase|onemanarmy|scavenger|frag_|concussion|flash_|smoke_|semtex|c4|claymore|throwingknife|gl_|.*_shotgun_attach|.*_gl$)/;

  const baseCandidates: { base: string; file: string; mod?: string; job: ZoneJob; def: Record<string, string> }[] = [];
  for (const key of allNames) {
    const { def, job } = weaponDefs.get(key)!;
    const file = key.includes(':') ? key.split(':')[1] : key;
    if (!file.endsWith('_mp')) continue;
    const base = file.slice(0, -3);
    if (skip.test(base)) continue;
    const st = statsByBase.get(base);
    // a weapon with attachments in its name is a variant, not a base weapon
    const isVariant = [...statsByBase.keys()].some((b) => base.startsWith(`${b}_`)) && !st;
    if (isVariant) continue;
    if (!st && !(def.gunModel ?? '').trim()) continue;
    baseCandidates.push({ base, file, mod: job.mod, job, def });
  }

  let n = 0;
  for (const c of baseCandidates) {
    n++;
    if (n % 5 === 0) report('Analysing weapons', n / baseCandidates.length, c.base);
    const { def, job } = c;
    const gun = modelList(def, 'gunModel');
    const world = modelList(def, 'worldModel');
    if (!gun[0]) continue;
    const baseMatNames = await materialsOfModel(gun[0], c.mod);
    if (!baseMatNames) { warnings.push(`${c.file}: view model ${gun[0]} was not extracted`); continue; }
    const st = statsByBase.get(c.base);
    const materials: MaterialInfo[] = [];
    for (const m of baseMatNames) {
      const info = await getMaterial(m, c.mod);
      materials.push(info ?? { name: m, techniqueSet: '', textures: [], constants: {}, camoCapable: false });
    }
    const camoSlots: CamoSlot[] = [];
    const camoMaterialNames = new Set<string>();
    for (let i = 1; i < 16; i++) {
      if (!gun[i]) continue;
      const names = await materialsOfModel(gun[i], c.mod);
      if (!names) { warnings.push(`${c.file}: camo model ${gun[i]} missing`); continue; }
      let detailImage = '';
      let detailScale: [number, number] = [1, 1];
      let headlineFromMain = false;
      const slotMaterials: { base: string; camo: string; detailScale: [number, number] }[] = [];
      for (let k = 0; k < names.length; k++) {
        if (names[k] === baseMatNames[k]) continue;
        const info = await getMaterial(names[k], c.mod);
        const d = info?.textures.find((t) => t.semantic === 'detailMap');
        if (info && d) {
          const ds = info.constants.detailScale;
          const scale: [number, number] = ds ? [ds[0], ds[1]] : [1, 1];
          const main = !isAttachmentMaterial(baseMatNames[k] ?? '') && !/scope/i.test(baseMatNames[k] ?? '');
          // the slot's headline texture/scale come from the weapon's main material (not scope/attachments)
          if (!detailImage || (main && !headlineFromMain)) {
            detailImage = d.image;
            detailScale = scale;
            headlineFromMain = main;
          }
          if (baseMatNames[k]) {
            camoMaterialNames.add(baseMatNames[k]);
            slotMaterials.push({ base: baseMatNames[k], camo: names[k], detailScale: scale });
          }
        }
      }
      if (!detailImage) { warnings.push(`${c.file}: could not identify the camo texture of ${gun[i]}`); continue; }
      const tbl = camoTable.find((t) => t.index === i);
      const id = tbl?.id ?? gun[i].replace(gun[0] + '_', '');
      camoSlots.push({ index: i, id, name: tbl?.name ?? titleCase(id), detailImage, detailScale, materials: slotMaterials, viewModel: gun[i], worldModel: world[i] || null });
    }
    for (const mat of materials) mat.camoCapable = camoMaterialNames.has(mat.name);
    const camoMat = materials.find((m) => camoMaterialNames.has(m.name));
    const primary = (camoMat ?? materials.find((m) => !isAttachmentMaterial(m.name) && m.textures.some((t) => t.semantic === 'colorMap')))
      ?.textures.find((t) => t.semantic === 'colorMap')?.image ?? null;
    const id = c.mod ? `${c.mod}:${c.base}` : c.base;
    for (const mat of materials) {
      if (isAttachmentMaterial(mat.name)) continue;
      for (const t of mat.textures) {
        if (t.image.startsWith('$')) continue;
        (imageUsers[t.image] ??= []).includes(id) || imageUsers[t.image].push(id);
      }
    }
    for (const s of camoSlots) (imageUsers[s.detailImage] ??= []).includes(id) || imageUsers[s.detailImage].push(id);
    usedModels.add(gun[0]);
    if (world[0]) usedModels.add(world[0]);
    const variants = allNames
      .filter((k) => (c.mod ? k.startsWith(`${c.mod}:`) : !k.includes(':')))
      .map((k) => (k.includes(':') ? k.split(':')[1] : k))
      .filter((f) => f !== c.file && f.startsWith(`${c.base}_`) && f.endsWith('_mp'));
    const displayKey = st?.localizeKey || (def.displayName ?? '').trim();
    entries.push({
      id,
      weaponFile: c.file,
      displayName: loc[displayKey] ?? titleCase(c.base),
      localizeKey: displayKey,
      category: categoryFromClass(st?.cls, def.weaponClass, def.inventoryType),
      source: c.mod ? 'mod' : (job.source as WeaponSource),
      zone: job.name,
      thumbnailImage: await thumbnailImage(st?.image, c.mod),
      viewModel: gun[0],
      worldModel: world[0] || null,
      attachments: st?.attachments ?? [],
      variants,
      hideTags: hideTags(def),
      variantHideTags: Object.fromEntries(
        variants.map((v) => [v, hideTags(weaponDefs.get(c.mod ? `${c.mod}:${v}` : v)?.def ?? {})]),
      ),
      camoSlots,
      materials,
      primaryColorMap: primary,
    });
  }

  // 4. prune unneeded model exports (other models, lod1+) to keep the cache small
  report('Optimising cache', 0.99);
  for (const job of modelJobs) {
    const mdir = join(cacheDir, 'zones', job.name, 'model_export');
    if (!existsSync(mdir)) continue;
    for (const f of await readdir(mdir)) {
      const m = /^(.*)_lod(\d+)\.glb$/i.exec(f);
      const keep = m && m[2] === '0' && usedModels.has(m[1]);
      if (!keep) await rm(join(mdir, f), { force: true });
    }
  }

  entries.sort((a, b) => a.displayName.localeCompare(b.displayName));
  const zones = [];
  for (const j of jobs) {
    const s = await stat(j.path);
    zones.push({ name: j.name, path: j.path, size: s.size, mtimeMs: s.mtimeMs });
  }
  const index: WeaponIndex = {
    version: INDEX_VERSION,
    gameDir,
    createdAt: new Date().toISOString(),
    zones,
    weapons: entries,
    camoTable,
    imageUsers,
    modelZones,
    materialZones,
    warnings: [...new Set(warnings)],
  };
  await writeFile(join(cacheDir, 'index.json'), JSON.stringify(index));
  report('Done', 1, `${entries.length} weapons indexed`);
  return index;
}

async function writeModelMaterialMap(zoneDir: string): Promise<void> {
  const mdir = join(zoneDir, 'model_export');
  const map: Record<string, string[]> = {};
  if (existsSync(mdir)) {
    for (const f of await readdir(mdir)) {
      const m = /^(.*)_lod0\.glb$/i.exec(f);
      if (!m) continue;
      try {
        map[m[1]] = await readGlbMaterialNames(join(mdir, f));
      } catch {
        /* skip a broken export; it is reported when the weapon is analysed */
      }
    }
  }
  await writeFile(join(zoneDir, 'model_materials.json'), JSON.stringify(map));
}

export async function loadIndex(cacheDir: string, gameDir: string): Promise<WeaponIndex | null> {
  const p = join(cacheDir, 'index.json');
  if (!existsSync(p)) return null;
  try {
    const idx = JSON.parse(await readFile(p, 'utf8')) as WeaponIndex;
    if (idx.version !== INDEX_VERSION || idx.gameDir !== gameDir) return null;
    return idx;
  } catch {
    return null;
  }
}

/** True when zone files changed since the index was built (game update). */
export async function indexIsStale(index: WeaponIndex): Promise<boolean> {
  for (const z of index.zones) {
    try {
      const s = await stat(z.path);
      if (s.size !== z.size || Math.round(s.mtimeMs) !== Math.round(z.mtimeMs)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

async function walk(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}
