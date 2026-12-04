/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Quick Create without a game installation (scenario H) on the stand-in rifle: design, colours,
 * text, logo with background removal, stickers, finishes, designer, mixer, preview, mode switching
 * without losing work (scenario G), plain-language commands, the export hub, interface size,
 * updates (no network) and crash recovery from autosave (scenario F).
 */
import { test, expect } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePng } from '../../src/shared/formats/png';
import { closeApp, launch, shot, stubOpen, type Launched } from './helpers';

test.describe.configure({ mode: 'serial' });

let L: Launched;
const userData = mkdtempSync(join(tmpdir(), 'iw4cs-e2e-quick-'));
const files = mkdtempSync(join(tmpdir(), 'iw4cs-quick-files-'));

/** A logo on a white background: orange disc and a dark bar, so background removal has work to do. */
function logoPng(): string {
  const W = 240, H = 160;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if ((x - 80) ** 2 + (y - 80) ** 2 < 50 ** 2) { data[i] = 255; data[i + 1] = 122; data[i + 2] = 26; }
      else if (x > 140 && x < 220 && y > 60 && y < 100) { data[i] = 20; data[i + 1] = 20; data[i + 2] = 24; }
    }
  const p = join(files, 'team-logo.png');
  writeFileSync(p, encodePng({ width: W, height: H, data } as Parameters<typeof encodePng>[0]));
  return p;
}

async function idle(page: Launched['page']) {
  await expect(page.getByTestId('busy')).toHaveCount(0, { timeout: 60_000 });
}

test.beforeAll(async () => {
  L = await launch(userData);
});
test.afterAll(async () => {
  if (L) await closeApp(L.app);
});

test('first launch shows the start page', async () => {
  const { page } = L;
  await page.getByTestId('skip-setup').click();
  await expect(page.getByTestId('start-page')).toBeVisible();
  await expect(page.getByTestId('home-design-red-tiger-inspired')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '40-start-page');
});

test('Quick Start puts a design on the stand-in rifle in Quick Create', async () => {
  const { page } = L;
  await page.getByTestId('home-start').click();
  const qs = page.getByTestId('quick-start');
  await expect(qs).toBeVisible();
  await qs.getByTestId('design-search').fill('red tiger');
  await shot(page, '41-quick-start');
  await qs.getByTestId('design-red-tiger-inspired').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('ws-quick')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('category-rail')).toBeVisible();
  await expect(page.getByTestId('current-design')).toHaveText('Red Tiger-inspired');
  await idle(page);
  await page.waitForTimeout(1500);
  await shot(page, '42-quick-create');
});

test('the tour rings each control and moves on when it is clicked', async () => {
  const { page } = L;
  await expect(page.getByTestId('tour-offer')).toBeVisible();
  await page.getByTestId('tour-start').click();
  const card = page.getByTestId('tour-card');
  await expect(card).toContainText('1 / 7');
  await shot(page, '42b-tour');
  await page.getByTestId('tour-next').click();
  await expect(card).toContainText('Pick a design');
  // an interactive step: clicking the ringed control is the same as Next
  await page.getByTestId('cat-design').click();
  await expect(card).toContainText('Make it yours');
  await page.getByTestId('tour-skip').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page.getByTestId('tour-offer')).toHaveCount(0);
});

test('colours: a curated palette recolours the design', async () => {
  const { page } = L;
  await page.getByTestId('cat-colors').click();
  const sw = page.getByTestId('design-swatch').nth(1).locator('input').first();
  const before = await sw.inputValue();
  await page.getByTestId('palette-gold').click();
  await idle(page);
  await expect.poll(() => sw.inputValue()).not.toBe(before);
  await page.waitForTimeout(800);
  await shot(page, '43-colors');
});

test('text: a gamertag in a style preset', async () => {
  const { page } = L;
  await page.getByTestId('cat-text').click();
  await page.getByTestId('text-input').fill('Ghost_117');
  await page.getByTestId('text-style-esports').click();
  await page.getByTestId('add-text').click();
  await expect(page.getByTestId('text-editor')).toBeVisible();
  await expect(page.getByTestId('text-edit-content')).toHaveValue('GHOST_117');
  await page.waitForTimeout(800);
  await shot(page, '44-text');
});

test('graphics: a logo with its background removed, and a sticker', async () => {
  const { app, page } = L;
  await page.getByTestId('cat-graphics').click();
  await stubOpen(app, [logoPng()]);
  await page.getByTestId('upload-logo').click();
  await expect(page.getByTestId('logo-cleanup')).toContainText('Background removed');
  await shot(page, '45-logo-cleanup');
  await page.getByTestId('place-logo').click();
  await expect(page.getByTestId('graphic-editor')).toBeVisible();
  await page.getByTestId('sticker-skull').click();
  await idle(page);
  await expect(page.getByTestId('graphics-panel').getByText('Skull', { exact: true })).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '46-graphics');
});

