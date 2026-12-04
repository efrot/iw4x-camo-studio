/**
 * With the real MW2 / IW4x installation (read-only): setup → weapon database → a camo slot on a real
 * view model → attachments → Advanced Studio generator and export plan → Quick Create on the real
 * model, then the scenarios that need the game's weapons:
 *   A  a beginner puts a design, team colours and a gamertag on the Intervention and shares it
 *   E  single parts of the weapon get their own colour
 *   C  a team brand kit with member names, adapted to several weapons
 *   B  a layered PSD template opens with the PSD assistant and is aimed at a weapon texture
 *   D  an IWD from a friend opens, and its IWI becomes an editable document
 * Skipped when the game or OpenAssetTools is not present. Nothing is written to the game folder:
 * installs are covered in no-game.spec.ts with a throwaway game folder.
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, closeApp, launch, shot, stubOpen, stubSave, type Launched } from './helpers';

const GAME_DIR = process.env.IW4X_GAME_DIR ?? 'C:/SteamLibrary/steamapps/common/Call of Duty Modern Warfare 2';
const HAS_GAME = existsSync(join(GAME_DIR, 'main', 'iw_07.iwd')) && existsSync(join(GAME_DIR, 'Unlinker.exe'));

test.describe.configure({ mode: 'serial' });
test.skip(!HAS_GAME, 'needs the game installation and Unlinker.exe');

let L: Launched;
const out = mkdtempSync(join(tmpdir(), 'iw4cs-game-out-'));

async function idle(page: Launched['page']) {
  await expect(page.getByTestId('busy')).toHaveCount(0, { timeout: 90_000 });
}
const docCount = (page: Launched['page']) => page.getByTestId('doc-tabs').getByRole('button', { name: 'Close document' }).count();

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
  await page.getByRole('button', { name: 'Start creating' }).click();
  await expect(page.getByTestId('start-page')).toBeVisible();
  await expect(page.getByTestId('game-status')).toContainText('Connected');
  await page.waitForTimeout(1500);
  await shot(page, '22b-start-page-game');
  await page.getByTestId('home-tab-weapons').click();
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

test('Advanced Studio: a generated camo on the real model, compared with the original', async () => {
  const { page } = L;
  await page.getByTestId('ws-advanced').click();
  await expect(page.getByTestId('canvas-2d')).toBeVisible();
  await page.getByRole('tab', { name: /Generat/ }).click();
  await page.getByTestId('style-digital').click();
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('layers-panel').getByText(/Digital/).first()).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, '26-real-model-generated');
  await page.getByRole('button', { name: /Compare original/ }).first().click();
  await page.waitForTimeout(1200);
  await shot(page, '27-compare');
  await page.getByRole('button', { name: /Compare original/ }).first().click();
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

test('Quick Create on the real model and a showcase render', async () => {
  const { app, page } = L;
  await page.getByTestId('ws-quick').click();
  await expect(page.getByTestId('category-rail')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '30-quick-create-real');
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByTestId('showcase-dialog')).toBeVisible();
  const png = join(out, 'render.png');
  await stubSave(app, png);
  await page.getByTestId('render-png').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'Render saved' })).toBeVisible();
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG');
  await shot(page, '31-showcase');
  await page.keyboard.press('Escape');
});

test('a weapon texture opens with its camo mask', async () => {
  const { page } = L;
  await page.keyboard.press('Control+H');
  await page.getByTestId('home-tab-weapons').click();
  await page.getByTestId('weapon-search').fill('intervention');
  await page.getByTestId('weapon-cheytac').click();
  await page.getByTestId('new-skin').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('viewport-model-label')).not.toContainText(/generic/i, { timeout: 60_000 });
  await page.waitForTimeout(2500);
  await shot(page, '29-skin-real');
});

test('scenario A: design, colours and gamertag on the Intervention, checked and shared', async () => {
  test.setTimeout(240_000);
  const { app, page } = L;
  await page.keyboard.press('Control+H');
  await expect(page.getByTestId('start-page')).toBeVisible();
  // the weapons used so far show up on the start page
  await expect(page.getByTestId('home-weapon-cheytac')).toBeVisible();
  await page.getByTestId('home-start').click();
  const qs = page.getByTestId('quick-start');
  await qs.getByTestId('qs-search').fill('intervention');
  await qs.getByTestId('qs-weapon-cheytac').click();
  await qs.getByTestId('qs-kind-skin').click();
  await qs.getByTestId('design-search').fill('red tiger');
  await qs.getByTestId('design-red-tiger-inspired').click();
  await expect(qs).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByTestId('ws-quick')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('viewport-model-label')).not.toContainText(/generic/i, { timeout: 60_000 });
  await expect(page.getByTestId('current-design')).toHaveText('Red Tiger-inspired');
  await idle(page);

  await page.getByTestId('cat-colors').click();
  await page.getByTestId('palette-gold').click();
  await idle(page);
  await page.getByTestId('cat-text').click();
  await page.getByTestId('text-input').fill('Ghost_117');
  await page.getByTestId('text-style-esports').click();
  await page.getByTestId('add-text').click();
  await expect(page.getByTestId('text-edit-content')).toHaveValue('GHOST_117');
  await page.waitForTimeout(2000);
  await shot(page, '60-intervention-quick');

  await page.getByTestId('open-export-hub').click();
  const verdict = page.getByTestId('compat-verdict');
  await expect(verdict).not.toHaveText('Checking…', { timeout: 60_000 });
  await expect(verdict).not.toHaveText('Cannot install yet');
  await expect(page.getByTestId('compat')).toContainText('weapon_cheytac_new_col.iwi');
  await expect(page.getByTestId('compat')).toContainText('game-ready');
  await shot(page, '61-export-hub-game');
  const pack = join(out, 'intervention.iw4camopack');
  await stubSave(app, pack);
  await page.getByTestId('intent-share').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'Ready to share' })).toBeVisible({ timeout: 60_000 });
  const zip = readFileSync(pack);
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  expect(zip.includes(Buffer.from('pack.json'))).toBe(true);
  expect(zip.includes(Buffer.from('images/weapon_cheytac_new_col.iwi'))).toBe(true);
  await page.keyboard.press('Escape');
});

test('scenario E: single parts get their own colour', async () => {
  const { page } = L;
  await page.getByTestId('cat-parts').click();
  const parts = page.getByTestId('parts-panel').locator('button[data-testid^="part-"]');
  await expect(parts.first()).toBeVisible({ timeout: 60_000 });
  expect(await parts.count()).toBeGreaterThan(1);
  await parts.first().click();
  await expect(page.getByTestId('part-editor')).toBeVisible();
  await page.getByTestId('apply-part-color').click();
  await idle(page);
  await expect(page.getByTestId('part-editor')).toContainText('Strength');
  await page.waitForTimeout(1500);
  await shot(page, '62-parts');
});

test('scenario C: a team brand kit with member names on several weapons', async () => {
  test.setTimeout(300_000);
  const { page } = L;
  const before = await docCount(page);
  await page.keyboard.press('Control+K');
  await page.keyboard.type('team brand kits');
  await page.keyboard.press('Enter');
  const kits = page.getByTestId('brand-kits');
  await expect(kits).toBeVisible();
  await kits.getByTestId('kit-name').fill('Night Owls');
  await kits.getByTestId('kit-members').fill('Ghost_117\nViper\nNova');
  await kits.getByTestId('kit-save').click();
  await expect(kits.getByTestId('kit-members-go')).toHaveText('Create 3');
  await shot(page, '63-brand-kit');
  // member versions of the open Intervention: its text is swapped for each name
  await kits.getByTestId('kit-members-go').click();
  await expect(kits).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(() => docCount(page)).toBe(before + 3);
  await page.getByTestId('ws-creative').click();
  await expect(page.getByTestId('layers-panel').getByTestId('layer-row').filter({ hasText: 'Text: NOVA' })).toHaveCount(1);
  await page.getByTestId('ws-quick').click();

  // the kit adapted to two more weapons
  await page.keyboard.press('Control+K');
  await page.keyboard.type('team brand kits');
  await page.keyboard.press('Enter');
  await expect(kits).toBeVisible();
  await kits.getByLabel('M4A1', { exact: true }).check();
  await kits.getByLabel('UMP45', { exact: true }).check();
  await kits.getByTestId('kit-weapons-go').click();
  await expect(kits).toHaveCount(0, { timeout: 240_000 });
  await expect.poll(() => docCount(page)).toBe(before + 5);
  await expect(page.getByTestId('toast-ok').filter({ hasText: '2 team weapons created' })).toBeVisible();
  await idle(page);
  await page.waitForTimeout(2000);
  await shot(page, '64-team-weapons');
});

test('scenario B: a layered PSD template opens with the PSD assistant', async () => {
  test.setTimeout(240_000);
  const { app, page } = L;
  // write a layered PSD of an Intervention texture, as a template from a friend would be
  await page.getByTestId('doc-tabs').getByText(/– Nova$/).click();
  await page.getByTestId('ws-advanced').click();
  await page.getByTestId('open-export').click();
  const psd = join(out, 'cheytac_template.psd');
  await stubSave(app, psd);
  await page.getByTestId('export-dialog').getByRole('button', { name: 'Layered PSD' }).click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'PSD saved' })).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.getByTestId('ws-quick').click();
  expect(readFileSync(psd).subarray(0, 4).toString()).toBe('8BPS');

  await stubOpen(app, [psd]);
  await page.keyboard.press('Control+O');
  const assistant = page.getByTestId('psd-assistant');
  await expect(assistant).toBeVisible({ timeout: 60_000 });
  // the name says cheytac, and a weapon texture is not square
  await expect(assistant).toContainText('Intervention');
  await expect(assistant.getByTestId('psd-kind-skin')).toHaveAttribute('aria-pressed', 'true');
  await expect(assistant.getByLabel('Texture')).toHaveValue('weapon_cheytac_new_col');
  await shot(page, '65-psd-assistant');
  await assistant.getByTestId('psd-apply').click();
  await expect(assistant.getByTestId('psd-applied')).toContainText('Weapon skin for the Intervention');
  await page.getByTestId('import-report').getByRole('button', { name: 'OK' }).click();
  await page.getByTestId('ws-creative').click();
  await expect(page.getByTestId('layers-panel').getByTestId('layer-row').filter({ hasText: /^Design:/ })).toHaveCount(1);
  await page.getByTestId('ws-quick').click();
});

test('scenario D: an IWD from a friend opens and its IWI becomes a document', async () => {
  const { app, page } = L;
  await page.getByTestId('ws-advanced').click();
  await page.getByTestId('open-export').click();
  const iwd = join(out, 'z_friend.iwd');
  await stubSave(app, iwd);
  await page.getByTestId('export-iwd').click();
  await expect(page.getByTestId('toast-ok').filter({ hasText: 'IWD saved' })).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.getByTestId('ws-quick').click();

  const before = await docCount(page);
  await stubOpen(app, [iwd]);
  await page.keyboard.press('Control+O');
  const report = page.getByTestId('import-report');
  await expect(report).toContainText('images/weapon_cheytac_new_col.iwi');
  await shot(page, '66-iwd-contents');
  await report.getByRole('button', { name: 'Open', exact: true }).first().click();
  await expect.poll(() => docCount(page), { timeout: 60_000 }).toBe(before + 1);
  await expect(report).toHaveCount(0);
});

test('no renderer errors were logged', async () => {
  expect(L.errors.filter((e) => !/Autofill|DevTools/.test(e))).toEqual([]);
});
