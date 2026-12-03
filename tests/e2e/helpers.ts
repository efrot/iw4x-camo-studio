import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const ROOT = resolve(__dirname, '../..');
export const SHOTS = join(ROOT, 'docs', 'screenshots');
mkdirSync(SHOTS, { recursive: true });

export interface Launched {
  app: ElectronApplication;
  page: Page;
  userData: string;
  errors: string[];
}

/** Launches the built app with its own user-data folder so tests never touch real settings. */
export async function launch(userData = mkdtempSync(join(tmpdir(), 'iw4cs-e2e-'))): Promise<Launched> {
  const app = await electron.launch({
    // launching the project folder (package.json → out/main) gives the app its real name and version
    args: [ROOT],
    env: { ...process.env, IW4CS_USER_DATA: userData, ELECTRON_RENDERER_URL: '' },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.setViewportSize({ width: 1600, height: 960 }).catch(() => undefined);
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userData, errors };
}

/** Makes the next native save dialog return `path` (dialogs cannot be driven by Playwright). */
export async function stubSave(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog;
  }, path);
}

/** Makes the next native open / folder dialog return `paths`. */
export async function stubOpen(app: ElectronApplication, paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog;
  }, paths);
}

/** Closes the app even with unsaved documents (skips the "unsaved changes" prompt). */
export async function closeApp(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => undefined);
  await app.close().catch(() => undefined);
}

export async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