test('finish: worn paint is baked into the texture; shine needs a skin', async () => {
  const { page } = L;
  await page.getByTestId('cat-finish').click();
  await expect(page.getByTestId('finish-glossy')).toContainText('Skins only');
  await page.getByTestId('finish-worn').getByText('Worn paint').click();
  await idle(page);
  await expect(page.getByTestId('finish-worn')).toContainText('Amount');
  await page.waitForTimeout(800);
  await shot(page, '47-finish');
});

test('smart designer suggests eight ideas and applies one', async () => {
  const { page } = L;
  await page.getByTestId('cat-design').click();
  await page.getByTestId('open-designer').click();
  await expect(page.getByTestId('designer-ideas').locator('button')).toHaveCount(8);
  await page.waitForTimeout(1500);
  await shot(page, '48-designer');
  const name = (await page.getByTestId('idea-2').innerText()).trim();
  await page.getByTestId('idea-2').click();
  await idle(page);
  await expect(page.getByTestId('current-design')).toHaveText(name);
});

test('mixer layers a second design over the current one', async () => {
  const { page } = L;
  await page.getByTestId('open-mixer').click();
  const mixer = page.getByTestId('mixer-dialog');
  await mixer.getByTestId('design-search').fill('hex');
  await mixer.locator('[data-testid^="design-"]').filter({ hasText: /hex/i }).first().click();
  await expect(page.getByTestId('mix-apply')).toBeEnabled();
  await page.waitForTimeout(1000);
  await shot(page, '49-mixer');
  await page.getByTestId('mix-apply').click();
  await idle(page);
  await expect(page.getByTestId('current-design')).toContainText('×');
});

test('surprise me changes the design and can be undone', async () => {
  const { page } = L;
  const before = await page.getByTestId('current-design').innerText();
  await page.getByTestId('surprise-me').click();
  await idle(page);
  await expect.poll(() => page.getByTestId('current-design').innerText()).not.toBe(before);
  await page.keyboard.press('Control+Z');
  await expect(page.getByTestId('current-design')).toHaveText(before);
});

test('preview: camera angles and first person', async () => {
  const { page } = L;
  await page.getByTestId('cat-preview').click();
  await page.getByTestId('camera-hero').click();
  await page.waitForTimeout(600);
  await shot(page, '50-preview');
  await page.getByTestId('preview-first-person').click();
  await page.waitForTimeout(500);
  await page.getByTestId('preview-first-person').click();
});

test('the tile check finds no seam in a library design, and a reference image gives colours', async () => {
  const { app, page } = L;
  await page.getByTestId('tile-check-run').click();
  await expect(page.getByTestId('tile-verdict')).toContainText('Repeats cleanly');
  await shot(page, '50b-tile-check');

  await page.getByTestId('cat-colors').click();
  await stubOpen(app, [logoPng()]);
  await page.getByTestId('open-reference').click();
  const ref = page.getByTestId('reference-window');
  await expect(ref).toBeVisible();
  await ref.getByTestId('reference-image').click({ position: { x: 40, y: 50 } });
  await expect(ref.getByTestId('reference-picked')).toContainText('#');
  const sw = page.getByTestId('design-swatch').nth(1).locator('input').first();
  const before = await sw.inputValue();
  await ref.getByTestId('reference-use-colors').click();
  await idle(page);
  await expect.poll(() => sw.inputValue()).not.toBe(before);
  await shot(page, '50c-reference');
  await ref.getByRole('button', { name: 'Close the reference' }).click();
  await expect(ref).toHaveCount(0);
});

test('switching modes never loses or flattens work (scenario G)', async () => {
  const { page } = L;
  await page.getByTestId('ws-creative').click();
  const rows = page.getByTestId('layers-panel').getByTestId('layer-row');
  await expect(rows.filter({ hasText: /^Design:/ })).toHaveCount(1);
  await expect(rows.filter({ hasText: /Decal: team-logo/ })).toHaveCount(1);
  const n = await rows.count();
  await page.waitForTimeout(500);
  await shot(page, '51-creative-studio');
  await page.getByTestId('ws-advanced').click();
  await page.getByRole('tab', { name: 'History' }).click();
  const steps = await page.getByTestId('history-panel').locator('button').count();
  await page.getByRole('tab', { name: 'Layers' }).click();
  await shot(page, '52-advanced-studio');
  await page.getByTestId('ws-quick').click();
  await expect(page.getByTestId('category-rail')).toBeVisible();
  await page.getByTestId('ws-creative').click();
  await expect(rows).toHaveCount(n);
  await page.getByTestId('ws-advanced').click();
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('history-panel').locator('button')).toHaveCount(steps);
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.getByTestId('ws-quick').click();
});

