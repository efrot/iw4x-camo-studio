/**
 * With the real MW2 / IW4x installation (read-only): setup wizard → weapon database → library →
 * camo slot on a real view model → generated camo → export plan against the original images →
 * weapon texture (skin) document. Skipped when the game or OpenAssetTools is not present.
 * Nothing is installed into the real game folder.
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, closeApp, launch, shot, stubSave, type Launched } from './helpers';

const GAME_DIR = process.env.IW4X_GAME_DIR ?? 'C:/SteamLibrary/steamapps/common/Call of Duty Modern Warfare 2';
const HAS_GAME = existsSync(join(GAME_DIR, 'main', 'iw_07.iwd')) && existsSync(join(GAME_DIR, 'Unlinker.exe'));

test.describe.configure({ mode: 'serial' });
test.skip(!HAS_GAME, 'needs the game installation and Unlinker.exe');

let L: Launched;

test.beforeAll(async () => {
  // keep the extraction cache between runs, but start setup from scratch
  const userData = join(ROOT, '.e2e-userdata', 'game');
  mkdirSync(userData, { recursive: true });
  for (const f of ['settings.json', 'autosave', 'index.json']) rmSync(join(userData, f), { recursive: true, force: true });
  L = await launch(userData);
});
test.afterAll(async () => {
  if (L) await closeApp(L.app);
});

test('setup finds the game and builds the weapon database', async () => {
  test.setTimeout(15 * 60_000);
  const { page } = L;
  await page.getByTestId('setup-next').click();
  const use = page.getByRole('button', { name: 'Use this folder' });
  await expect(use).toBeEnabled({ timeout: 60_000 });
  await shot(page, '20-setup-game-found');
  await use.click();
  await expect(page.getByText('Unlinker.exe', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByTestId('build-index').click();
  await page.waitForTimeout(1500);
  await shot(page, '21-setup-indexing');
  await expect(page.getByRole('heading', { name: 'Ready' })).toBeVisible({ timeout: 14 * 60_000 });
  await shot(page, '22-setup-ready');
  await page.getByRole('button', { name: 'Open the weapon library' }).click();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('weapon-m4')).toBeVisible();
  await page.waitForTimeout(2500); // thumbnails
  await shot(page, '23-weapon-library');
});

test('a real weapon opens with its camo slots', async () => {
  const { page } = L;
  await page.getByTestId('weapon-search').fill('m4');
  await page.getByTestId('weapon-m4').click();
  await expect(page.getByTestId('weapon-drawer')).toBeVisible();
  await page.getByTestId('slot-red_tiger').click();
  await page.waitForTimeout(800);
  await shot(page, '24-weapon-drawer');
  await page.getByTestId('new-camo').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('viewport-model-label')).not.toContainText(/generic/i, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await shot(page, '25-editor-real-model');
});

test('attachments show as the game weapon files define them', async () => {
  const { page } = L;
  const att = page.getByTestId('attachments');
  await expect(att).toContainText('No attachments');
  await att.click();
  await page.getByRole('menuitem', { name: 'ACOG Scope' }).click();
  await att.click();
  await page.getByRole('menuitem', { name: 'Silencer' }).click();
  await expect(att).toContainText('ACOG Scope + Silencer');
  await page.waitForTimeout(800);
  await shot(page, '25b-attachments-acog-silencer');
  await att.click();
  await page.getByRole('menuitem', { name: /Base weapon/ }).click();
  await expect(att).toContainText('No attachments');
});

test('a generated camo shows on the real model and compares with the original', async () => {
  const { page } = L;
  await page.getByRole('tab', { name: /Generat/ }).click();
  await page.getByTestId('style-digital').click();
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('layers-panel').getByText(/Digital/).first()).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, '26-real-model-generated');
  await page.getByRole('button', { name: /Compare original/ }).click();
  await page.waitForTimeout(1200);
  await shot(page, '27-compare');
  await page.getByRole('button', { name: /Compare original/ }).click();
});

test('beginner workspace and showcase render', async () => {
  const { app, page } = L;
  await page.getByRole('button', { name: 'Beginner' }).click();
  await expect(page.getByTestId('beginner-panel')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '30-beginner-workspace');
  await page.getByRole('button', { name: 'Advanced' }).click();
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByTestId('showcase-dialog')).toBeVisible();
  const png = join(mkdtempSync(join(tmpdir(), 'iw4cs-render-')), 'render.png');
  await stubSave(app, png);
  await page.getByTestId('render-png').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'Render saved' })).toBeVisible();
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG');
  await shot(page, '31-showcase');
  await page.keyboard.press('Escape');
});

test('the export plan matches the original game image', async () => {
  const { page } = L;
  await page.getByTestId('open-export').click();
  const dlg = page.getByTestId('export-dialog');
  await expect(dlg).toContainText('replaces game image');
  await expect(dlg.locator('input[aria-label="Game image name"]').first()).toHaveValue('weapon_camo_red_tiger');
  await expect(dlg).toContainText('Original: 128×128 DXT1');
  await shot(page, '28-export-real');
  await page.keyboard.press('Escape');
});

test('a weapon texture opens with its camo mask', async () => {
  const { page } = L;
  await page.keyboard.press('Control+H');
  await page.getByTestId('weapon-search').fill('intervention');
  await page.getByTestId('weapon-cheytac').click();
  await page.getByTestId('new-skin').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('viewport-model-label')).not.toContainText(/generic/i, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await shot(page, '29-skin-real');
});

test('no renderer errors were logged', async () => {
  expect(L.errors.filter((e) => !/Autofill|DevTools/.test(e))).toEqual([]);
});
