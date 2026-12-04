/** Save / open / import / autosave / recovery actions. */
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import type { DocSession } from './session';
import { projectBytes } from './exporter';
import { openProject } from './docs';
import { importFiles, type IncomingFile } from './importers';

const safeStem = (s: string) => s.replace(/[^A-Za-z0-9 _\-]+/g, '_').trim().slice(0, 80) || 'camo';

export const IMPORT_FILTERS = [
  { name: 'All supported', extensions: ['iw4camo', 'iw4camopack', 'psd', 'psb', 'ora', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tga', 'tif', 'tiff', 'svg', 'dds', 'iwi', 'zip', 'iwd', 'glb', 'gltf', 'obj', 'fbx', 'xmodel_export'] },
  { name: 'Projects and packs', extensions: ['iw4camo', 'iw4camopack'] },
  { name: 'Layered images', extensions: ['psd', 'psb', 'ora'] },
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tga', 'tif', 'tiff', 'svg', 'dds', 'iwi'] },
  { name: 'Archives', extensions: ['zip', 'iwd'] },
  { name: '3D models', extensions: ['glb', 'gltf', 'obj', 'fbx', 'xmodel_export'] },
];

export async function saveSession(s: DocSession, saveAs = false): Promise<boolean> {
  const app = useApp.getState();
  if (s.inStroke) return false;
  try {
    app.setProgress({ task: 'save', stage: `Saving ${s.doc.name}`, progress: -1 });
    const bytes = await projectBytes(s, app.appVersion);
    let path: string | null = null;
    if (!saveAs && s.filePath && /\.iw4camo$/i.test(s.filePath)) {
      await api.files.writeGranted(s.filePath, bytes);
      path = s.filePath;
    } else {
      path = await api.files.save({ title: 'Save project', defaultName: `${safeStem(s.doc.name)}.iw4camo`, filters: [{ name: 'IW4X Camo Studio project', extensions: ['iw4camo'] }], bytes });
    }
    if (!path) return false;
    s.filePath = path;
    s.dirty = false;
    s.emit('meta');
    useDocs.getState().bump();
    await api.history.push(path, bytes).catch(() => undefined);
    await api.autosave.clear(s.id).catch(() => undefined);
    const st = useApp.getState();
    void st.updateSettings({ recentProjects: [path, ...st.settings.recentProjects.filter((x) => x !== path)].slice(0, 15) });
    app.toast('ok', 'Saved', path);
    return true;
  } catch (err) {
    app.toast('err', 'Save failed', errorMessage(err));
    return false;
  } finally {
    app.setProgress(null);
  }
}

export async function openDialog(): Promise<void> {
  const files = await api.files.open({ title: 'Open', filters: IMPORT_FILTERS, multi: true });
  await importFiles(files.map((f) => ({ name: f.name, bytes: f.bytes, path: f.path })), { asLayer: false });
}

export async function importAsLayerDialog(): Promise<void> {
  const files = await api.files.open({ title: 'Place image as layer', filters: IMPORT_FILTERS.slice(2, 4), multi: true });
  await importFiles(files.map((f) => ({ name: f.name, bytes: f.bytes, path: f.path })), { asLayer: true });
}

export async function openRecent(path: string): Promise<void> {
  try {
    const f = await api.files.readGranted(path);
    openProject(f.bytes, f.path);
  } catch (err) {
    useApp.getState().toast('err', 'Could not open project', errorMessage(err));
    const st = useApp.getState();
    void st.updateSettings({ recentProjects: st.settings.recentProjects.filter((x) => x !== path) });
  }
}

/** Reads dropped File objects (path recorded so the original is never overwritten). */
export async function droppedFiles(list: FileList | File[]): Promise<IncomingFile[]> {
  const out: IncomingFile[] = [];
  for (const f of Array.from(list)) {
    let path: string | null = null;
    try {
      path = api.files.pathForDropped(f) || null;
    } catch {
      path = null;
    }
    out.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), path });
  }
  return out;
}

export async function closeSession(s: DocSession): Promise<void> {
  if (s.dirty && !(await useApp.getState().askConfirm(`Close “${s.doc.name}”?`, 'It has unsaved changes. An autosave copy is kept until you discard it in File → Recover.', 'Close without saving', true))) return;
  if (!s.dirty) await api.autosave.clear(s.id).catch(() => undefined);
  useDocs.getState().close(s.id);
}

// ------------------------------------------------------------------ autosave

const savedVersion = new WeakMap<DocSession, number>();
let timer: number | null = null;
let running = false;

export function startAutosave(): void {
  if (timer) window.clearInterval(timer);
  timer = window.setInterval(() => void autosaveNow(), 5000);
}

async function autosaveNow(): Promise<void> {
  if (running) return;
  const app = useApp.getState();
  const every = Math.max(15, app.settings.autosaveSeconds || 60) * 1000;
  running = true;
  try {
    for (const s of useDocs.getState().sessions) {
      if (!s.dirty || s.inStroke) continue;
      if (savedVersion.get(s) === s.version) continue;
      if (Date.now() - s.autosavedAt < every) continue;
      const v = s.version;
      try {
        const bytes = await projectBytes(s, app.appVersion);
        await api.autosave.write(s.id, s.doc.name, bytes);
        savedVersion.set(s, v);
        s.autosavedAt = Date.now();
      } catch {
        // autosave is best-effort; the next interval retries
      }
    }
  } finally {
    running = false;
  }
}

export async function checkRecovery(): Promise<void> {
  try {
    const list = await api.autosave.list();
    if (list.length) useApp.getState().openDialog('recovery', list);
  } catch {
    /* no autosaves */
  }
}
