/** Settings, shortcuts, recovery, version history, packs, batch operations, import reports, about. */
import { useEffect, useMemo, useState } from 'react';
import type { AutosaveEntry, InstallTarget } from '@shared/types';
import { newId } from '@shared/document/model';
import { loadProject, savePack, type LoadedPack } from '@shared/document/project';
import { defaultTarget } from '@shared/export/textures';
import { resizeRaster } from '@shared/image/raster';
import type { PsdReport } from '@shared/document/psd';
import { api, errorMessage } from '../lib/api';
import { WORKSPACES, useApp, useDocs } from '../state/app';
import type { DocSession } from '../engine/session';
import { COMMANDS, effectiveShortcut, eventToShortcut } from '../engine/commands';
import { openProject, openSession, createDocument } from '../engine/docs';
import { buildIwd, encodePlan, planExport, projectBytes } from '../engine/exporter';
import { compute } from '../engine/compute';
import { decodeImage } from '../engine/images';
import { archiveEntry, importFile, type ImportReportArg } from '../engine/importers';
import { targetLabel } from './ExportInstall';
import { Badge, Button, Empty, Kbd, Modal, Progress, Select, Slider, Tabs, Toggle, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import { UpdatesSection } from './Updates';
import { PsdAssistant } from './PsdAssistant';

const UI_SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5].map((v) => ({ value: String(v), label: `${Math.round(v * 100)}%${v === 1 ? ' (normal)' : ''}` }));

