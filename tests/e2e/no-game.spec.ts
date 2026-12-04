/**
 * First launch without a game install: setup → library → generic camo → edit → export → save →
 * reopen, then installs into a throwaway game folder (never the real one): install manager, the
 * "Put it in the game" path and wardrobe profiles (scenario I), and a large project (scenario J).
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeApp, launch, shot, stubOpen, stubSave, type Launched } from './helpers';
import { PixelStore } from '../../src/shared/document/composite';
import { baseLayer, type BlendMode, type DocumentData, type GroupLayer, type Layer, type RasterLayer } from '../../src/shared/document/model';
import { exportPsd } from '../../src/shared/document/psd';

test.describe.configure({ mode: 'serial' });

let L: Launched;
const out = mkdtempSync(join(tmpdir(), 'iw4cs-out-'));
// a minimal folder that passes validation; the real game is never written to by tests
const fake = mkdtempSync(join(tmpdir(), 'iw4cs-fakegame-'));
const existing = join(fake, 'userraw', 'images', 'weapon_camo_custom.iwi');

test.beforeAll(async () => {
  L = await launch();
});
test.afterAll(async () => {
  if (L) await closeApp(L.app);
});

test('setup wizard appears on first launch and can be skipped', async () => {
  const { page } = L;
  await expect(page.getByTestId('setup-wizard')).toBeVisible();
  await shot(page, '01-setup-welcome');
  await page.getByTestId('skip-setup').click();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('start-page')).toBeVisible();
  await expect(page.getByTestId('game-status')).toContainText('Not connected');
  await shot(page, '02-home-no-game');
  await page.getByTestId('home-tab-weapons').click();
  await expect(page.getByTestId('no-game-banner')).toBeVisible();
});

test('a generic camo opens in the editor with a 3D preview', async () => {
  const { page } = L;
  await page.getByTestId('generic-camo').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.locator('canvas').first()).toBeVisible();
  await page.waitForTimeout(1200);
  await shot(page, '03-editor-generic');
});

test('generator creates editable layers', async () => {
  const { page } = L;
  // the generator and layer tools live in the Advanced Studio
  await page.getByTestId('ws-advanced').click();
  await page.getByRole('tab', { name: /Generat/ }).click();
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('layers-panel').getByText(/Woodland|Generated|pattern/i).first()).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '04-generator');
});

test('painting on the 2D canvas adds a history step', async () => {
  const { page } = L;
  // the generated group is active after generating; paint on the Paint layer
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.getByTestId('layer-row').filter({ hasText: /^Paint/ }).click();
  const canvas = page.getByTestId('canvas-2d');
  const box = (await canvas.boundingBox())!;
  await page.keyboard.press('b');
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.4);
  await page.mouse.down();
  for (let i = 0; i <= 10; i++) await page.mouse.move(box.x + box.width * (0.35 + i * 0.03), box.y + box.height * (0.4 + Math.sin(i / 2) * 0.05));
  await page.mouse.up();
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('history-panel').getByText('Brush').first()).toBeVisible();
  await shot(page, '05-paint');
});

test('command palette finds commands', async () => {
  const { page } = L;
  await page.keyboard.press('Control+K');
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.keyboard.type('export');
  await shot(page, '06-command-palette');
  await page.keyboard.press('Escape');
});

test('export writes a valid IWD with an IWI camo', async () => {
  const { app, page } = L;
  await page.getByTestId('open-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await expect(page.getByTestId('export-iwd')).toBeEnabled();
  await shot(page, '07-export-dialog');
  const iwd = join(out, 'z_test.iwd');
  await stubSave(app, iwd);
  await page.getByTestId('export-iwd').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'IWD saved' })).toBeVisible();
  const bytes = readFileSync(iwd);
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  expect(bytes.includes(Buffer.from('images/weapon_camo_custom.iwi'))).toBe(true);
  // IWI magic + version 8 inside the stored entry
  const at = bytes.indexOf(Buffer.from('IWi'));
  expect(at).toBeGreaterThan(0);
  expect(bytes[at + 3]).toBe(8);
  await page.keyboard.press('Escape');
});

test('saving and reopening a project keeps the layers', async () => {
  const { app, page } = L;
  const file = join(out, 'test.iw4camo');
  await stubSave(app, file);
  await page.keyboard.press('Control+S');
  await expect(page.getByTestId('toast-ok').filter({ hasText: /^Saved/ })).toBeVisible();
  expect(existsSync(file)).toBe(true);
  await page.getByRole('tab', { name: 'Layers' }).click();
  const layerCount = await page.getByTestId('layers-panel').getByTestId('layer-row').count();
  expect(layerCount).toBeGreaterThan(1);
  // close the document and reopen it from the recent list on the home screen
  await page.keyboard.press('Control+W');
  await expect(page.getByTestId('home')).toBeVisible();
  await page.getByTitle(file).click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('layers-panel').getByTestId('layer-row')).toHaveCount(layerCount);
  await shot(page, '08-reopened');
});

test('install backs up, verifies and uninstalls (in a throwaway game folder)', async () => {
  const { app, page } = L;
  for (const d of ['main', 'zone/english', 'userraw/images']) mkdirSync(join(fake, d), { recursive: true });
  writeFileSync(join(fake, 'iw4x.exe'), '');
  writeFileSync(join(fake, 'main', 'iw_00.iwd'), '');
  writeFileSync(join(fake, 'zone', 'english', 'common_mp.ff'), '');
  // an existing custom image with the same name must be backed up and restored
  writeFileSync(existing, 'previous custom file');

  await page.keyboard.press('Control+,');
  await page.getByRole('tab', { name: 'Game & install' }).click();
  await stubOpen(app, [fake]);
  await page.getByRole('button', { name: 'Change…' }).first().click();
  await expect(page.getByTestId('toast-info').filter({ hasText: 'Game folder changed' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByTestId('open-install').click();
  await expect(page.getByTestId('install-dialog')).toBeVisible();
  await expect(page.getByTestId('do-install')).toBeEnabled();
  await shot(page, '09-install-dialog');
  await page.getByTestId('do-install').click();
  await expect(page.getByTestId('install-result')).toContainText('checksum matches');
  await shot(page, '10-install-result');
  const installed = readFileSync(existing);
  expect(installed.subarray(0, 3).toString()).toBe('IWi');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+K');
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.keyboard.type('installed camos');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('manager-dialog')).toContainText('intact');
  await shot(page, '11-installed-manager');
  await page.getByTestId('manager-dialog').getByRole('button', { name: 'Uninstall' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('manager-dialog')).toContainText('Nothing installed yet');
  expect(readFileSync(existing, 'utf8')).toBe('previous custom file');
  await page.keyboard.press('Escape');
});

test('scenario I: put it in the game, save a wardrobe profile, switch back to it', async () => {
  const { page } = L;
  await page.getByTestId('open-export-hub').click();
  const verdict = page.getByTestId('compat-verdict');
  await expect(verdict).not.toHaveText('Checking…', { timeout: 30_000 });
  // stand-in model and an unsaved change are warnings, not blockers
  await expect(verdict).toHaveText(/Ready|Attention needed/);
  await expect(page.getByTestId('compat')).toContainText('Game folder found');
  await shot(page, '70-export-hub-ready');
  await page.getByTestId('intent-play').click();
  await expect(page.getByTestId('install-dialog')).toBeVisible();
  await page.getByTestId('do-install').click();
  await expect(page.getByTestId('install-result')).toContainText('checksum matches');
  const worn = readFileSync(existing);
  expect(worn.subarray(0, 3).toString()).toBe('IWi');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+K');
  await page.keyboard.type('wardrobe');
  await page.keyboard.press('Enter');
  const wd = page.getByTestId('wardrobe-dialog');
  await expect(wd.getByTestId('wardrobe-item')).toHaveCount(1);
  await expect(wd.getByTestId('wardrobe-item')).toContainText('intact');
  await wd.getByTestId('wardrobe-save-profile').click();
  await page.getByTestId('text-prompt-input').fill('Clan night');
  await page.getByTestId('text-prompt-ok').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'Profile “Clan night” saved' })).toBeVisible();
  await shot(page, '71-wardrobe');

  // take it off: the earlier custom file comes back
  await wd.getByTestId('wardrobe-item').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId('confirm-prompt')).toContainText('Files it replaced are restored');
  await shot(page, '73-confirm-remove');
  await page.getByTestId('confirm-ok').click();
  await expect(wd.getByTestId('wardrobe-item')).toHaveCount(0);
  expect(readFileSync(existing, 'utf8')).toBe('previous custom file');

  // wear the profile again: the same bytes go back in
  await wd.getByRole('button', { name: 'Wear' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'Wearing “Clan night”' })).toBeVisible();
  await expect(wd.getByTestId('wardrobe-item')).toHaveCount(1);
  expect(Buffer.compare(readFileSync(existing), worn)).toBe(0);

  // and remove it, so the throwaway folder ends as it started
  await wd.getByTestId('wardrobe-item').getByRole('button', { name: 'Remove' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(wd.getByTestId('wardrobe-item')).toHaveCount(0);
  expect(readFileSync(existing, 'utf8')).toBe('previous custom file');
  await page.keyboard.press('Escape');
});

/** A layered PSD like a detailed weapon skin: 2048², 5 groups, 31 pixel layers (11 full size), masks, clipping, blend modes, 2 adjustments. */
function complexPsd(): { bytes: Uint8Array; pixelLayers: number } {
  const S = 2048;
  const store = new PixelStore();
  let n = 0;
  const raster = (name: string, x: number, y: number, w: number, h: number, extra: Partial<RasterLayer> = {}): RasterLayer => {
    const id = `px${n++}`;
    const d = new Uint8ClampedArray(w * h * 4);
    const fx = 0.004 + (n % 7) * 0.003, fy = 0.003 + (n % 5) * 0.004;
    for (let yy = 0; yy < h; yy++)
      for (let xx = 0; xx < w; xx++) {
        const v = Math.sin((xx + n * 37) * fx) * Math.cos((yy + n * 53) * fy);
        const i = (yy * w + xx) * 4;
        d[i] = 120 + 110 * v;
        d[i + 1] = 90 + 80 * Math.sin(v * 3 + n);
        d[i + 2] = 60 + 50 * Math.cos(v * 2 - n);
        d[i + 3] = v > -0.35 ? 255 : 0;
      }
    store.set(id, { width: w, height: h, data: d });
    return { ...baseLayer(name), type: 'raster', pixels: id, bounds: { x, y, w, h }, ...extra } as RasterLayer;
  };
  const maskFor = (x: number, y: number, w: number, h: number): RasterLayer['mask'] => {
    const id = `mk${n++}`;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = ((i % w) / w) * 255; d.set([v, v, v, 255], i * 4); }
    store.set(id, { width: w, height: h, data: d });
    return { pixels: id, bounds: { x, y, w, h }, defaultValue: 0, enabled: true, linked: true };
  };
  const blends: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'color-burn'];
  const groups: GroupLayer[] = ['Base camo', 'Stripes', 'Logos', 'Wear', 'Details'].map((g, gi) => ({
    ...baseLayer(g), type: 'group', blend: 'pass-through', collapsed: true,
    children: Array.from({ length: 6 }, (_, li) => {
      const full = li < 2;
      const w = full ? S : 256 + ((gi * 6 + li) * 173) % 1024, h = full ? S : 256 + ((gi * 6 + li) * 311) % 1024;
      const x = full ? 0 : ((gi * 6 + li) * 389) % (S - w), y = full ? 0 : ((gi * 6 + li) * 211) % (S - h);
      return raster(`${g} ${li + 1}`, x, y, w, h, {
        blend: blends[(gi + li) % blends.length], opacity: 0.55 + ((gi + li) % 4) * 0.15,
        mask: li === 3 ? maskFor(x, y, w, h) : undefined, clip: li === 5,
      });
    }),
  }) as GroupLayer);
  const doc: DocumentData = {
    id: 'complex', name: 'complex_skin', kind: 'skin', width: S, height: S,
    stacks: {
      color: [
        raster('Background', 0, 0, S, S),
        ...groups,
        { ...baseLayer('Warmer'), type: 'adjustment', adjustment: { kind: 'hueSaturation', hue: 12, saturation: 10, lightness: 0, colorize: false } } as Layer,
        { ...baseLayer('Contrast'), type: 'adjustment', adjustment: { kind: 'levels', inBlack: 10, inWhite: 240, gamma: 1.1, outBlack: 0, outWhite: 255 } } as Layer,
      ],
    },
    target: { weaponId: null, weaponName: null, camoSlot: null, image: null, specularImage: null }, guides: [],
    meta: { author: '', description: '', createdAt: '', modifiedAt: '', tags: [] },
  };
  return { bytes: exportPsd(doc, store).bytes, pixelLayers: 1 + groups.length * 6 };
}

