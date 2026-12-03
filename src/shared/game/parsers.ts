/**
 * Parsers for the game data formats the asset pipeline reads.
 * All formats were verified against files dumped from the retail MW2 zones with OpenAssetTools.
 */
import type { CamoTableEntry, MaterialInfo, WeaponCategory } from '../types';

/** Raw weapon file: "WEAPONFILE\key\value\key\value..." */
export function parseWeaponFile(text: string): Record<string, string> {
  const parts = text.replace(/\r?\n$/, '').split('\\');
  if (parts[0].trim() !== 'WEAPONFILE') throw new Error('Not a WEAPONFILE');
  const out: Record<string, string> = {};
  for (let i = 1; i + 1 < parts.length + 1; i += 2) {
    const k = parts[i];
    if (k === undefined || k === '') continue;
    out[k] = parts[i + 1] ?? '';
  }
  return out;
}

/** Model list indexed by camo: gunModel, gunModel2..gunModel16 → [0..15]. */
export function modelList(def: Record<string, string>, base: 'gunModel' | 'worldModel'): string[] {
  const out: string[] = [];
  for (let i = 0; i < 16; i++) out.push((def[i === 0 ? base : `${base}${i + 1}`] ?? '').trim());
  return out;
}

export function hideTags(def: Record<string, string>): string[] {
  return (def.hideTags ?? '').split(/\s+/).map((s) => s.trim()).filter(Boolean);
}

/** Minimal CSV parser (handles quoted fields). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f !== ''));
}

/** Localized string file (.str) as dumped by OAT / shipped in localizedstrings/. */
export function parseLocalizeStr(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let ref: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const m = /^(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const [, key, rest] = m;
    if (key === 'REFERENCE') ref = rest.trim();
    else if (key.startsWith('LANG_') && ref) {
      const q = /^"((?:[^"\\]|\\.)*)"/.exec(rest.trim());
      if (q && !(ref in out)) out[ref] = q[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      if (key === 'LANG_ENGLISH' && q) out[ref] = q[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }
  }
  return out;
}

export interface StatsRow {
  base: string;
  cls: string;
  localizeKey: string;
  image: string;
  attachments: string[];
}

/** mp/statstable.csv rows describing weapons (class column starts with "weapon_"). */
export function parseStatsTable(text: string): StatsRow[] {
  const rows = parseCsv(text);
  const out: StatsRow[] = [];
  for (const r of rows) {
    const cls = r[2] ?? '';
    if (!cls.startsWith('weapon_') || !r[4]) continue;
    out.push({
      base: r[4].trim(),
      cls,
      localizeKey: (r[3] ?? '').trim(),
      image: (r[6] ?? '').trim(),
      attachments: r.slice(11, 22).map((s) => s.trim()).filter(Boolean),
    });
  }
  return out;
}

export function parseCamoTable(text: string, loc: Record<string, string> = {}): CamoTableEntry[] {
  const out: CamoTableEntry[] = [];
  for (const r of parseCsv(text)) {
    const index = Number(r[0]);
    if (!Number.isFinite(index) || !r[1]) continue;
    const id = r[1].trim();
    out.push({ index, id, name: loc[r[2]?.trim() ?? ''] ?? titleCase(id) });
  }
  return out;
}

