/**
 * Automatic updates from the GitHub releases of efrot/iw4x-camo-studio.
 *
 * Installed copies (NSIS setup) use electron-updater: it reads `latest.yml` from the newest
 * release, downloads the new installer over HTTPS, checks its SHA-512 against `latest.yml` and
 * installs it when the app quits (or right away when the user clicks "Restart and update").
 * Nothing is downloaded until the user agrees.
 *
 * The portable .exe cannot replace itself, so for it (and for development builds) the app only
 * checks the latest release version and offers a link to the download page.
 */
import { app, net, shell, type BrowserWindow } from 'electron';
import type { UpdateState } from '@shared/types';

const OWNER = 'efrot';
const REPO = 'iw4x-camo-studio';
export const RELEASES_URL = `https://github.com/${OWNER}/${REPO}/releases`;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

type ElectronUpdater = typeof import('electron-updater').autoUpdater;

/** Compares dotted versions (1.2.10 > 1.2.9); pre-release suffixes sort before the plain version. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.replace(/^v/i, '').split('-', 2);
    return { nums: core.split('.').map((n) => parseInt(n, 10) || 0), pre: pre ?? '' };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** Release notes from GitHub can be HTML or a list of notes; the UI shows plain text only. */
function plainNotes(notes: unknown): string {
  const text = Array.isArray(notes)
    ? notes.map((n) => (n && typeof n === 'object' && 'note' in n ? String((n as { note: unknown }).note ?? '') : '')).join('\n\n')
    : typeof notes === 'string' ? notes : '';
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d)>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 4000);
}

export class Updater {
  state: UpdateState;
  private updater: ElectronUpdater | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly getWindow: () => BrowserWindow | null) {
    const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
    this.state = {
      status: 'idle',
      currentVersion: app.getVersion(),
      mode: !app.isPackaged ? 'dev' : portable ? 'portable' : 'installed',
      releasesUrl: RELEASES_URL,
    };
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.getWindow()?.webContents.send('update:state', this.state);
  }

  private async installer(): Promise<ElectronUpdater | null> {
    if (this.state.mode !== 'installed') return null;
    if (this.updater) return this.updater;
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.logger = null;
    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking', error: undefined }));
    autoUpdater.on('update-available', (info) =>
      this.set({ status: 'available', latestVersion: info.version, releaseNotes: plainNotes(info.releaseNotes), releaseDate: info.releaseDate }));
    autoUpdater.on('update-not-available', (info) => this.set({ status: 'current', latestVersion: info.version, checkedAt: new Date().toISOString() }));
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', progress: Math.max(0, Math.min(1, p.percent / 100)), bytesPerSecond: p.bytesPerSecond }));
    autoUpdater.on('update-downloaded', (info) => this.set({ status: 'downloaded', latestVersion: info.version, progress: 1 }));
    autoUpdater.on('error', (err) => this.set({ status: 'error', error: friendlyError(err) }));
    this.updater = autoUpdater;
    return autoUpdater;
  }

  /** Checks GitHub for a newer release. Never downloads anything by itself. */
  async check(): Promise<UpdateState> {
    if (this.state.status === 'downloading' || this.state.status === 'downloaded') return this.state;
    const u = await this.installer();
    if (u) {
      try {
        await u.checkForUpdates();
        if (this.state.status === 'checking') this.set({ status: 'current', checkedAt: new Date().toISOString() });
      } catch (err) {
        this.set({ status: 'error', error: friendlyError(err) });
      }
      return this.state;
    }
    // portable and development builds: compare with the latest release on GitHub
    this.set({ status: 'checking', error: undefined });
    try {
      const res = await net.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'IW4X-Camo-Studio-updater' },
      });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const rel = (await res.json()) as { tag_name?: unknown; body?: unknown; published_at?: unknown; html_url?: unknown };
      const latest = typeof rel.tag_name === 'string' ? rel.tag_name.replace(/^v/i, '') : '';
      if (!/^\d+\.\d+\.\d+/.test(latest)) throw new Error('The latest release has no version number');
      const newer = compareVersions(latest, this.state.currentVersion) > 0;
      this.set({
        status: newer ? 'available' : 'current',
        latestVersion: latest,
        releaseNotes: plainNotes(rel.body),
        releaseDate: typeof rel.published_at === 'string' ? rel.published_at : undefined,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      this.set({ status: 'error', error: friendlyError(err) });
    }
    return this.state;
  }

  /** Installed copies: download the new installer (verified against latest.yml). Others: open the download page. */
  async download(): Promise<void> {
    const u = await this.installer();
    if (!u) {
      await shell.openExternal(`${RELEASES_URL}/latest`);
      return;
    }
    if (this.state.status !== 'available') return;
    this.set({ status: 'downloading', progress: 0 });
    try {
      await u.downloadUpdate();
    } catch (err) {
      this.set({ status: 'error', error: friendlyError(err) });
    }
  }

  /** Quits and runs the downloaded installer (the renderer has already asked about unsaved work). */
  install(): void {
    if (this.state.status !== 'downloaded' || !this.updater) return;
    // isSilent=false shows the installer's progress; isForceRunAfter=true restarts the app afterwards
    setImmediate(() => this.updater!.quitAndInstall(false, true));
  }

  openReleases(): void {
    void shell.openExternal(RELEASES_URL);
  }

  /** Background checks (first one shortly after start, then every few hours) while enabled. */
  schedule(enabled: boolean): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!enabled || this.state.mode === 'dev' || process.env.IW4CS_NO_UPDATE_CHECK) return;
    setTimeout(() => void this.check(), 8000).unref?.();
    this.timer = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }
}

function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|net::ERR|getaddrinfo|network/i.test(msg)) return 'Could not reach GitHub. Check your internet connection and try again.';
  if (/404|latest\.yml/i.test(msg)) return 'The newest release does not offer an automatic update yet. Download it from the releases page instead.';
  if (/sha512|checksum/i.test(msg)) return 'The downloaded update did not match its checksum and was discarded. Try again later.';
  return msg.split('\n')[0].slice(0, 300);
}