test('scenario J: a complex layered PSD opens, takes several edits, saves and reopens intact', async () => {
  test.setTimeout(600_000);
  const { app, page } = L;
  const memMB = async () => Math.round((await app.evaluate(({ app: a }) => a.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0))) / 1024);
  // time from an edit until it is composited and drawn: commit is synchronous, compositing runs on
  // the next animation frame, the second frame is the one that shows it
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const timed = async (label: string, act: () => Promise<void>, times: Record<string, number>) => {
    // start each edit from a quiet editor, so late work of the previous edit is not counted here
    await page.waitForTimeout(1500);
    await settle();
    const t0 = Date.now();
    await act();
    await settle();
    times[label] = Date.now() - t0;
  };
  // autosave (its cost is the save time measured below) must not land inside an edit's timing
  await page.keyboard.press('Control+,');
  const every = page.getByRole('textbox', { name: 'Autosave every' });
  await every.fill('600');
  await every.press('Enter');
  await page.keyboard.press('Escape');

  const { bytes, pixelLayers } = complexPsd();
  const psd = join(out, 'complex_skin.psd');
  writeFileSync(psd, bytes);
  const memBefore = await memMB();
  await stubOpen(app, [psd]);
  let t = Date.now();
  await page.keyboard.press('Control+O');
  await expect(page.getByTestId('psd-assistant')).toBeVisible({ timeout: 120_000 });
  const openPsdMs = Date.now() - t;
  await page.getByTestId('import-report').getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('ws-advanced').click();
  await page.getByRole('tab', { name: 'Layers' }).click();
  const rows = page.getByTestId('layers-panel').getByTestId('layer-row');
  const byName = (name: string) => rows.filter({ has: page.getByTitle(name, { exact: true }) });
  await expect(byName('Wear')).toHaveCount(1);
  const memOpen = await memMB();

  const edits: Record<string, number> = {};
  const wear = byName('Wear');
  await wear.getByTitle('Wear', { exact: true }).click();
  await timed('hide a group', () => wear.getByRole('button', { name: 'Hide layer' }).click(), edits);
  await timed('show it again', () => wear.getByRole('button', { name: 'Show layer' }).click(), edits);
  await timed('move a group up', () => page.keyboard.press('Control+]'), edits);
  await timed('duplicate a group', () => page.keyboard.press('Control+J'), edits);
  await expect(byName('Wear copy')).toHaveCount(1);
  await timed('new layer', () => page.keyboard.press('Control+Shift+N'), edits);
  const canvas = page.getByTestId('canvas-2d');
  const box = (await canvas.boundingBox())!;
  await page.keyboard.press('b');
  await timed('brush stroke', async () => {
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await page.mouse.down();
    for (let i = 0; i <= 12; i++) await page.mouse.move(box.x + box.width * (0.3 + i * 0.03), box.y + box.height * (0.5 + Math.sin(i / 2) * 0.05));
    await page.mouse.up();
  }, edits);
  await timed('undo', () => page.keyboard.press('Control+Z'), edits);
  await timed('redo', () => page.keyboard.press('Control+Y'), edits);
  const memEdited = await memMB();
  const names = await rows.allTextContents();

  const file = join(out, 'complex.iw4camo');
  await stubSave(app, file);
  t = Date.now();
  await page.keyboard.press('Control+S');
  await expect(page.getByTestId('toast-ok').filter({ hasText: /^Saved/ }).last()).toBeVisible({ timeout: 300_000 });
  const saveMs = Date.now() - t;
  const fileMB = +(statSync(file).size / 1048576).toFixed(1);

  await page.keyboard.press('Control+W');
  await page.keyboard.press('Control+H');
  await expect(page.getByTestId('home')).toBeVisible();
  t = Date.now();
  await page.getByTitle(file).click();
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 120_000 });
  await page.getByTestId('ws-advanced').click();
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(rows).toHaveCount(names.length, { timeout: 120_000 });
  const reopenMs = Date.now() - t;
  // integrity: the same layers, in the same order, with the same names
  expect(await rows.allTextContents()).toEqual(names);
  await shot(page, '72-large-project');

  const perf = { size: '2048x2048', pixelLayers, openPsdMs, edits, saveMs, fileMB, reopenMs, memMB: { before: memBefore, opened: memOpen, edited: memEdited } };
  test.info().annotations.push({ type: 'performance', description: JSON.stringify(perf) });
  console.log('large project', JSON.stringify(perf));
  expect(saveMs).toBeLessThan(120_000);
  expect(reopenMs).toBeLessThan(120_000);
});

test('no renderer errors were logged', async () => {
  expect(L.errors.filter((e) => !/Autofill|DevTools/.test(e))).toEqual([]);
});