test('the command palette understands plain words', async () => {
  const { page } = L;
  await page.keyboard.press('Control+K');
  await page.keyboard.type('make shiny');
  await expect(page.getByTestId('palette').locator('[data-i="0"]')).toHaveAttribute('data-testid', 'palette-item-create.shiny');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast-info').filter({ hasText: 'needs a weapon skin' })).toBeVisible();
  await page.keyboard.press('Control+K');
  await page.keyboard.type('put camo in game');
  await expect(page.getByTestId('palette').locator('[data-i="0"]')).toHaveAttribute('data-testid', 'palette-item-game.put');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('export-hub')).toBeVisible();
  await expect(page.getByTestId('compat-verdict')).toHaveText('Cannot install yet');
  await expect(page.getByTestId('compat')).toContainText('No game folder set');
  await shot(page, '53-export-hub-no-game');
  await page.keyboard.press('Escape');
});

test('interface size follows Ctrl+= and Ctrl+0', async () => {
  const { app, page } = L;
  const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  await page.keyboard.press('Control+=');
  await expect.poll(zoom).toBeCloseTo(1.1, 2);
  await page.keyboard.press('Control+0');
  await expect.poll(zoom).toBeCloseTo(1, 2);
});

test('settings show the update section without contacting the network', async () => {
  const { page } = L;
  await page.keyboard.press('Control+,');
  // shortest autosave interval, so the crash test below does not wait a minute
  const every = page.getByRole('textbox', { name: 'Autosave every' });
  await every.fill('15');
  await every.press('Enter');
  await page.getByRole('tab', { name: 'Updates' }).click();
  await expect(page.getByTestId('updates-section')).toContainText('Development build');
  await expect(page.getByTestId('update-status')).toHaveText('Not checked yet.');
  await shot(page, '54-updates');
  await page.keyboard.press('Escape');
});

test('the editor and the start page fit a 1280×720 window', async () => {
  const { page } = L;
  // 1280×720 is also what a 4K screen shows at 300 % Windows scaling, or 1920×1080 at 150 % interface size
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(500);
  // lists the outermost elements that stick out of the window (none expected)
  const overflow = () => page.evaluate(() => {
    const over = [...document.querySelectorAll<HTMLElement>('body *')].filter((e) => {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || (r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1)) return false;
      // clipped by a scrolling or hidden-overflow ancestor: not visible outside the window
      for (let a = e.parentElement; a; a = a.parentElement) {
        const st = getComputedStyle(a);
        if (/(auto|scroll|hidden)/.test(st.overflow + st.overflowX + st.overflowY)) { const ar = a.getBoundingClientRect(); if (ar.right <= window.innerWidth + 1 && ar.bottom <= window.innerHeight + 1) return false; }
      }
      return true;
    });
    return over.filter((e) => !over.some((o) => o !== e && o.contains(e))).map((e) => { const r = e.getBoundingClientRect(); return `${e.dataset.testid ?? e.tagName} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`; });
  });
  expect(await overflow()).toEqual([]);
  await expect(page.getByTestId('open-export-hub')).toBeInViewport();
  await expect(page.getByTestId('category-rail')).toBeInViewport();
  await expect(page.getByTestId('cat-preview')).toBeInViewport();
  await shot(page, '56-quick-1280x720');
  await page.keyboard.press('Control+H');
  await expect(page.getByTestId('start-page')).toBeVisible();
  expect(await overflow()).toEqual([]);
  await expect(page.getByTestId('home-start')).toBeInViewport();
  await shot(page, '57-start-1280x720');
  await page.setViewportSize({ width: 1600, height: 960 });
});

test('unsaved work comes back after a crash (scenario F)', async () => {
  test.setTimeout(180_000);
  // autosave is now every 15 s (set above); wait one full interval plus the 5 s check
  await L.page.waitForTimeout(22_000);
  await closeApp(L.app);
  L = await launch(userData);
  const { page } = L;
  await expect(page.getByTestId('recovery-dialog')).toBeVisible({ timeout: 30_000 });
  await shot(page, '55-recovery');
  await page.getByTestId('recovery-dialog').getByRole('button', { name: 'Restore' }).first().click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await page.getByTestId('ws-creative').click();
  const rows = page.getByTestId('layers-panel').getByTestId('layer-row');
  await expect(rows.filter({ hasText: /^Design:/ })).toHaveCount(1);
  await expect(rows.filter({ hasText: /Text: Ghost_117/ })).toHaveCount(1);
});

test('no renderer errors were logged', async () => {
  expect(L.errors.filter((e) => !/Autofill|DevTools/.test(e))).toEqual([]);
});