export function titleCase(id: string): string {
  return id.split(/[_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

export function categoryFromClass(cls: string | undefined, weaponClass?: string, inventoryType?: string): WeaponCategory {
  switch (cls) {
    case 'weapon_assault': return 'assault';
    case 'weapon_smg': return 'smg';
    case 'weapon_lmg': return 'lmg';
    case 'weapon_sniper': return 'sniper';
    case 'weapon_shotgun': return 'shotgun';
    case 'weapon_pistol': return 'pistol';
    case 'weapon_machine_pistol': return 'machine_pistol';
    case 'weapon_projectile': return 'launcher';
    case 'weapon_riot': return 'riot';
  }
  // fall back to the weapon definition for weapons missing from the stats table
  switch (weaponClass) {
    case 'rifle': return 'assault';
    case 'smg': return 'smg';
    case 'mg': return 'lmg';
    case 'sniper': return 'sniper';
    case 'spread': return 'shotgun';
    case 'pistol': return 'pistol';
    case 'rocketlauncher': return 'launcher';
  }
  if (inventoryType === 'primary' || inventoryType === 'altmode') return 'other';
  return 'other';
}

/* OAT material JSON (schema material.v1) */
interface OatMaterialJson {
  techniqueSet?: string;
  textures?: { name?: string; semantic?: string; image?: string }[];
  constants?: { name?: string; literal?: number[] }[];
}

export function parseOatMaterial(name: string, text: string): MaterialInfo {
  const j = JSON.parse(text) as OatMaterialJson;
  const textures = (j.textures ?? [])
    .filter((t) => t.image)
    .map((t) => ({ semantic: t.semantic ?? t.name ?? 'unknown', image: t.image as string }));
  const constants: Record<string, number[]> = {};
  for (const c of j.constants ?? []) if (c.name && c.literal) constants[c.name] = c.literal;
  const techniqueSet = j.techniqueSet ?? '';
  return {
    name,
    techniqueSet,
    textures,
    constants,
    camoCapable: /d0/.test(techniqueSet.replace(/^mc_l_[a-z]+_/, '')) && textures.some((t) => t.semantic === 'detailMap'),
  };
}

/** Parses the shader feature tokens of an IW4 model techset name, e.g. mc_l_sm_r0c0d0n0s0p0. */
export function techsetFeatures(techset: string): { reflection: boolean; color: boolean; detail: boolean; normal: boolean; specular: boolean; parallax: boolean } {
  const body = techset.replace(/^mc_l_[a-z]+_/, '');
  return {
    reflection: /r0/.test(body),
    color: /c0/.test(body),
    detail: /d0/.test(body),
    normal: /n0/.test(body),
    specular: /s0/.test(body),
    parallax: /p0/.test(body),
  };
}

/** Friendly component names for common IW4 weapon joints/tags. */
export function componentLabel(joint: string | null, material: string): string {
  const j = (joint ?? '').toLowerCase();
  const known: [RegExp, string][] = [
    [/^tag_clip|j_clip|j_mag/, 'Magazine'],
    [/j_bolt|tag_bolt|j_slide|j_charge/, 'Bolt / Slide'],
    [/bipod/, 'Bipod'],
    [/tag_(.*)scope|j_scope/, 'Scope'],
    [/acog/, 'ACOG'],
    [/thermal/, 'Thermal Scope'],
    [/silencer|suppress/, 'Suppressor'],
    [/heartbeat|motion_tracker/, 'Heartbeat Sensor'],
    [/reflex|red_dot|eotech|holo/, 'Sight'],
    [/j_trigger/, 'Trigger'],
    [/j_hammer/, 'Hammer'],
    [/j_ring/, 'Bolt Handle'],
    [/j_barrel|tag_barrel/, 'Barrel'],
    [/j_stock|tag_stock/, 'Stock'],
    [/grip/, 'Grip'],
    [/j_gun|tag_weapon|j_weapon/, 'Body'],
  ];
  for (const [re, label] of known) if (re.test(j)) return label;
  const m = material.toLowerCase();
  if (/scope/.test(m)) return 'Scope';
  if (/acog/.test(m)) return 'ACOG';
  if (/thermal/.test(m)) return 'Thermal Scope';
  if (/suppressor|silencer/.test(m)) return 'Suppressor';
  if (/motion_tracker|heartbeat/.test(m)) return 'Heartbeat Sensor';
  if (/lens|reticle/.test(m)) return 'Optics Glass';
  return joint ? titleCase(joint.replace(/^(tag|j)_/, '')) : 'Body';
}

/** Is this material part of an attachment rather than the base weapon? */
export function isAttachmentMaterial(material: string): boolean {
  return /acog|thermal|suppressor|silencer|motion_tracker|heartbeat|reflex|eotech|red_dot|holo|laser_point|_lens|reticle|scope_white|grenade_launcher|m203|gp25|shotgun_attach|masterkey|tactical_knife|foregrip/i.test(material);
}
