/** Update status: a small banner when a new version is out, and the Updates section of Settings. */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { UpdateState } from '@shared/types';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import { saveSession } from '../engine/fileActions';
import { Button, Progress, Toggle } from '../ui/kit';
import { Icon } from '../ui/icons';

interface UpdateStore {
  state: UpdateState | null;
  dismissed: string | null;
  set(p: Partial<Omit<UpdateStore, 'set'>>): void;
}

export const useUpdate = create<UpdateStore>((set) => ({ state: null, dismissed: null, set: (p) => set(p) }));

/** Subscribes to update events from the main process (mounted once in App). */
export function useUpdateEvents(): void {
  useEffect(() => {
    void api.update.get().then((state) => useUpdate.getState().set({ state })).catch(() => undefined);
    return api.update.onState((state) => useUpdate.getState().set({ state }));
  }, []);
}

async function act(fn: () => Promise<unknown>, what: string): Promise<void> {
  try {
    await fn();
  } catch (err) {
    useApp.getState().toast('err', what, errorMessage(err));
  }
}

/** Saves unsaved projects first (closing with unsaved work is blocked), then restarts into the installer. */
async function restartToUpdate(): Promise<void> {
  for (const s of useDocs.getState().sessions) {
    if (!s.dirty) continue;
    useDocs.getState().setActive(s.id);
    if (!(await saveSession(s))) {
      useApp.getState().toast('warn', 'Update postponed', `Save or close “${s.doc.name}” first; the update installs after that.`);
      return;
    }
  }
  await act(() => api.update.install(), 'Could not restart');
}

function fmtBytes(n: number): string {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB/s` : `${Math.round(n / 1e3)} KB/s`;
}

/** Actions for the current state (shared by the banner and Settings). */
function UpdateActions({ st, compact }: { st: UpdateState; compact?: boolean }) {
  if (st.status === 'available')
    return st.mode === 'installed'
      ? <Button small={compact} variant="primary" icon="download" onClick={() => void act(() => api.update.download(), 'Download failed')} data-testid="update-download">Download update</Button>
      : <Button small={compact} variant="primary" icon="download" onClick={() => void act(() => api.update.download(), 'Could not open the download page')} data-testid="update-download">Get {st.latestVersion}</Button>;
  if (st.status === 'downloaded')
    return <Button small={compact} variant="primary" icon="refresh" onClick={() => void restartToUpdate()} data-testid="update-install">Restart and update</Button>;
  return null;
}

export function UpdateBanner() {
  const { state: st, dismissed, set } = useUpdate();
  if (!st || !['available', 'downloading', 'downloaded'].includes(st.status)) return null;
  if (dismissed === `${st.status}:${st.latestVersion}`) return null;
  return (
    <div className="flex items-center gap-3 border-b border-accent/40 bg-accent/10 px-3 py-1.5 text-[12px]" role="status" data-testid="update-banner">
      <Icon name="download" size={14} className="text-accent" />
      {st.status === 'available' && <span>Version {st.latestVersion} is available{st.mode === 'portable' ? ' (portable: download the new .exe)' : ''}.</span>}
      {st.status === 'downloading' && <span className="flex w-72 items-center gap-2">Downloading {st.latestVersion}… <Progress value={st.progress ?? 0} /></span>}
      {st.status === 'downloaded' && <span>Version {st.latestVersion} is ready. It installs when you restart (your work is saved first).</span>}
      <div className="flex-1" />
      <UpdateActions st={st} compact />
      <button className="text-mute hover:text-fg" onClick={() => useApp.getState().openDialog('settings', 'updates')}>What's new</button>
      <button className="text-dim hover:text-fg" aria-label="Hide" onClick={() => set({ dismissed: `${st.status}:${st.latestVersion}` })}><Icon name="close" size={12} /></button>
    </div>
  );
}

export function UpdatesSection() {
  const app = useApp();
  const st = useUpdate((u) => u.state);
  if (!st) return <div className="text-[12px] text-mute">Update status unavailable.</div>;
  const modeText = st.mode === 'installed' ? 'Installed copy: updates download and install inside the app.' : st.mode === 'portable' ? 'Portable copy: the app tells you about new versions and opens the download page; replace the .exe yourself.' : 'Development build: update checks only show the latest release.';
  return (
    <div className="space-y-3" data-testid="updates-section">
      <div className="flex items-center gap-2">
        <div className="flex-1">
          <div className="text-[13px] font-semibold">IW4X Camo Studio {st.currentVersion}</div>
          <div className="text-[11px] text-mute">{modeText}</div>
        </div>
        <Button small icon="refresh" disabled={st.status === 'checking' || st.status === 'downloading'} onClick={() => void act(() => api.update.check(), 'Update check failed')} data-testid="update-check">Check now</Button>
      </div>
      <div className="rounded-md border border-line bg-panel2 p-2 text-[12px]" data-testid="update-status">
        {st.status === 'idle' && 'Not checked yet.'}
        {st.status === 'checking' && 'Checking GitHub for a new version…'}
        {st.status === 'current' && <>You have the newest version.{st.checkedAt ? ` Checked ${new Date(st.checkedAt).toLocaleString()}.` : ''}</>}
        {st.status === 'available' && <>Version <b>{st.latestVersion}</b> is available{st.releaseDate ? ` (released ${new Date(st.releaseDate).toLocaleDateString()})` : ''}.</>}
        {st.status === 'downloading' && <Progress value={st.progress ?? 0} label={`Downloading ${st.latestVersion}${st.bytesPerSecond ? ` · ${fmtBytes(st.bytesPerSecond)}` : ''}`} />}
        {st.status === 'downloaded' && <>Version {st.latestVersion} is downloaded and verified. Restart to install it.</>}
        {st.status === 'error' && <span className="text-err">{st.error}</span>}
      </div>
      <UpdateActions st={st} />
      {st.releaseNotes && (st.status === 'available' || st.status === 'downloaded' || st.status === 'downloading') && (
        <div>
          <div className="mb-1 text-[11px] font-semibold text-mute">What's new in {st.latestVersion}</div>
          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-bg p-2 font-sans text-[11px] text-mute">{st.releaseNotes}</pre>
        </div>
      )}
      <Toggle label="Check for updates automatically" checked={app.settings.autoUpdate !== false} onChange={(v) => void app.updateSettings({ autoUpdate: v })} />
      <div className="text-[11px] text-dim">
        Checks the project's GitHub releases at start and every 6 hours. Nothing downloads without your click. Downloads are verified against the release checksum. Your projects and installed camos are not touched by updates.
      </div>
      <Button small variant="ghost" icon="link" onClick={() => void api.update.openReleases()}>All releases on GitHub</Button>
    </div>
  );
}
