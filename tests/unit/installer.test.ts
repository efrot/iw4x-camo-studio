import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Installer, MOD_IWD_NAME, sha256 } from '../../src/main/install/installer';
import { ZipFile } from '../../src/main/game/iwdfs';
import { IwiFormat, writeIwi } from '../../src/shared/formats/iwi';
import { buildZip } from '../../src/shared/formats/zip';
import { createRaster } from '../../src/shared/image/raster';

function iwi(color: [number, number, number]) {
  return writeIwi(createRaster(16, 16, [...color, 255]), { format: IwiFormat.DXT1 });
}

let game: string;
let data: string;
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'iw4cs-install-'));
  game = join(root, 'game');
  data = join(root, 'appdata');
  mkdirSync(join(game, 'main'), { recursive: true });
  mkdirSync(join(game, 'mods', 'sesh'), { recursive: true });
});

describe('installer (userraw target)', () => {
  it('installs, verifies, backs up foreign files and restores them on uninstall', async () => {
    const inst = new Installer(game, data);
    const target = join(game, 'userraw', 'images', 'weapon_camo_red_tiger.iwi');
    mkdirSync(join(game, 'userraw', 'images'), { recursive: true });
    const foreign = iwi([1, 2, 3]);
    writeFileSync(target, foreign);
    expect(await inst.foreignCustomImages()).toEqual(['images/weapon_camo_red_tiger.iwi']);
    const conflicts = await inst.conflicts(['images/weapon_camo_red_tiger.iwi'], { kind: 'userraw' });
    expect(conflicts[0].note).toMatch(/backed up/);

    const mine = iwi([200, 0, 0]);
    const res = await inst.install({ label: 'Red', target: { kind: 'userraw' }, files: [{ path: 'images/weapon_camo_red_tiger.iwi', bytes: mine }] });
    expect(res.verified).toBe(true);
    expect(sha256(new Uint8Array(readFileSync(target)))).toBe(sha256(mine));
    expect(res.record.files[0].backupPath).toBeTruthy();
    expect(existsSync(res.record.files[0].backupPath!)).toBe(true);

    // a second install over our own file must not back up our file, but keep the original backup
    const mine2 = iwi([0, 200, 0]);
    const res2 = await inst.install({ label: 'Green', target: { kind: 'userraw' }, files: [{ path: 'images/weapon_camo_red_tiger.iwi', bytes: mine2 }] });
    expect(res2.record.files[0].backupPath).toBe(res.record.files[0].backupPath);
    expect((await inst.status()).length).toBe(1);

    const msgs = await inst.uninstall(res2.record.id);
    expect(msgs.join(' ')).toMatch(/Restored/);
    expect(sha256(new Uint8Array(readFileSync(target)))).toBe(sha256(foreign));
    expect((await inst.status()).length).toBe(0);
  });

  it('removes files it created when nothing was replaced', async () => {
    const inst = new Installer(game, data);
    const res = await inst.install({ label: 'x', target: { kind: 'userraw' }, files: [{ path: 'images/weapon_camo_arctic.iwi', bytes: iwi([9, 9, 9]) }] });
    const p = res.record.files[0].absPath;
    expect(existsSync(p)).toBe(true);
    await inst.uninstall(res.record.id);
    expect(existsSync(p)).toBe(false);
  });

  it('detects tampering and refuses invalid payloads', async () => {
    const inst = new Installer(game, data);
    const res = await inst.install({ label: 'x', target: { kind: 'userraw' }, files: [{ path: 'images/weapon_camo_desert.iwi', bytes: iwi([1, 1, 1]) }] });
    writeFileSync(res.record.files[0].absPath, iwi([2, 2, 2]));
    expect((await inst.status())[0].files[0].state).toBe('modified');
    await expect(inst.install({ label: 'bad', target: { kind: 'userraw' }, files: [{ path: '../evil.iwi', bytes: iwi([1, 1, 1]) }] })).rejects.toThrow();
    await expect(inst.install({ label: 'bad', target: { kind: 'userraw' }, files: [{ path: 'images/a.iwi', bytes: new Uint8Array([1, 2, 3]) }] })).rejects.toThrow(/valid IWI/);
    await expect(inst.install({ label: 'bad', target: { kind: 'userraw' }, files: [{ path: 'scripts/a.gsc', bytes: iwi([1, 1, 1]) }] })).rejects.toThrow(/images/);
  });
});

describe('installer (mod IWD target)', () => {
  it('builds a z_ IWD, merges installs and rebuilds on uninstall', async () => {
    const inst = new Installer(game, data);
    const a = await inst.install({ label: 'A', target: { kind: 'mod', mod: 'sesh' }, files: [{ path: 'images/weapon_camo_woodland.iwi', bytes: iwi([10, 20, 30]) }] });
    const b = await inst.install({ label: 'B', target: { kind: 'mod', mod: 'sesh' }, files: [{ path: 'images/weapon_camo_digital.iwi', bytes: iwi([40, 50, 60]) }] });
    expect(a.verified && b.verified).toBe(true);
    const iwdPath = join(game, 'mods', 'sesh', MOD_IWD_NAME);
    let z = await ZipFile.open(iwdPath);
    expect(z.has('images/weapon_camo_woodland.iwi') && z.has('images/weapon_camo_digital.iwi')).toBe(true);
    await inst.uninstall(a.record.id);
    z = await ZipFile.open(iwdPath);
    expect(z.has('images/weapon_camo_woodland.iwi')).toBe(false);
    expect(z.has('images/weapon_camo_digital.iwi')).toBe(true);
    await inst.uninstall(b.record.id);
    expect(existsSync(iwdPath)).toBe(false);
  });

  it('reports mod IWDs that override the same camo', async () => {
    writeFileSync(join(game, 'mods', 'sesh', 'server.iwd'), buildZip({ 'images/weapon_camo_red_tiger.iwi': iwi([1, 1, 1]) }));
    const inst = new Installer(game, data);
    const c = await inst.conflicts(['images/weapon_camo_red_tiger.iwi'], { kind: 'userraw' });
    expect(c[0].locations[0]).toMatch(/server\.iwd/);
    expect(c[0].note).toMatch(/wins over userraw/);
  });

  it('rejects unsafe mod names', async () => {
    const inst = new Installer(game, data);
    await expect(inst.install({ label: 'x', target: { kind: 'mod', mod: '../x' }, files: [{ path: 'images/a.iwi', bytes: iwi([1, 1, 1]) }] })).rejects.toThrow(/mod folder/);
  });
});