// ---------------------------------------------------------------- settings

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const st = app.settings;
  const [tab, setTab] = useState<'general' | 'game' | 'updates'>(() => (useApp.getState().dialogArg === 'updates' || useApp.getState().dialog === 'updates' ? 'updates' : 'general'));
  const [mods, setMods] = useState<string[]>([]);
  const [autosave, setAutosave] = useState(st.autosaveSeconds);
  useEffect(() => {
    void api.install.mods().then(setMods).catch(() => setMods([]));
  }, []);
  const changeGame = async () => {
    const d = await api.game.chooseDir();
    if (!d) return;
    const v = await api.game.validate(d);
    if (!v.ok) return app.toast('err', 'Not a usable game folder', v.errors.join(' '));
    await app.updateSettings({ gameDir: d });
    app.toast('info', 'Game folder changed', 'Rebuild the weapon database to use it.');
  };
  const chooseUnlinker = async () => {
    const p = await api.game.chooseUnlinker();
    if (p) await app.updateSettings({ unlinkerPath: p });
  };
  const tv = st.defaultInstallTarget.kind === 'userraw' ? 'userraw' : `mod:${st.defaultInstallTarget.mod}`;
  return (
    <Modal title="Settings" icon="gear" onClose={onClose} width={620} testId="settings-dialog" footer={<><Button variant="ghost" icon="keyboard" onClick={() => app.openDialog('shortcuts')}>Keyboard shortcuts…</Button><span className="flex-1" /><Button onClick={onClose}>Close</Button></>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'general', label: 'General' }, { id: 'game', label: 'Game & install' }, { id: 'updates', label: 'Updates' }]} className="-mx-4 -mt-4 mb-4 px-2" />
      {tab === 'general' && (
        <div className="space-y-3">
          <Slider label="Autosave every" value={autosave} min={15} max={600} step={15} unit="s" onChange={setAutosave} onCommit={(v) => void app.updateSettings({ autosaveSeconds: v })} />
          <div className="pl-26 text-[11px] text-dim">Autosaves are kept until you save the project and are offered for recovery after a crash.</div>
          <Toggle label="Offer the guided camo wizard on the home screen" checked={st.showWizardOnStart} onChange={(v) => void app.updateSettings({ showWizardOnStart: v })} />
          <Select label="Start in" value={app.workspace} onChange={(v) => app.setWorkspace(v)} options={WORKSPACES.map((w) => ({ value: w.id, label: w.label }))} />
          <Select label="Interface size" value={String(st.uiScale ?? 1)} onChange={(v) => void app.updateSettings({ uiScale: +v })} options={UI_SCALES} />
          <div className="pl-26 text-[11px] text-dim">Makes all text and buttons bigger or smaller (also Ctrl + / Ctrl − / Ctrl 0).</div>
          <div className="flex gap-2 pt-2">
            <Button small icon="folder" onClick={() => void api.game.openFolder('cache')}>Open cache folder</Button>
            <Button small variant="ghost" onClick={() => { localStorage.removeItem('iw4cs.layout'); app.setLayout({ left: 270, right: 320, split: 0.5, leftOpen: true, rightOpen: true }); }}>Reset panel layout</Button>
          </div>
        </div>
      )}
      {tab === 'updates' && <UpdatesSection />}
      {tab === 'game' && (
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="text-mute">Game folder</div>
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate rounded border border-line bg-panel2 px-2 py-1 font-mono text-[11px]">{st.gameDir ?? 'not set'}</span>
              <Button small onClick={() => void changeGame()}>Change…</Button>
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-mute">OpenAssetTools Unlinker</div>
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate rounded border border-line bg-panel2 px-2 py-1 font-mono text-[11px]">{st.unlinkerPath ?? 'auto-detect'}</span>
              <Button small onClick={() => void chooseUnlinker()}>Choose…</Button>
              {st.unlinkerPath && <Button small variant="ghost" onClick={() => void app.updateSettings({ unlinkerPath: null })}>Auto</Button>}
            </div>
          </div>
          <Button icon="refresh" onClick={() => { onClose(); app.setScreen('setup'); }}>Rebuild weapon database…</Button>
          <Select label="Install into" value={tv} onChange={(v) => void app.updateSettings({ defaultInstallTarget: v === 'userraw' ? { kind: 'userraw' } : { kind: 'mod', mod: v.slice(4) } })}
            options={[{ value: 'userraw', label: 'userraw (loose files)' }, ...mods.map((m) => ({ value: `mod:${m}`, label: `mods/${m}` }))]} />
        </div>
      )}
    </Modal>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [q, setQ] = useState('');
  const [recording, setRecording] = useState<string | null>(null);
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setRecording(null);
      const sc = eventToShortcut(e);
      if (!sc || /^(Ctrl|Alt|Shift)(\+(Ctrl|Alt|Shift))*$/.test(sc)) return;
      const clash = COMMANDS.find((c) => c.id !== recording && effectiveShortcut(c) === sc);
      const next = { ...app.settings.shortcuts, [recording]: sc };
      if (clash) next[clash.id] = '';
      void app.updateSettings({ shortcuts: next });
      if (clash) app.toast('info', `${sc} moved`, `Removed from “${clash.label}”.`);
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, app]);
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const m = new Map<string, typeof COMMANDS>();
    for (const c of COMMANDS) {
      if (c.id === 'edit.redo2') continue;
      if (t && !c.label.toLowerCase().includes(t) && !(effectiveShortcut(c) ?? '').toLowerCase().includes(t)) continue;
      if (!m.has(c.group)) m.set(c.group, []);
      m.get(c.group)!.push(c);
    }
    return [...m.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, app.settings.shortcuts]);
  return (
    <Modal title="Keyboard shortcuts" icon="keyboard" onClose={() => !recording && onClose()} width={640} testId="shortcuts-dialog"
      footer={<><Button variant="ghost" onClick={() => void app.updateSettings({ shortcuts: {} })}>Reset all</Button><span className="flex-1" /><Button onClick={onClose}>Close</Button></>}>
      <input className="mb-3 w-full" placeholder="Search commands or keys…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="space-y-3">
        {groups.map(([g, list]) => (
          <div key={g}>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-dim">{g}</div>
            {list.map((c) => {
              const sc = effectiveShortcut(c);
              const custom = app.settings.shortcuts[c.id] !== undefined;
              return (
                <div key={c.id} className="flex h-7 items-center gap-2 rounded px-1 hover:bg-panel2">
                  <span className="flex-1 truncate">{c.label}</span>
                  {custom && <button className="text-[10px] text-dim hover:text-fg" onClick={() => { const n = { ...app.settings.shortcuts }; delete n[c.id]; void app.updateSettings({ shortcuts: n }); }}>reset</button>}
                  <button onClick={() => setRecording(c.id)} className={cx('min-w-24 rounded border px-2 py-0.5 text-right font-mono text-[11px]', recording === c.id ? 'border-accent text-accent' : 'border-transparent hover:border-line2')}>
                    {recording === c.id ? 'press keys…' : sc ? <Kbd>{sc}</Kbd> : <span className="text-dim">—</span>}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- recovery & versions

export function RecoveryDialog({ onClose, arg }: { onClose: () => void; arg: unknown }) {
  const app = useApp();
  const [list, setList] = useState<AutosaveEntry[]>((arg as AutosaveEntry[]) ?? []);
  useEffect(() => {
    if (!arg) void api.autosave.list().then(setList);
  }, [arg]);
  const restore = async (e: AutosaveEntry) => {
    try {
      const p = loadProject(await api.autosave.read(e.id));
      p.doc.id = newId('d');
      const s = openSession(p.doc, p.buffers, { notes: [`Recovered from the autosave of ${new Date(e.savedAt).toLocaleString()}. Save it to keep it.`, ...p.warnings] });
      s.dirty = true;
      await api.autosave.clear(e.id);
      const rest = list.filter((x) => x.id !== e.id);
      setList(rest);
      if (!rest.length) onClose();
    } catch (err) {
      app.toast('err', 'Could not recover', errorMessage(err));
    }
  };
  const discard = async (e: AutosaveEntry) => {
    await api.autosave.clear(e.id);
    const rest = list.filter((x) => x.id !== e.id);
    setList(rest);
    if (!rest.length) onClose();
  };
  return (
    <Modal title="Recover unsaved work" icon="history" onClose={onClose} width={560} testId="recovery-dialog" footer={<Button onClick={onClose}>Later</Button>}>
      {list.length === 0 ? <Empty icon="check" title="Nothing to recover" /> : (
        <div className="space-y-2">
          <div className="text-[12px] text-mute">These documents had unsaved changes when the app last closed.</div>
          {list.map((e) => (
            <div key={e.id} className="flex items-center gap-2 rounded border border-line bg-panel2 px-3 py-2">
              <Icon name="history" className="text-accent" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{e.name}</div>
                <div className="text-[11px] text-dim">{new Date(e.savedAt).toLocaleString()} · {(e.size / 1024).toFixed(0)} KB</div>
              </div>
              <Button small variant="primary" onClick={() => void restore(e)}>Restore</Button>
              <Button small variant="ghost" onClick={() => void discard(e)}>Discard</Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function VersionsDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const s = useDocs((d) => d.active());
  const [list, setList] = useState<{ id: string; savedAt: string; size: number }[] | null>(null);
  useEffect(() => {
    if (!s?.filePath) return setList([]);
    void api.history.list(s.filePath).then(setList).catch(() => setList([]));
  }, [s]);
  const open = async (id: string, savedAt: string) => {
    try {
      const p = loadProject(await api.history.read(id));
      p.doc.id = newId('d');
      p.doc.name = `${p.doc.name} (${new Date(savedAt).toLocaleString()})`;
      openSession(p.doc, p.buffers, { notes: [`Saved version from ${new Date(savedAt).toLocaleString()}, opened as a copy. The current file is unchanged; use Save As to keep this version.`] }).dirty = true;
      onClose();
    } catch (e) {
      app.toast('err', 'Could not open version', errorMessage(e));
    }
  };
  return (
    <Modal title="Version history" icon="history" onClose={onClose} width={520} testId="versions-dialog" footer={<Button onClick={onClose}>Close</Button>}>
      {!s?.filePath ? <Empty icon="save" title="Not saved yet">Each save of a project keeps the previous version (up to 30).</Empty> : !list ? <Progress value={-1} /> : list.length === 0 ? <Empty icon="history" title="No earlier versions">Versions appear after the second save.</Empty> : (
        <div className="space-y-1">
          {list.map((v) => (
            <div key={v.id} className="flex items-center gap-2 rounded border border-line px-3 py-1.5">
              <span className="flex-1">{new Date(v.savedAt).toLocaleString()}</span>
              <span className="text-[11px] text-dim">{(v.size / 1024).toFixed(0)} KB</span>
              <Button small onClick={() => void open(v.id, v.savedAt)}>Open copy</Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- packs

export function PackDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const sessions = useDocs((d) => d.sessions);
  const [picked, setPicked] = useState<string[]>(sessions.map((s) => s.id));
  const [name, setName] = useState('My camo pack');
  const [author, setAuthor] = useState('');
  const [description, setDescription] = useState('');
  const [withImages, setWithImages] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const build = async () => {
    setBusy('Preparing…');
    try {
      const items = [];
      const images: { name: string; bytes: Uint8Array }[] = [];
      for (const s of sessions.filter((x) => picked.includes(x.id))) {
        setBusy(`Packing ${s.doc.name}…`);
        const project = await projectBytes(s, app.appVersion);
        const plan = await planExport(s, app.index);
        const thumb = plan.images[0]?.image;
        const preview = thumb ? await compute.png(thumb.width > 256 ? resizeRaster(thumb, 256, Math.round((256 * thumb.height) / thumb.width)) : thumb) : null;
        items.push({ name: s.doc.name, kind: s.doc.kind, weaponName: s.doc.target.weaponName, target: s.doc.target.image, project, preview });
        if (withImages) for (const f of await encodePlan(plan)) if (!images.some((i) => i.name === `${f.name}.iwi`)) images.push({ name: `${f.name}.iwi`, bytes: f.bytes });
      }
      const bytes = savePack({ name, author, description, app: `IW4X Camo Studio ${app.appVersion}`, items, images });
      const where = await api.files.save({ title: 'Save camo pack', defaultName: `${name.replace(/[^A-Za-z0-9_-]+/g, '_')}.iw4camopack`, filters: [{ name: 'Camo pack', extensions: ['iw4camopack'] }], bytes });
      if (where) {
        app.toast('ok', 'Pack saved', where);
        onClose();
      }
    } catch (e) {
      app.toast('err', 'Pack failed', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal title="Create camo pack" icon="pack" onClose={onClose} width={560} testId="pack-dialog"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!busy || !picked.length || !name.trim()} onClick={() => void build()}>Save pack…</Button></>}>
      {sessions.length === 0 ? <Empty icon="pack" title="No open documents">Open the camos you want to bundle first.</Empty> : (
        <div className="space-y-3">
          <div className="grid grid-cols-[auto_1fr] items-center gap-2">
            <span className="text-mute">Name</span><input value={name} onChange={(e) => setName(e.target.value)} />
            <span className="text-mute">Author</span><input value={author} onChange={(e) => setAuthor(e.target.value)} />
            <span className="text-mute">Description</span><input value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1">
            {sessions.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-panel2">
                <input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
                <span className="flex-1">{s.doc.name}</span><Badge>{s.doc.kind}</Badge><span className="text-[11px] text-dim">{s.doc.target.image ?? ''}</span>
              </label>
            ))}
          </div>
          <Toggle label="Include game-ready IWI files (installable without the app's editor)" checked={withImages} onChange={setWithImages} />
          {busy && <Progress value={-1} label={busy} />}
        </div>
      )}
    </Modal>
  );
}

export function PackOpenDialog({ onClose, arg }: { onClose: () => void; arg: unknown }) {
  const app = useApp();
  const { pack, name } = arg as { pack: LoadedPack; name: string };
  const [busy, setBusy] = useState(false);
  const previews = useMemo(() => pack.items.map((it) => (it.preview ? URL.createObjectURL(new Blob([it.preview.slice()], { type: 'image/png' })) : null)), [pack]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);
  const openItem = (i: number) => {
    try {
      openProject(pack.items[i].project, null);
    } catch (e) {
      app.toast('err', `Could not open ${pack.items[i].item.name}`, errorMessage(e));
    }
  };
  const install = async () => {
    if (!app.settings.gameDir) return app.toast('warn', 'No game folder set');
    setBusy(true);
    try {
      const target: InstallTarget = app.settings.defaultInstallTarget;
      const r = await api.install.install({ label: pack.manifest.name, target, files: pack.images.map((i) => ({ path: `images/${i.name}`, bytes: i.bytes })) });
      app.toast(r.verified ? 'ok' : 'warn', r.verified ? `Installed ${pack.images.length} images and verified on disk` : 'Installed with warnings', targetLabel(target));
    } catch (e) {
      app.toast('err', 'Install failed', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Camo pack: ${pack.manifest.name || name}`} icon="pack" onClose={onClose} width={640} testId="pack-open-dialog"
      footer={<>{pack.images.length > 0 && <Button icon="install" disabled={busy} onClick={() => void install()}>Install {pack.images.length} images</Button>}<span className="flex-1" /><Button onClick={() => { pack.items.forEach((_, i) => openItem(i)); onClose(); }} disabled={!pack.items.length}>Open all</Button><Button variant="ghost" onClick={onClose}>Close</Button></>}>
      <div className="space-y-3">
        <div className="text-[12px] text-mute">{pack.manifest.description || 'No description.'}{pack.manifest.author && <> · by {pack.manifest.author}</>} · {pack.manifest.app}</div>
        <div className="grid grid-cols-3 gap-2">
          {pack.items.map((it, i) => (
            <button key={i} onClick={() => { openItem(i); onClose(); }} className="overflow-hidden rounded border border-line text-left hover:border-accent">
              <div className="flex h-20 items-center justify-center bg-panel3">{previews[i] ? <img src={previews[i]!} alt="" className="h-full w-full object-cover" /> : <Icon name="palette" className="text-dim" />}</div>
              <div className="px-2 py-1"><div className="truncate">{it.item.name}</div><div className="truncate text-[10px] text-dim">{it.item.weaponName ?? it.item.kind} · {it.item.target ?? ''}</div></div>
            </button>
          ))}
        </div>
        {pack.warnings.map((w, i) => <div key={i} className="text-[11px] text-warn">! {w}</div>)}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- batch

export function BatchDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const sessions = useDocs((d) => d.sessions);
  const [tab, setTab] = useState<'docs' | 'convert'>(sessions.length ? 'docs' : 'convert');
  const [picked, setPicked] = useState<string[]>(sessions.map((s) => s.id));
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const chosen = sessions.filter((s) => picked.includes(s.id));

  const collect = async () => {
    const out: { s: DocSession; files: { name: string; path: string; bytes: Uint8Array }[] }[] = [];
    for (const s of chosen) {
      setBusy(`Encoding ${s.doc.name}…`);
      const plan = await planExport(s, app.index);
      out.push({ s, files: await encodePlan(plan) });
    }
    return out;
  };
  const exportIwd = async () => {
    try {
      const all = await collect();
      const seen = new Map<string, string>();
      const files: { path: string; bytes: Uint8Array }[] = [];
      const notes: string[] = [];
      for (const { s, files: fs } of all)
        for (const f of fs) {
          if (seen.has(f.path)) {
            notes.push(`${f.path} is produced by both “${seen.get(f.path)}” and “${s.doc.name}”; the first one is kept.`);
            continue;
          }
          seen.set(f.path, s.doc.name);
          files.push(f);
        }
      const where = await api.files.save({ title: 'Save combined IWD', defaultName: 'z_camos.iwd', filters: [{ name: 'IWD', extensions: ['iwd'] }], bytes: buildIwd(files) });
      setLog([...(where ? [`Saved ${files.length} images to ${where}`] : []), ...notes]);
    } catch (e) {
      setLog([`Failed: ${errorMessage(e)}`]);
    } finally {
      setBusy(null);
    }
  };
  const installAll = async () => {
    if (!app.settings.gameDir) return app.toast('warn', 'No game folder set');
    const lines: string[] = [];
    try {
      const all = await collect();
      for (const { s, files } of all) {
        setBusy(`Installing ${s.doc.name}…`);
        const r = await api.install.install({ label: s.doc.name, projectName: s.doc.name, projectPath: s.filePath ?? undefined, target: app.settings.defaultInstallTarget, files: files.map((f) => ({ path: f.path, bytes: f.bytes })) });
        lines.push(`${s.doc.name}: ${r.verified ? 'installed and verified' : 'installed with warnings'} (${files.length} files)`);
      }
    } catch (e) {
      lines.push(`Failed: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
      setLog(lines);
    }
  };
  const convert = async () => {
    const picked = await api.files.open({ title: 'Images to convert to IWI', multi: true, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tga', 'tif', 'tiff', 'dds', 'psd'] }] });
    if (!picked.length) return;
    const out: { name: string; bytes: Uint8Array }[] = [];
    const lines: string[] = [];
    for (const f of picked) {
      setBusy(`Converting ${f.name}…`);
      try {
        const img = await decodeImage(f.bytes, f.name);
        const nm = f.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_~-]+/g, '_').slice(0, 63);
        let alpha = false;
        for (let i = 3; i < img.buffer.data.length; i += 4) if (img.buffer.data[i] < 255) { alpha = true; break; }
        const t = defaultTarget(createDocument('skin', img.buffer.width, img.buffer.height, nm), nm, null, alpha);
        const pot = (v: number) => 2 ** Math.round(Math.log2(Math.max(4, Math.min(4096, v))));
        t.width = pot(img.buffer.width);
        t.height = pot(img.buffer.height);
        out.push({ name: `${nm}.iwi`, bytes: await compute.iwi(img.buffer, t) });
        lines.push(`${f.name} → ${nm}.iwi (${t.width}×${t.height} ${t.format}${t.width !== img.buffer.width || t.height !== img.buffer.height ? ', resized to a power of two' : ''})`);
      } catch (e) {
        lines.push(`${f.name}: ${errorMessage(e)}`);
      }
    }
    setBusy(null);
    if (out.length) {
      const where = await api.files.saveToFolder({ title: 'Folder for the .iwi files', files: out });
      if (where) lines.unshift(`Saved to ${where}`);
    }
    setLog(lines);
  };
  return (
    <Modal title="Batch" icon="layers" onClose={onClose} width={600} testId="batch-dialog" footer={<Button onClick={onClose}>Close</Button>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'docs', label: 'Open documents' }, { id: 'convert', label: 'Convert images to IWI' }]} className="-mx-4 -mt-4 mb-4 px-2" />
      {tab === 'docs' && (sessions.length === 0 ? <Empty icon="layers" title="No open documents" /> : (
        <div className="space-y-3">
          <div className="space-y-1">
            {sessions.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-panel2">
                <input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
                <span className="flex-1">{s.doc.name}</span><span className="text-[11px] text-dim">{s.doc.target.image ?? '—'}</span>
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <Button icon="pack" disabled={!!busy || !chosen.length} onClick={() => void exportIwd()}>Export one combined IWD</Button>
            <Button variant="primary" icon="install" disabled={!!busy || !chosen.length || !app.settings.gameDir} onClick={() => void installAll()}>Install all ({targetLabel(app.settings.defaultInstallTarget)})</Button>
          </div>
        </div>
      ))}
      {tab === 'convert' && (
        <div className="space-y-2">
          <div className="text-[12px] text-mute">Converts images to IW4 IWI files: DXT1 for opaque images, DXT5 when they have alpha, with mipmaps. Sizes are rounded to powers of two.</div>
          <Button icon="import" disabled={!!busy} onClick={() => void convert()}>Choose images…</Button>
        </div>
      )}
      {busy && <div className="mt-3"><Progress value={-1} label={busy} /></div>}
      {log.length > 0 && <div className="mt-3 space-y-0.5 rounded border border-line bg-panel2 p-2 text-[11px]">{log.map((l, i) => <div key={i}>{l}</div>)}</div>}
    </Modal>
  );
}

// ---------------------------------------------------------------- import report

function PsdReportView({ r }: { r: PsdReport }) {
  const counts = r.issues.reduce<Record<string, number>>((m, i) => ((m[i.status] = (m[i.status] ?? 0) + 1), m), {});
  const tone = { supported: 'ok', approximated: 'warn', rasterised: 'warn', preserved: 'accent', unsupported: 'err' } as const;
  const [filter, setFilter] = useState<string>('problems');
  const list = r.issues.filter((i) => filter === 'all' || (filter === 'problems' ? i.status !== 'supported' : i.status === filter));
  return (
    <div className="space-y-3">
      <div className="text-[12px]">{r.fileName} · {r.width}×{r.height} · {r.bitsPerChannel}-bit {r.colorMode}{r.psb ? ' · PSB' : ''} · {r.layerCount} layers in {r.groupCount} groups</div>
      <div className="flex flex-wrap gap-1">{Object.entries(counts).map(([k, n]) => <Badge key={k} tone={tone[k as keyof typeof tone]}>{n} {k}</Badge>)}</div>
      <div className={cx('rounded border p-2 text-[12px]', r.fidelity.compared && r.fidelity.meanError < 2 ? 'border-ok/40 bg-ok/10' : 'border-line bg-panel2')}>
        <b>Render check:</b> {r.fidelity.note}
      </div>
      <Select label="Show" value={filter} onChange={setFilter} options={[{ value: 'problems', label: 'Everything not fully supported' }, { value: 'all', label: 'All features' }, ...Object.keys(counts).map((k) => ({ value: k, label: k }))]} />
      <div className="max-h-72 overflow-y-auto rounded border border-line">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-panel2 text-left text-mute"><tr><th className="p-1.5">Layer</th><th>Feature</th><th>Status</th><th>Detail</th></tr></thead>
          <tbody>
            {list.map((i, k) => (
              <tr key={k} className="border-t border-line align-top">
                <td className="p-1.5">{i.layer}</td><td className="p-1.5">{i.feature}</td><td className="p-1.5"><Badge tone={tone[i.status]}>{i.status}</Badge></td><td className="p-1.5 text-mute">{i.detail}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-mute">Nothing to show.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="text-[11px] text-dim">Your original file is never overwritten. Saving writes a .iw4camo project; Export → Layered PSD writes a new PSD.</div>
    </div>
  );
}

export function ImportReportDialog({ onClose, arg }: { onClose: () => void; arg: unknown }) {
  const a = arg as ImportReportArg;
  const app = useApp();
  const [busy, setBusy] = useState(false);
  if (!a) return null;
  const openEntry = async (path: string, asLayer: boolean) => {
    if (a.kind !== 'archive') return;
    setBusy(true);
    try {
      await importFile({ name: path.split('/').pop()!, bytes: archiveEntry(a.bytes, path) }, { asLayer });
      onClose();
    } catch (e) {
      app.toast('err', `Could not open ${path}`, errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const active = useDocs.getState().active();
  return (
    <Modal title={a.kind === 'psd' ? `PSD import: ${a.docName}` : a.kind === 'archive' ? `Archive: ${a.name}` : a.title} icon="info" onClose={onClose} width={a.kind === 'psd' ? 760 : 560} testId="import-report" footer={<Button onClick={onClose}>OK</Button>}>
      {a.kind === 'psd' && <div className="space-y-3">{a.sessionId && <PsdAssistant sessionId={a.sessionId} report={a.report} />}<PsdReportView r={a.report} /></div>}
      {a.kind === 'notes' && <div className="space-y-1">{a.notes.map((n, i) => <div key={i} className="text-[12px]">• {n}</div>)}</div>}
      {a.kind === 'archive' && (
        <div className="space-y-1">
          <div className="mb-2 text-[12px] text-mute">Pick an image to open. Nothing in the archive is extracted to disk.</div>
          {a.entries.map((e) => (
            <div key={e.path} className="flex items-center gap-2 rounded border border-line px-2 py-1">
              <Badge>{e.label}</Badge>
              <span className="flex-1 truncate font-mono text-[11px]">{e.path}</span>
              <span className="text-[11px] text-dim">{(e.size / 1024).toFixed(0)} KB</span>
              <Button small disabled={busy} onClick={() => void openEntry(e.path, false)}>Open</Button>
              {active && <Button small variant="ghost" disabled={busy} onClick={() => void openEntry(e.path, true)}>As layer</Button>}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- about

const LICENSES: { name: string; license: string; use: string }[] = [
  { name: 'Electron', license: 'MIT', use: 'desktop runtime' },
  { name: 'React, React DOM', license: 'MIT', use: 'user interface' },
  { name: 'Zustand', license: 'MIT', use: 'state' },
  { name: 'three.js', license: 'MIT', use: '3D preview' },
  { name: 'Tailwind CSS', license: 'MIT', use: 'styling (build time)' },
  { name: 'ag-psd', license: 'MIT', use: 'PSD / PSB reading and writing' },
  { name: 'fflate', license: 'MIT', use: 'ZIP / deflate' },
  { name: 'gifenc', license: 'MIT', use: 'GIF encoding' },
  { name: 'UTIF2', license: 'MIT', use: 'TIFF decoding' },
  { name: 'OpenAssetTools (Unlinker)', license: 'GPL-3.0', use: 'external program the user installs; run as a separate process to read FastFiles. Not bundled or linked.' },
];

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [info, setInfo] = useState<{ electron: string; chrome: string; platform: string; userData: string } | null>(null);
  useEffect(() => {
    void api.app.info().then(setInfo);
  }, []);
  return (
    <Modal title="About IW4X Camo Studio" icon="info" onClose={onClose} width={560} testId="about-dialog" footer={<><Button variant="ghost" icon="book" onClick={() => void api.app.openDocs('user-guide')}>User guide</Button><span className="flex-1" /><Button onClick={onClose}>Close</Button></>}>
      <div className="space-y-3 text-[12px]">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-black"><Icon name="palette" size={22} /></span>
          <div>
            <div className="text-[15px] font-semibold">IW4X Camo Studio {app.appVersion}</div>
            {info && <div className="text-dim">Electron {info.electron} · Chromium {info.chrome} · {info.platform}</div>}
          </div>
        </div>
        <p className="text-mute">An independent fan tool. Not affiliated with or endorsed by Activision, Infinity Ward or the IW4x team. It works with the game files of your own installation and does not include or distribute any game assets.</p>
        <p className="text-mute">Installs only add files to userraw/ or a mod folder; game executables and the original archives are never modified, and nothing is injected into the running game.</p>
        <div>
          <div className="mb-1 font-semibold">Third-party software</div>
          <table className="w-full text-[11px]">
            <tbody>{LICENSES.map((l) => <tr key={l.name} className="border-t border-line"><td className="py-1 pr-2">{l.name}</td><td className="pr-2"><Badge tone={l.license === 'MIT' ? 'mute' : 'warn'}>{l.license}</Badge></td><td className="text-mute">{l.use}</td></tr>)}</tbody>
          </table>
          <div className="mt-1 text-[11px] text-dim">Full license texts: docs/third-party-licenses.md in the installation folder.</div>
        </div>
        {info && <div className="font-mono text-[10px] text-dim">data: {info.userData}</div>}
      </div>
    </Modal>
  );
}

