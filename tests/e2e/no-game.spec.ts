/** First launch without a game install: setup → library → generic camo → edit → export → save → reopen. */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeApp, launch, shot, stubOpen, stubSave, type Launched } from './helpers';

test.describe.configure({ mode: 'serial' });

let L: Launched;
const out = mkdtempSync(join(tmpdir(), 'iw4cs-out-'));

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
  await expect(page.getByTestId('no-game-banner')).toBeVisible();
  await shot(page, '02-home-no-game');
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
  const layerCount = await page.getByTestId('layers-panel').getByTestId('layer-row').count();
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
  // a minimal folder that passes validation; the real game is never written to by tests
  const fake = mkdtempSync(join(tmpdir(), 'iw4cs-fakegame-'));
  for (const d of ['main', 'zone/english', 'userraw/images']) mkdirSync(join(fake, d), { recursive: true });
  writeFileSync(join(fake, 'iw4x.exe'), '');
  writeFileSync(join(fake, 'main', 'iw_00.iwd'), '');
  writeFileSync(join(fake, 'zone', 'english', 'common_mp.ff'), '');
  // an existing custom image with the same name must be backed up and restored
  const existing = join(fake, 'userraw', 'images', 'weapon_camo_custom.iwi');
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
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('manager-dialog').getByRole('button', { name: 'Uninstall' }).click();
  await expect(page.getByTestId('manager-dialog')).toContainText('Nothing installed yet');
  expect(readFileSync(existing, 'utf8')).toBe('previous custom file');
  await page.keyboard.press('Escape');
});

test('no renderer errors were logged', async () => {
  expect(L.errors.filter((e) => !/Autofill|DevTools/.test(e))).toEqual([]);
});
