/**
 * Installs exported camo textures into an IW4X game folder, with backups,
 * verification, conflict detection and safe uninstall/restore.
 *
 * Targets (verified against the IW4X x86 client source, Components/Modules/FileSystem.cpp,
 * which registers "userraw" as a game folder searched after main/):
 *   userraw  → <game>/userraw/images/<name>.iwi   (loose files, x86 IW4X)
 *   mod      → <game>/mods/<mod>/z_iw4xcamostudio.iwd (loaded when that mod is active; "z_" sorts
 *              after the mod's own IWDs so it takes priority)
 * Original game archives are never modified.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type {
  ConflictInfo, InstallFile, InstallRecord, InstallRequest, InstallResult, InstallStatus, InstalledFileRecord,
} from '@shared/types';
import { buildZip, sanitizeEntryPath } from '@shared/formats/zip';
import { readIwiHeader } from '@shared/formats/iwi';
import { ZipFile } from '../game/iwdfs';

export const MOD_IWD_NAME = 'z_iw4xcamostudio.iwd';
const ALLOWED_EXT = /\.(iwi)$/i;
const MOD_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

export function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function within(root: string, p: string): boolean {
  const r = resolve(root) + sep;
  return resolve(p).startsWith(r);
}

async function atomicWrite(path: string, data: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export class Installer {
  constructor(public readonly gameDir: string, public readonly dataDir: string) {}

  /** one manifest per game folder */
  private get manifestPath(): string {
    const key = createHash('sha1').update(resolve(this.gameDir).toLowerCase()).digest('hex').slice(0, 16);
    return join(this.dataDir, 'installs', `${key}.json`);
  }

  async records(): Promise<InstallRecord[]> {
    if (!existsSync(this.manifestPath)) return [];
    try {
      return JSON.parse(await readFile(this.manifestPath, 'utf8')) as InstallRecord[];
    } catch {
      throw new Error('The install manifest is corrupted; it was left untouched.');
    }
  }

  private async saveRecords(records: InstallRecord[]): Promise<void> {
    await atomicWrite(this.manifestPath, new TextEncoder().encode(JSON.stringify(records, null, 2)));
  }

  validateFiles(files: InstallFile[]): string[] {
    const problems: string[] = [];
    if (!files.length) problems.push('Nothing to install.');
    for (const f of files) {
      const safe = sanitizeEntryPath(f.path);
      if (!safe || safe !== f.path) problems.push(`Invalid path ${f.path}`);
      else if (!safe.startsWith('images/') || !ALLOWED_EXT.test(safe)) problems.push(`${f.path}: only images/*.iwi files can be installed`);
      else if (!/^images\/[a-z0-9_~#&.\-]+\.iwi$/i.test(safe)) problems.push(`${f.path}: image names may only contain letters, digits and _ ~ # & . -`);
      try {
        readIwiHeader(f.bytes);
      } catch (e) {
        problems.push(`${f.path}: not a valid IWI (${(e as Error).message})`);
      }
    }
    return problems;
  }

  targetFile(target: InstallRequest['target'], path: string): string {
    if (target.kind === 'userraw') return join(this.gameDir, 'userraw', ...path.split('/'));
    if (!MOD_NAME.test(target.mod) || target.mod.startsWith('.')) throw new Error(`Invalid mod folder name '${target.mod}'`);
    return join(this.gameDir, 'mods', target.mod, MOD_IWD_NAME);
  }

  /** Finds other copies of the given game paths that would compete with an install. */
  async conflicts(paths: string[], target: InstallRequest['target']): Promise<ConflictInfo[]> {
    const ours = new Set<string>();
    for (const r of await this.records()) if (r.status === 'active') for (const f of r.files) ours.add(`${f.absPath}|${f.sha256}`);
    const out: ConflictInfo[] = [];
    const modsDir = join(this.gameDir, 'mods');
    const modIwds: string[] = [];
    if (existsSync(modsDir)) {
      for (const m of await readdir(modsDir, { withFileTypes: true })) {
        if (!m.isDirectory()) continue;
        for (const f of await readdir(join(modsDir, m.name))) if (f.toLowerCase().endsWith('.iwd') && f !== MOD_IWD_NAME) modIwds.push(join(modsDir, m.name, f));
      }
    }
    const zips = new Map<string, ZipFile | null>();
    for (const p of paths) {
      const locations: string[] = [];
      const notes: string[] = [];
      const loose = join(this.gameDir, 'userraw', ...p.split('/'));
      if (existsSync(loose)) {
        const sha = sha256(new Uint8Array(await readFile(loose)));
        if (!ours.has(`${loose}|${sha}`)) {
          locations.push(relative(this.gameDir, loose));
          notes.push(target.kind === 'userraw' ? 'an existing custom file will be backed up and replaced' : 'a loose userraw copy exists');
        }
      }
      for (const iwd of modIwds) {
        if (!zips.has(iwd)) zips.set(iwd, await ZipFile.open(iwd).catch(() => null));
        if (zips.get(iwd)?.has(p)) {
          locations.push(relative(this.gameDir, iwd));
          notes.push('a server/mod IWD ships its own copy — while that mod is loaded its version wins over userraw');
        }
      }
      if (locations.length) out.push({ path: p, locations, note: [...new Set(notes)].join('; ') });
    }
    return out;
  }

  async install(req: InstallRequest): Promise<InstallResult> {
    const problems = this.validateFiles(req.files);
    if (problems.length) throw new Error(problems.join('\n'));
    if (!existsSync(this.gameDir)) throw new Error('The game folder does not exist.');
    const records = await this.records();
    const id = randomUUID();
    const backupRoot = join(this.dataDir, 'backups', id);
    const messages: string[] = [];
    const fileRecords: InstalledFileRecord[] = [];
    const ourShaByPath = new Map<string, string>();
    for (const r of records) if (r.status === 'active') for (const f of r.files) ourShaByPath.set(`${f.absPath}|${f.path}`, f.sha256);

    if (req.target.kind === 'userraw') {
      for (const f of req.files) {
        const abs = this.targetFile(req.target, f.path);
        if (!within(join(this.gameDir, 'userraw'), abs)) throw new Error(`Refusing to write outside userraw: ${f.path}`);
        let backupPath: string | null = null;
        let replacedSha: string | null = null;
        if (existsSync(abs)) {
          const existing = new Uint8Array(await readFile(abs));
          replacedSha = sha256(existing);
          const isOurs = [...ourShaByPath.entries()].some(([k, v]) => k.startsWith(`${abs}|`) && v === replacedSha);
          if (!isOurs) {
            backupPath = join(backupRoot, 'userraw', ...f.path.split('/'));
            await mkdir(dirname(backupPath), { recursive: true });
            await copyFile(abs, backupPath);
            messages.push(`Backed up existing ${f.path} before replacing it.`);
          } else messages.push(`Replaced a camo previously installed by IW4X Camo Studio: ${f.path}`);
        }
        await atomicWrite(abs, f.bytes);
        fileRecords.push({ path: f.path, absPath: abs, sha256: sha256(f.bytes), size: f.bytes.length, backupPath, replacedSha256: replacedSha });
      }
      // supersede older records for the same files (their backups are carried over)
      for (const r of records) {
        if (r.status !== 'active' || r.target.kind !== 'userraw') continue;
        const remaining = r.files.filter((rf) => !fileRecords.some((nf) => nf.absPath === rf.absPath));
        for (const gone of r.files.filter((rf) => fileRecords.some((nf) => nf.absPath === rf.absPath))) {
          const nf = fileRecords.find((x) => x.absPath === gone.absPath)!;
          if (gone.backupPath && !nf.backupPath) { nf.backupPath = gone.backupPath; nf.replacedSha256 = gone.replacedSha256; }
        }
        r.files = remaining;
        if (!remaining.length) r.status = 'uninstalled';
      }
    } else {
      const mod = req.target.mod;
      const modDir = join(this.gameDir, 'mods', mod);
      if (!within(join(this.gameDir, 'mods'), modDir)) throw new Error('Invalid mod folder');
      await mkdir(modDir, { recursive: true });
      const iwdPath = join(modDir, MOD_IWD_NAME);
      const entries: Record<string, Uint8Array> = {};
      // keep entries of other active installs into this IWD
      for (const r of records) {
        if (r.status !== 'active' || r.target.kind !== 'mod' || r.target.mod !== mod) continue;
        if (!existsSync(iwdPath)) continue;
        const z = await ZipFile.open(iwdPath);
        for (const rf of r.files) if (z.has(rf.path) && !req.files.some((f) => f.path === rf.path)) entries[rf.path] = await z.read(rf.path);
        r.files = r.files.filter((rf) => !req.files.some((f) => f.path === rf.path));
        if (!r.files.length) r.status = 'uninstalled';
      }
      let backupPath: string | null = null;
      let replacedSha: string | null = null;
      if (existsSync(iwdPath)) {
        const existing = new Uint8Array(await readFile(iwdPath));
        replacedSha = sha256(existing);
        const known = records.some((r) => r.target.kind === 'mod' && r.target.mod === mod);
        if (!known) {
          backupPath = join(backupRoot, 'mods', mod, MOD_IWD_NAME);
          await mkdir(dirname(backupPath), { recursive: true });
          await copyFile(iwdPath, backupPath);
          messages.push(`Backed up an existing ${MOD_IWD_NAME} that was not created by this app.`);
        }
      }
      for (const f of req.files) entries[f.path] = f.bytes;
      const iwd = buildZip(entries);
      await atomicWrite(iwdPath, iwd);
      for (const f of req.files) {
        fileRecords.push({ path: f.path, absPath: iwdPath, sha256: sha256(f.bytes), size: f.bytes.length, backupPath, replacedSha256: replacedSha });
        backupPath = null;
      }
    }

    const record: InstallRecord = {
      id, label: req.label, projectName: req.projectName, projectPath: req.projectPath, target: req.target,
      installedAt: new Date().toISOString(), files: fileRecords, status: 'active',
    };
    records.push(record);
    await this.saveRecords(records.filter((r) => r.status === 'active' || r.files.length > 0 || r.id === id));
    const verified = (await this.verify(record)).every((f) => f.state === 'ok');
    messages.push(verified ? 'All installed files were read back and verified.' : 'Verification failed for some files — see the camo manager.');
    return { record, verified, messages };
  }

  async verify(record: InstallRecord): Promise<InstallStatus['files']> {
    const out: InstallStatus['files'] = [];
    for (const f of record.files) {
      if (!existsSync(f.absPath)) { out.push({ path: f.path, state: 'missing' }); continue; }
      let data: Uint8Array;
      if (record.target.kind === 'mod') {
        const z = await ZipFile.open(f.absPath).catch(() => null);
        if (!z || !z.has(f.path)) { out.push({ path: f.path, state: 'missing' }); continue; }
        data = await z.read(f.path);
      } else data = new Uint8Array(await readFile(f.absPath));
      let ok = sha256(data) === f.sha256;
      if (ok) {
        try { readIwiHeader(data); } catch { ok = false; }
      }
      out.push({ path: f.path, state: ok ? 'ok' : 'modified' });
    }
    return out;
  }

  /** The bytes of an active install's files (only files that still match their checksum). Read-only. */
  async snapshot(id: string): Promise<{ path: string; bytes: Uint8Array }[]> {
    const rec = (await this.records()).find((r) => r.id === id && r.status === 'active');
    if (!rec) throw new Error('That install is not active any more.');
    const out: { path: string; bytes: Uint8Array }[] = [];
    for (const f of rec.files) {
      if (!existsSync(f.absPath) || !within(this.gameDir, f.absPath)) continue;
      let data: Uint8Array | null = null;
      if (rec.target.kind === 'mod') {
        const z = await ZipFile.open(f.absPath).catch(() => null);
        if (z?.has(f.path)) data = await z.read(f.path);
      } else data = new Uint8Array(await readFile(f.absPath));
      if (data && sha256(data) === f.sha256) out.push({ path: f.path, bytes: data });
    }
    return out;
  }

  async status(): Promise<InstallStatus[]> {
    const out: InstallStatus[] = [];
    for (const r of await this.records()) if (r.status === 'active') out.push({ record: r, files: await this.verify(r) });
    return out;
  }

  /** Removes an install and restores whatever it replaced. */
  async uninstall(id: string): Promise<string[]> {
    const records = await this.records();
    const rec = records.find((r) => r.id === id && r.status === 'active');
    if (!rec) throw new Error('Install record not found');
    const messages: string[] = [];
    if (rec.target.kind === 'userraw') {
      for (const f of rec.files) {
        if (!within(join(this.gameDir, 'userraw'), f.absPath)) continue;
        const current = existsSync(f.absPath) ? sha256(new Uint8Array(await readFile(f.absPath))) : null;
        if (current && current !== f.sha256) {
          messages.push(`${f.path} was changed outside the app; left in place.`);
          continue;
        }
        if (f.backupPath && existsSync(f.backupPath)) {
          await copyFile(f.backupPath, f.absPath);
          messages.push(`Restored the original ${f.path}.`);
        } else if (current) {
          await rm(f.absPath, { force: true });
          messages.push(`Removed ${f.path}.`);
        }
      }
    } else {
      const iwdPath = this.targetFile(rec.target, '');
      const others = records.filter((r) => r.id !== id && r.status === 'active' && r.target.kind === 'mod' && r.target.mod === (rec.target as { mod: string }).mod);
      const entries: Record<string, Uint8Array> = {};
      if (existsSync(iwdPath)) {
        const z = await ZipFile.open(iwdPath);
        for (const o of others) for (const f of o.files) if (z.has(f.path)) entries[f.path] = await z.read(f.path);
      }
      const backup = rec.files.find((f) => f.backupPath)?.backupPath;
      if (Object.keys(entries).length) {
        await atomicWrite(iwdPath, buildZip(entries));
        messages.push(`Rebuilt ${MOD_IWD_NAME} without this camo.`);
      } else if (backup && existsSync(backup)) {
        await copyFile(backup, iwdPath);
        messages.push(`Restored the previous ${MOD_IWD_NAME}.`);
      } else {
        await rm(iwdPath, { force: true });
        messages.push(`Removed ${MOD_IWD_NAME}.`);
      }
    }
    rec.status = 'uninstalled';
    await this.saveRecords(records);
    return messages;
  }

  /** Lists files in userraw/images that the app did not install (existing custom assets). */
  async foreignCustomImages(): Promise<string[]> {
    const dir = join(this.gameDir, 'userraw', 'images');
    if (!existsSync(dir)) return [];
    const ours = new Set<string>();
    for (const r of await this.records()) if (r.status === 'active') for (const f of r.files) ours.add(resolve(f.absPath).toLowerCase());
    const out: string[] = [];
    for (const f of await readdir(dir)) {
      const p = join(dir, f);
      if ((await stat(p)).isFile() && !ours.has(resolve(p).toLowerCase())) out.push(`images/${f}`);
    }
    return out;
  }
}
